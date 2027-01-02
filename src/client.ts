import { SubtextError } from './errors.js';
import type {
  Account,
  BatchJob,
  BatchJobCreated,
  BatchTranscriptsOptions,
  QueueTranscriptOptions,
  ChannelLatest,
  ChannelResolution,
  ChannelVideosCursorOptions,
  ChannelVideosOptions,
  ChannelVideosPage,
  CommentsOptions,
  CommentsPage,
  CommentsTextOptions,
  IterateChannelVideosOptions,
  IterateCommentsOptions,
  IteratePlaylistOptions,
  IterateSearchOptions,
  JobOptions,
  Languages,
  PlaylistCursorOptions,
  PlaylistOptions,
  PlaylistPage,
  RequestOptions,
  SearchCursorOptions,
  SearchOptions,
  SearchPage,
  SubtextClientOptions,
  Transcript,
  TranscriptOptions,
  TranscriptTextOptions,
  VideoMetadata,
  VideoOptions,
  WaitForJobOptions,
} from './types.js';
import { sdkUserAgent } from './user-agent.js';

const DEFAULT_BASE_URL = 'https://subtextapi.com';
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 2;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const SAFE_RETRY_CODES = new Set(['rate_limited', 'busy']);
const MAX_TIMEOUT_MS = 2_147_483_647;
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const JOB_ID_RE = /^[A-Za-z0-9_.:-]{4,64}$/;
const CURSOR_PREFIX = 'cur_v1.';
const TRANSCRIPT_TEXT_FORMATS = new Set<string>(['md', 'text', 'srt', 'vtt']);
const COMMENTS_TEXT_FORMATS = new Set<string>(['md', 'text', 'csv']);
const COMMENT_SORTS = new Set<string>(['top', 'newest']);
const CHANNEL_TABS = new Set<string>(['videos', 'shorts', 'streams']);
const SEARCH_TYPES = new Set<string>(['video', 'shorts', 'channel', 'playlist']);
const SEARCH_SORTS = new Set<string>(['relevance', 'views', 'date']);
const UPLOAD_DATE_FILTERS = new Set<string>(['all', 'hour', 'today', 'week', 'month', 'year']);
const DURATION_FILTERS = new Set<string>(['all', 'short', 'medium', 'long']);
const BATCH_FORMATS = new Set<string>(['json', 'text', 'md', 'srt', 'vtt']);

function readEnvApiKey(): string | undefined {
  if (typeof process === 'undefined' || !process.env) return undefined;
  const val = process.env.SUBTEXT_API_KEY?.trim();
  return val || undefined;
}

function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header) return undefined;
  const numeric = Number(header);
  if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  const parsedDate = Date.parse(header);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, Math.ceil((parsedDate - Date.now()) / 1000));
  }
  return undefined;
}

function parseOptionalInt(header: string | null): number | undefined {
  if (!header) return undefined;
  const num = Number(header);
  return Number.isInteger(num) ? num : undefined;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  const capped = Math.min(ms, MAX_TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Request aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, capped);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Request aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function invalidParam(message: string, param?: string): SubtextError {
  return new SubtextError(message, {
    code: 'invalid_parameter',
    status: 422,
    retryable: false,
    param,
  });
}

function validateVideo(video: string): string {
  const trimmed = typeof video === 'string' ? video.trim() : '';
  if (!trimmed) {
    throw new SubtextError('video must be a non-empty YouTube URL or 11-character ID', {
      code: 'invalid_video',
      status: 422,
      retryable: false,
      param: 'video',
    });
  }
  return trimmed;
}

function validateChannel(channel: string): string {
  const trimmed = typeof channel === 'string' ? channel.trim() : '';
  if (!trimmed) {
    throw invalidParam('channel must be a non-empty @handle, UC... ID, or YouTube URL', 'channel');
  }
  return trimmed;
}

function validateJobId(jobId: string): string {
  const trimmed = typeof jobId === 'string' ? jobId.trim() : '';
  if (!JOB_ID_RE.test(trimmed)) {
    throw invalidParam('jobId must be 4 to 64 characters matching [A-Za-z0-9_.:-]', 'job_id');
  }
  return trimmed;
}

function validateIdempotencyKey(key: string): string {
  const trimmed = key.trim();
  if (!IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw invalidParam(
      'idempotencyKey must be 1 to 128 characters matching [A-Za-z0-9_.:-]',
      'Idempotency-Key',
    );
  }
  return trimmed;
}

function idempotencyHeaders(key?: string): Record<string, string> {
  if (key?.trim()) {
    return { 'Idempotency-Key': validateIdempotencyKey(key) };
  }
  return {};
}

function validateMaxChars(maxChars: number): number {
  if (!Number.isInteger(maxChars) || maxChars < 100 || maxChars > 500_000) {
    throw invalidParam('maxChars must be an integer between 100 and 500000', 'max_chars');
  }
  return maxChars;
}

function validateIntRange(value: number, low: number, high: number, param: string): number {
  if (!Number.isInteger(value) || value < low || value > high) {
    throw invalidParam(`${param} must be an integer between ${low} and ${high}`, param);
  }
  return value;
}

function validateMaxPages(maxPages: number): number {
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw invalidParam('maxPages must be an integer >= 1');
  }
  return maxPages;
}

function splitPrimaryOrCursor(
  primary: string | undefined,
  cursor: string | undefined,
  param: string,
): { primary: string; cursor: string } {
  const rawIn = typeof primary === 'string' ? primary.trim() : '';
  const curIn = typeof cursor === 'string' ? cursor.trim() : '';
  if (rawIn && curIn) {
    throw invalidParam(`Pass either ${param} or cursor, not both`, 'cursor');
  }
  if (!curIn && rawIn.startsWith(CURSOR_PREFIX)) {
    return { primary: '', cursor: rawIn };
  }
  if (!rawIn && !curIn) {
    throw invalidParam(`${param} or cursor is required`, param);
  }
  return { primary: rawIn, cursor: curIn };
}

function buildTranscriptParams(
  video: string,
  format: string,
  options: TranscriptOptions & { timestamps?: boolean } = {},
): { params: URLSearchParams; headers: Record<string, string> } {
  const params = new URLSearchParams({ video: validateVideo(video), format });
  if (options.lang?.trim()) params.set('lang', options.lang.trim());
  if (options.translate?.trim()) params.set('translate', options.translate.trim());
  if (format === 'text' && options.timestamps === true) params.set('timestamps', 'true');

  if (options.start !== undefined) {
    if (typeof options.start !== 'number' || !Number.isFinite(options.start) || options.start < 0) {
      throw invalidParam('start must be a finite number >= 0', 'start');
    }
    params.set('start', String(options.start));
  }
  if (options.end !== undefined) {
    if (typeof options.end !== 'number' || !Number.isFinite(options.end) || options.end < 0) {
      throw invalidParam('end must be a finite number >= 0', 'end');
    }
    if (options.start !== undefined && options.end <= options.start) {
      throw invalidParam('end must be greater than start', 'end');
    }
    params.set('end', String(options.end));
  }
  if (options.maxChars !== undefined) {
    params.set('max_chars', String(validateMaxChars(options.maxChars)));
  }

  return { params, headers: idempotencyHeaders(options.idempotencyKey) };
}

function buildCommentsParams(
  video: string,
  format: string,
  options: CommentsOptions = {},
): { params: URLSearchParams; headers: Record<string, string> } {
  const params = new URLSearchParams({ video: validateVideo(video), format });
  if (options.sort !== undefined) {
    if (!COMMENT_SORTS.has(options.sort)) {
      throw invalidParam("sort must be 'top' or 'newest'", 'sort');
    }
    params.set('sort', options.sort);
  }
  if (options.limit !== undefined) {
    params.set('limit', String(validateIntRange(options.limit, 1, 100, 'limit')));
  }
  if (options.cursor?.trim()) params.set('cursor', options.cursor.trim());
  if (options.includeReplies === true) params.set('include_replies', 'true');
  if (options.search?.trim()) {
    const search = options.search.trim();
    if (search.length > 200) {
      throw invalidParam('search cannot exceed 200 characters', 'search');
    }
    params.set('search', search);
  }
  if (options.maxChars !== undefined) {
    params.set('max_chars', String(validateMaxChars(options.maxChars)));
  }

  return { params, headers: idempotencyHeaders(options.idempotencyKey) };
}

function buildBatchPayload(options: BatchTranscriptsOptions): {
  payload: Record<string, unknown>;
  headers: Record<string, string>;
} {
  const hasVideos = options.videos !== undefined;
  const cleanPlaylist = typeof options.playlist === 'string' ? options.playlist.trim() : '';
  const cleanChannel = typeof options.channel === 'string' ? options.channel.trim() : '';
  const sourceCount = Number(hasVideos) + Number(Boolean(cleanPlaylist)) + Number(Boolean(cleanChannel));
  if (sourceCount !== 1) {
    throw invalidParam('Provide exactly one source: videos, playlist, or channel', 'videos');
  }

  const format = options.format ?? 'json';
  if (!BATCH_FORMATS.has(format)) {
    throw invalidParam("format must be 'json', 'text', 'md', 'srt', or 'vtt'", 'format');
  }
  const tab = options.tab ?? 'videos';
  if (!CHANNEL_TABS.has(tab)) {
    throw invalidParam("tab must be 'videos', 'shorts', or 'streams'", 'tab');
  }

  const payload: Record<string, unknown> = { format };
  if (hasVideos) {
    if (!Array.isArray(options.videos)) {
      throw invalidParam('videos must be an array of 1 to 50 YouTube URLs or IDs', 'videos');
    }
    const cleaned = options.videos.map((v) => (typeof v === 'string' ? v.trim() : ''));
    if (cleaned.length < 1 || cleaned.length > 50 || cleaned.some((v) => !v)) {
      throw invalidParam('videos must contain 1 to 50 non-empty YouTube URLs or IDs', 'videos');
    }
    payload.videos = cleaned;
  } else {
    const limit = options.limit ?? 20;
    payload.limit = validateIntRange(limit, 1, 50, 'limit');
    if (cleanPlaylist) {
      payload.playlist = cleanPlaylist;
    } else {
      payload.channel = cleanChannel;
      payload.tab = tab;
    }
  }

  if (options.lang?.trim()) payload.lang = options.lang.trim();
  if (options.translate?.trim()) payload.translate = options.translate.trim();
  if (options.timestamps === true) payload.timestamps = true;
  if (options.webhookUrl !== undefined) {
    if (typeof options.webhookUrl !== 'string' || !options.webhookUrl.trim()) {
      throw invalidParam('webhookUrl must be a valid https:// URL', 'webhook_url');
    }
    const wh = options.webhookUrl.trim();
    if (!/^https:\/\/[^/\\?#\s]/i.test(wh)) {
      throw invalidParam('webhookUrl must be a valid https:// URL with a host', 'webhook_url');
    }
    let parsed: URL;
    try {
      parsed = new URL(wh);
    } catch {
      throw invalidParam('webhookUrl must be a valid https:// URL', 'webhook_url');
    }
    if (parsed.protocol !== 'https:' || !parsed.hostname) {
      throw invalidParam('webhookUrl must be a valid https:// URL with a host', 'webhook_url');
    }
    payload.webhook_url = wh;
  }

  const headers: Record<string, string> = {};
  if (options.idempotencyKey !== undefined) {
    if (typeof options.idempotencyKey !== 'string' || !options.idempotencyKey.trim()) {
      throw invalidParam('idempotencyKey must be non-empty when provided', 'Idempotency-Key');
    }
    headers['Idempotency-Key'] = validateIdempotencyKey(options.idempotencyKey);
  }

  return { payload, headers };
}

function canRetryHttpError(error: SubtextError, ambiguousRetrySafe: boolean): boolean {
  if (!error.retryable) return false;
  if (!ambiguousRetrySafe) {
    return (error.status === 429 || error.status === 503) && SAFE_RETRY_CODES.has(error.code);
  }
  return true;
}

export class Subtext {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(options: SubtextClientOptions = {}) {
    const key = options.apiKey !== undefined ? options.apiKey.trim() || undefined : readEnvApiKey();
    this.apiKey = key;

    const rawBase = (options.baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/\s]+/i.test(rawBase)) {
      throw invalidParam('baseUrl must start with http:// or https://');
    }
    this.baseUrl = rawBase.replace(/\/api\/v1$/i, '');

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw invalidParam('timeoutMs must be a finite number >= 0');
    }
    this.timeoutMs = timeoutMs;

    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    if (typeof maxRetries !== 'number' || !Number.isFinite(maxRetries) || maxRetries < 0) {
      throw invalidParam('maxRetries must be a finite integer >= 0');
    }
    this.maxRetries = Math.trunc(maxRetries);

    const impl = options.fetch ?? globalThis.fetch;
    if (typeof impl !== 'function') {
      throw new Error('Global fetch is unavailable; pass a custom fetch implementation.');
    }
    this.fetchImpl = impl;
  }

  /** Fetch a structured JSON transcript (1 credit; 0 on errors or 24h Idempotency-Key replays). */
  async transcript(video: string, options: TranscriptOptions = {}): Promise<Transcript> {
    const { params, headers } = buildTranscriptParams(video, 'json', options);
    const data = await this.requestJson<
      Omit<Transcript, 'text' | 'truncated'> & { truncated?: boolean | null }
    >('/api/v1/transcript', params, headers, options.signal);
    const text = Array.isArray(data.segments)
      ? data.segments
          .map((s) => (typeof s.text === 'string' ? s.text.replace(/\s+/g, ' ').trim() : ''))
          .filter(Boolean)
          .join(' ')
      : '';
    return { ...data, truncated: Boolean(data.truncated), text };
  }

  /** Fetch a formatted transcript string (`md`, `text`, `srt`, or `vtt`; 1 credit). */
  async transcriptText(video: string, options: TranscriptTextOptions = {}): Promise<string> {
    const format = options.format ?? 'md';
    if (!TRANSCRIPT_TEXT_FORMATS.has(format)) {
      throw invalidParam("format must be 'md', 'text', 'srt', or 'vtt'", 'format');
    }
    const { params, headers } = buildTranscriptParams(video, format, options);
    return this.requestText('/api/v1/transcript', params, headers, options.signal);
  }

  /** List available caption tracks, translation targets, and video metadata (0 credits; requires API key). */
  async languages(video: string, options: RequestOptions = {}): Promise<Languages> {
    const params = new URLSearchParams({ video: validateVideo(video) });
    return this.requestJson<Languages>('/api/v1/languages', params, {}, options.signal);
  }

  /** Fetch one page of public viewer comments as structured JSON (1 credit, or 2 with replies). */
  async comments(video: string, options: CommentsOptions = {}): Promise<CommentsPage> {
    const { params, headers } = buildCommentsParams(video, 'json', options);
    const data = await this.requestJson<
      Omit<CommentsPage, 'truncated' | 'partial'> & {
        truncated?: boolean | null;
        partial?: boolean | null;
      }
    >('/api/v1/comments', params, headers, options.signal);
    return {
      ...data,
      threads: Array.isArray(data.threads) ? data.threads : [],
      truncated: Boolean(data.truncated),
      partial: Boolean(data.partial),
    };
  }

  /** Fetch one page of public viewer comments as `md`, `text`, or `csv` (1 credit, or 2 with replies). */
  async commentsText(video: string, options: CommentsTextOptions = {}): Promise<string> {
    const format = options.format ?? 'md';
    if (!COMMENTS_TEXT_FORMATS.has(format)) {
      throw invalidParam("format must be 'md', 'text', or 'csv'", 'format');
    }
    const { params, headers } = buildCommentsParams(video, format, options);
    return this.requestText('/api/v1/comments', params, headers, options.signal);
  }

  /** Paginate through comment pages with a mandatory `maxPages` credit cap (default: 5 pages). */
  async *iterateComments(
    video: string,
    options: IterateCommentsOptions = {},
  ): AsyncGenerator<CommentsPage, void, undefined> {
    const maxPages = validateMaxPages(options.maxPages ?? 5);
    const { maxPages: _ignored, ...rest } = options;
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const result = await this.comments(video, { ...rest, cursor });
      yield result;
      if (!result.has_more || !result.next_cursor) break;
      cursor = result.next_cursor;
    }
  }

  /** Fetch public video metadata, chapters, stats, and caption tracks (1 credit or daily trial). */
  async video(video: string, options: VideoOptions = {}): Promise<VideoMetadata> {
    const params = new URLSearchParams({ video: validateVideo(video) });
    const data = await this.requestJson<VideoMetadata>(
      '/api/v1/video',
      params,
      idempotencyHeaders(options.idempotencyKey),
      options.signal,
    );
    return {
      ...data,
      tags: Array.isArray(data.tags) ? data.tags : [],
      chapters: Array.isArray(data.chapters) ? data.chapters : [],
      available_languages: Array.isArray(data.available_languages) ? data.available_languages : [],
      credits_remaining: data.credits_remaining ?? null,
    };
  }

  /** List videos in a public playlist (1 credit/page; pass a playlist ID/URL OR `{ cursor }`). */
  async playlist(playlist: string, options?: PlaylistOptions): Promise<PlaylistPage>;
  async playlist(options: PlaylistCursorOptions): Promise<PlaylistPage>;
  async playlist(
    playlistOrOptions: string | PlaylistCursorOptions,
    maybeOptions: PlaylistOptions = {},
  ): Promise<PlaylistPage> {
    const isObj = typeof playlistOrOptions === 'object' && playlistOrOptions !== null;
    const rawPlaylist = isObj ? undefined : playlistOrOptions;
    const options: PlaylistOptions = isObj ? playlistOrOptions : maybeOptions;

    const { primary, cursor } = splitPrimaryOrCursor(rawPlaylist, options.cursor, 'playlist');
    const params = new URLSearchParams();
    if (cursor) {
      params.set('cursor', cursor);
    } else {
      params.set('playlist', primary);
    }
    if (options.limit !== undefined) {
      params.set('limit', String(validateIntRange(options.limit, 1, 100, 'limit')));
    }
    const data = await this.requestJson<PlaylistPage>(
      '/api/v1/playlist',
      params,
      idempotencyHeaders(options.idempotencyKey),
      options.signal,
    );
    return {
      ...data,
      items: Array.isArray(data.items) ? data.items : [],
      has_more: Boolean(data.has_more),
      next_cursor: data.next_cursor ?? null,
      credits_remaining: data.credits_remaining ?? null,
    };
  }

  /** Paginate through playlist pages up to `maxPages` (default: 5 pages). */
  async *iteratePlaylist(
    playlist: string,
    options: IteratePlaylistOptions = {},
  ): AsyncGenerator<PlaylistPage, void, undefined> {
    const maxPages = validateMaxPages(options.maxPages ?? 5);
    let page = await this.playlist(playlist, { limit: options.limit, signal: options.signal });
    yield page;
    for (let i = 1; i < maxPages; i++) {
      if (!page.has_more || !page.next_cursor) break;
      page = await this.playlist({
        cursor: page.next_cursor,
        limit: options.limit,
        signal: options.signal,
      });
      yield page;
    }
  }

  /** List videos, shorts, or streams on a channel (1 credit/page; pass channel OR `{ cursor }`). */
  async channelVideos(channel: string, options?: ChannelVideosOptions): Promise<ChannelVideosPage>;
  async channelVideos(options: ChannelVideosCursorOptions): Promise<ChannelVideosPage>;
  async channelVideos(
    channelOrOptions: string | ChannelVideosCursorOptions,
    maybeOptions: ChannelVideosOptions = {},
  ): Promise<ChannelVideosPage> {
    const isObj = typeof channelOrOptions === 'object' && channelOrOptions !== null;
    const rawChannel = isObj ? undefined : channelOrOptions;
    const options: ChannelVideosOptions = isObj ? channelOrOptions : maybeOptions;

    if (options.tab !== undefined && !CHANNEL_TABS.has(options.tab)) {
      throw invalidParam("tab must be 'videos', 'shorts', or 'streams'", 'tab');
    }
    const { primary, cursor } = splitPrimaryOrCursor(rawChannel, options.cursor, 'channel');
    const params = new URLSearchParams();
    if (cursor) {
      params.set('cursor', cursor);
    } else {
      params.set('channel', primary);
    }
    if (options.tab !== undefined) {
      params.set('tab', options.tab);
    }
    if (options.limit !== undefined) {
      params.set('limit', String(validateIntRange(options.limit, 1, 100, 'limit')));
    }
    const data = await this.requestJson<ChannelVideosPage>(
      '/api/v1/channel/videos',
      params,
      idempotencyHeaders(options.idempotencyKey),
      options.signal,
    );
    return {
      ...data,
      items: Array.isArray(data.items) ? data.items : [],
      has_more: Boolean(data.has_more),
      next_cursor: data.next_cursor ?? null,
      credits_remaining: data.credits_remaining ?? null,
    };
  }

  /** Paginate through channel video pages up to `maxPages` (default: 5 pages). */
  async *iterateChannelVideos(
    channel: string,
    options: IterateChannelVideosOptions = {},
  ): AsyncGenerator<ChannelVideosPage, void, undefined> {
    const maxPages = validateMaxPages(options.maxPages ?? 5);
    let page = await this.channelVideos(channel, {
      tab: options.tab,
      limit: options.limit,
      signal: options.signal,
    });
    yield page;
    for (let i = 1; i < maxPages; i++) {
      if (!page.has_more || !page.next_cursor) break;
      page = await this.channelVideos({
        cursor: page.next_cursor,
        limit: options.limit,
        signal: options.signal,
      });
      yield page;
    }
  }

  /** Resolve a `@handle`, `UC...` ID, or YouTube URL to its canonical channel ID and RSS feed (0 credits). */
  async resolveChannel(channel: string, options: RequestOptions = {}): Promise<ChannelResolution> {
    const params = new URLSearchParams({ channel: validateChannel(channel) });
    return this.requestJson<ChannelResolution>(
      '/api/v1/channel/resolve',
      params,
      {},
      options.signal,
    );
  }

  /** Fetch the latest ~15 uploads from a channel's Atom RSS feed (0 credits). */
  async channelLatest(channel: string, options: RequestOptions = {}): Promise<ChannelLatest> {
    const params = new URLSearchParams({ channel: validateChannel(channel) });
    const data = await this.requestJson<ChannelLatest>(
      '/api/v1/channel/latest',
      params,
      {},
      options.signal,
    );
    return {
      ...data,
      items: Array.isArray(data.items) ? data.items : [],
    };
  }

  /** Search public YouTube videos, channels, or playlists (1 credit/page or page 1 daily trial). */
  async search(query: string, options?: SearchOptions): Promise<SearchPage>;
  async search(options: SearchCursorOptions): Promise<SearchPage>;
  async search(
    queryOrOptions: string | SearchCursorOptions,
    maybeOptions: SearchOptions = {},
  ): Promise<SearchPage> {
    const isObj = typeof queryOrOptions === 'object' && queryOrOptions !== null;
    const rawQuery = isObj ? undefined : queryOrOptions;
    const options: SearchOptions = isObj ? queryOrOptions : maybeOptions;

    if (options.type !== undefined && !SEARCH_TYPES.has(options.type)) {
      throw invalidParam("type must be 'video', 'shorts', 'channel', or 'playlist'", 'type');
    }
    if (options.sort !== undefined && !SEARCH_SORTS.has(options.sort)) {
      throw invalidParam("sort must be 'relevance', 'views', or 'date'", 'sort');
    }
    if (options.uploadDate !== undefined && !UPLOAD_DATE_FILTERS.has(options.uploadDate)) {
      throw invalidParam(
        "uploadDate must be 'all', 'hour', 'today', 'week', 'month', or 'year'",
        'upload_date',
      );
    }
    if (options.duration !== undefined && !DURATION_FILTERS.has(options.duration)) {
      throw invalidParam("duration must be 'all', 'short', 'medium', or 'long'", 'duration');
    }

    const { primary, cursor } = splitPrimaryOrCursor(rawQuery, options.cursor, 'q');
    const params = new URLSearchParams();
    if (cursor) {
      params.set('cursor', cursor);
    } else {
      if (primary.length > 200) {
        throw invalidParam('query cannot exceed 200 characters', 'q');
      }
      params.set('q', primary);
    }
    let quality = false;
    for (const [name, value] of [
      ['min_duration', options.minDuration],
      ['max_duration', options.maxDuration],
      ['min_views', options.minViews],
      ['max_views', options.maxViews],
      ['chapters_limit', options.chaptersLimit],
      ['matches_limit', options.matchesLimit],
    ] as const) {
      if (value === undefined) continue;
      const limit = name.endsWith('_limit');
      if (!Number.isSafeInteger(value) || value < (limit ? 1 : 0) || (limit && value > 20)) {
        throw invalidParam('Invalid search bound', name);
      }
      params.set(name, String(value));
      quality = true;
    }
    for (const [name, low, high] of [
      ['min_duration', options.minDuration, options.maxDuration],
      ['min_views', options.minViews, options.maxViews],
    ] as const) {
      if (low !== undefined && high !== undefined && low > high) {
        throw invalidParam('Minimum exceeds maximum', name);
      }
    }
    if (options.channelId !== undefined) {
      if (!/^UC[A-Za-z0-9_-]{22}$/.test(options.channelId)) throw invalidParam('Invalid channel ID', 'channel_id');
      params.set('channel_id', options.channelId);
      quality = true;
    }
    if (options.compact) params.set('compact', 'true');
    if (options.excludeLive) params.set('exclude_live', 'true');
    if (options.deduplicate) params.set('deduplicate', 'true');
    const extras = quality || options.compact || options.excludeLive || options.deduplicate || options.subtitles || options.includeMatches || options.includeChapters;
    if (extras && (options.type === 'channel' || options.type === 'playlist')) {
      throw invalidParam('Video filters and evidence require video or shorts', 'type');
    }
    if (cursor && (extras || options.language !== undefined || options.region !== undefined)) {
      throw invalidParam('Pass search options on the first page only', 'cursor');
    }
    if (options.language !== undefined) {
      if (!/^[a-z]{2,3}(?:-(?:[a-z]{2}|[0-9]{3}))?$/i.test(options.language)) throw invalidParam('Invalid language', 'language');
      params.set('language', options.language);
    }
    if (options.region !== undefined) {
      if (!/^[a-z]{2}$/i.test(options.region)) throw invalidParam('Invalid region', 'region');
      params.set('region', options.region);
    }
    if (options.subtitles) params.set('subtitles', 'true');
    if (options.includeMatches) params.set('include_matches', 'true');
    if (options.includeChapters) params.set('include_chapters', 'true');
    if (options.type !== undefined) params.set('type', options.type);
    if (options.sort !== undefined) params.set('sort', options.sort);
    if (options.uploadDate !== undefined) params.set('upload_date', options.uploadDate);
    if (options.duration !== undefined) params.set('duration', options.duration);

    const data = await this.requestJson<SearchPage>(
      '/api/v1/search',
      params,
      idempotencyHeaders(options.idempotencyKey),
      options.signal,
    );
    return {
      ...data,
      items: Array.isArray(data.items) ? data.items.map(item => {
        if (item.kind !== 'video' || item.thumbnail_url !== undefined) return item;
        // Restore legacy display defaults omitted on the compact wire format.
        return Object.assign({ thumbnail_url: '', author_url: '', duration_text: '',
          published_text: '', view_count_text: '' }, item, { duration: item.duration ?? 0 });
      }) : [],
      has_more: Boolean(data.has_more),
      next_cursor: data.next_cursor ?? null,
      credits_remaining: data.credits_remaining ?? null,
    };
  }

  /** Paginate through YouTube search result pages up to `maxPages` (default: 5 pages). */
  async *iterateSearch(
    query: string,
    options: IterateSearchOptions = {},
  ): AsyncGenerator<SearchPage, void, undefined> {
    const maxPages = validateMaxPages(options.maxPages ?? 5);
    const { maxPages: _ignored, ...rest } = options;
    let page = await this.search(query, rest);
    const seen = new Set<string>();
    for (let index = 0; index < maxPages; index++) {
      if (options.deduplicate) {
        const items = page.items.filter(item => {
          if (item.kind !== 'video' || !item.video_id) return true;
          if (seen.has(item.video_id)) return false;
          seen.add(item.video_id);
          return true;
        });
        const removed = page.items.length - items.length;
        if (removed) {
          const stats = page.stats && { ...page.stats, returned: items.length,
            duplicates: (page.stats.duplicates ?? 0) + removed };
          page = { ...page, items, stats };
        }
      }
      yield page;
      if (index + 1 === maxPages || !page.has_more || !page.next_cursor) break;
      page = await this.search({ cursor: page.next_cursor, signal: options.signal });
    }
  }

  /** Queue one video. Use the same idempotencyKey when retrying this operation. */
  async queueTranscript(video: string, options: QueueTranscriptOptions = {}): Promise<BatchJobCreated> {
    const cleanVideo = validateVideo(video);
    const { payload, headers } = buildBatchPayload({ ...options, videos: [cleanVideo] });
    delete payload.videos;
    payload.video = cleanVideo;
    return this.requestJsonPost<BatchJobCreated>(
      '/api/v1/transcript/jobs',
      payload,
      headers,
      options.signal,
    );
  }

  /** Cancel a queued single job. The API returns 404 if it cannot be cancelled. */
  async cancelTranscriptJob(jobId: string, options: RequestOptions = {}): Promise<void> {
    await this.execute(
      `/api/v1/transcript/jobs/${encodeURIComponent(validateJobId(jobId))}`,
      undefined, {}, 'application/json', options.signal, 'DELETE',
    );
  }

  /** Create an async batch transcript job (`202 Accepted`; 1 credit per succeeded item). */
  async batchTranscripts(options: BatchTranscriptsOptions): Promise<BatchJobCreated> {
    const { payload, headers } = buildBatchPayload(options);
    return this.requestJsonPost<BatchJobCreated>(
      '/api/v1/transcript/batch',
      payload,
      headers,
      options.signal,
    );
  }

  /** Poll a single or batch transcript job (0 credits; results retained for 24 hours). */
  async job(jobId: string, options: JobOptions = {}): Promise<BatchJob> {
    const cleanId = validateJobId(jobId);
    const params = new URLSearchParams();
    if (options.limit !== undefined) {
      params.set('limit', String(validateIntRange(options.limit, 1, 50, 'limit')));
    }
    if (options.offset !== undefined) {
      if (!Number.isInteger(options.offset) || options.offset < 0) {
        throw invalidParam('offset must be an integer >= 0', 'offset');
      }
      params.set('offset', String(options.offset));
    }
    const data = await this.requestJson<BatchJob>(
      `/api/v1/jobs/${encodeURIComponent(cleanId)}`,
      params.toString() ? params : undefined,
      {},
      options.signal,
    );
    return {
      ...data,
      started_at: data.started_at ?? null,
      finished_at: data.finished_at ?? null,
      error: data.error ?? null,
      results: Array.isArray(data.results) ? data.results : [],
    };
  }

  /** Poll `job()` until status is `'completed'` or `'failed'`, throwing a `timeout` `SubtextError` on expiry. */
  async waitForJob(jobId: string, options: WaitForJobOptions = {}): Promise<BatchJob> {
    const pollIntervalMs = options.pollIntervalMs ?? 2_000;
    if (typeof pollIntervalMs !== 'number' || !Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0) {
      throw invalidParam('pollIntervalMs must be a finite number > 0', 'pollIntervalMs');
    }
    const timeoutMs = options.timeoutMs ?? 300_000;
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw invalidParam('timeoutMs must be a finite number > 0', 'timeoutMs');
    }
    const callerSignal = options.signal;
    if (callerSignal?.aborted) {
      throw callerSignal.reason ?? new Error('Request aborted');
    }

    const waitController = new AbortController();
    let timedOut = false;
    let lastStatus = 'unknown';
    const deadline = Date.now() + timeoutMs;
    const deadlineTimer = setTimeout(() => {
      timedOut = true;
      waitController.abort(new Error('Batch job wait timed out'));
    }, Math.min(timeoutMs, MAX_TIMEOUT_MS));
    const onCallerAbort = () => waitController.abort(callerSignal?.reason);
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

    try {
      while (true) {
        const current = await this.job(jobId, {
          limit: options.limit,
          offset: options.offset,
          signal: waitController.signal,
        });
        lastStatus = current.status;
        if (current.status === 'completed' || current.status === 'failed') {
          return current;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new SubtextError(
            `Timed out waiting for batch job ${jobId} (last status: ${current.status})`,
            { code: 'timeout', status: 504, retryable: true },
          );
        }
        await sleep(Math.min(pollIntervalMs, remaining), waitController.signal);
      }
    } catch (err) {
      if (callerSignal?.aborted) {
        throw callerSignal.reason ?? err;
      }
      if (timedOut) {
        throw new SubtextError(
          `Timed out waiting for batch job ${jobId} (last status: ${lastStatus})`,
          { code: 'timeout', status: 504, retryable: true, raw: err },
        );
      }
      throw err;
    } finally {
      clearTimeout(deadlineTimer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    }
  }

  /** Check remaining credits, plan, rate limit, and optional key cap (0 credits; requires API key). */
  async account(options: RequestOptions = {}): Promise<Account> {
    const data = await this.requestJson<
      Omit<Account, 'key_credit_limit' | 'key_credits_spent'> & {
        key_credit_limit?: number | null;
        key_credits_spent?: number | null;
      }
    >('/api/v1/account', undefined, {}, options.signal);
    return {
      ...data,
      key_credit_limit: data.key_credit_limit ?? null,
      key_credits_spent: data.key_credits_spent ?? null,
    };
  }

  private async requestJson<T>(
    path: string,
    params: URLSearchParams | undefined,
    extraHeaders: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<T> {
    const { response, bodyText } = await this.execute(
      path,
      params,
      extraHeaders,
      'application/json',
      signal,
    );
    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new SubtextError('Subtext API returned invalid JSON', {
        code: 'invalid_response',
        status: response.status,
        retryable: false,
        requestId: response.headers.get('x-request-id') ?? undefined,
        raw: bodyText,
      });
    }
  }

  private async requestJsonPost<T>(
    path: string,
    payload: Record<string, unknown>,
    extraHeaders: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<T> {
    const { response, bodyText } = await this.execute(
      path,
      undefined,
      { 'Content-Type': 'application/json', ...extraHeaders },
      'application/json',
      signal,
      'POST',
      JSON.stringify(payload),
    );
    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new SubtextError('Subtext API returned invalid JSON', {
        code: 'invalid_response',
        status: response.status,
        retryable: false,
        requestId: response.headers.get('x-request-id') ?? undefined,
        raw: bodyText,
      });
    }
  }

  private async requestText(
    path: string,
    params: URLSearchParams | undefined,
    extraHeaders: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<string> {
    const { bodyText } = await this.execute(
      path,
      params,
      extraHeaders,
      'text/plain, text/markdown, text/csv, */*',
      signal,
    );
    return bodyText;
  }

  private async execute(
    path: string,
    params: URLSearchParams | undefined,
    extraHeaders: Record<string, string>,
    accept: string,
    callerSignal?: AbortSignal,
    method: 'GET' | 'POST' | 'DELETE' = 'GET',
    body?: string,
  ): Promise<{ response: Response; bodyText: string }> {
    const query = params && params.toString() ? `?${params.toString()}` : '';
    const url = `${this.baseUrl}${path}${query}`;
    const headers: Record<string, string> = {
      Accept: accept,
      ...extraHeaders,
    };
    const userAgent = sdkUserAgent();
    if (userAgent) {
      headers['User-Agent'] = userAgent;
    }
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    const ambiguousRetrySafe = Boolean(headers['Idempotency-Key']) ||
      (method === 'GET' && path !== '/api/v1/search');

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      let timedOut = false;
      const timer =
        this.timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort(new Error('Request timed out'));
            }, Math.min(this.timeoutMs, MAX_TIMEOUT_MS))
          : undefined;
      const onCallerAbort = () => controller.abort(callerSignal?.reason);
      if (callerSignal) {
        if (callerSignal.aborted) {
          if (timer) clearTimeout(timer);
          throw callerSignal.reason ?? new Error('Request aborted');
        }
        callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      }

      let response: Response;
      let bodyText: string;
      try {
        const init: RequestInit = { method, headers, signal: controller.signal };
        if (body !== undefined) {
          init.body = body;
        }
        response = await this.fetchImpl(url, init);
        bodyText = await response.text();
      } catch (err) {
        if (timer) clearTimeout(timer);
        callerSignal?.removeEventListener('abort', onCallerAbort);
        if (callerSignal?.aborted) {
          throw callerSignal.reason ?? err;
        }
        const wrapped = timedOut
          ? new SubtextError('Request timed out', {
              code: 'timeout',
              status: 504,
              retryable: true,
              raw: err,
            })
          : new SubtextError(
              err instanceof Error ? err.message : 'Network error calling Subtext API',
              {
                code: 'network_error',
                status: 0,
                retryable: true,
                raw: err,
              },
            );
        if (attempt >= this.maxRetries || !ambiguousRetrySafe) {
          throw wrapped;
        }
        await sleep(Math.min(1000 * 2 ** attempt, 10_000), callerSignal);
        continue;
      } finally {
        if (timer) clearTimeout(timer);
        callerSignal?.removeEventListener('abort', onCallerAbort);
      }

      if (response.ok) {
        return { response, bodyText };
      }

      const retryAfter = parseRetryAfterSeconds(response.headers.get('retry-after'));
      const error = this.parseError(response, bodyText, retryAfter);

      const canRetry = attempt < this.maxRetries && canRetryHttpError(error, ambiguousRetrySafe);
      if (!canRetry) {
        throw error;
      }

      const effectiveRetryAfter = error.retryAfter;
      const delayMs =
        effectiveRetryAfter !== undefined
          ? Math.min(effectiveRetryAfter * 1000, 30_000)
          : Math.min(1000 * 2 ** attempt, 10_000);
      await sleep(delayMs, callerSignal);
    }

    throw new SubtextError('Request failed after retries', {
      code: 'internal_error',
      status: 500,
      retryable: false,
    });
  }

  private parseError(response: Response, rawText: string, headerRetryAfter?: number): SubtextError {
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : undefined;
    } catch {
      parsed = undefined;
    }
    const errObj =
      parsed && typeof parsed.error === 'object' && parsed.error !== null
        ? (parsed.error as Record<string, unknown>)
        : undefined;

    const code = typeof errObj?.code === 'string' ? errObj.code : `http_${response.status}`;
    const message =
      typeof errObj?.message === 'string'
        ? errObj.message
        : rawText.trim() || `Subtext API request failed with HTTP ${response.status}`;
    const retryable =
      typeof errObj?.retryable === 'boolean'
        ? errObj.retryable
        : RETRYABLE_STATUSES.has(response.status);
    const requestId =
      typeof errObj?.request_id === 'string'
        ? errObj.request_id
        : (response.headers.get('x-request-id') ?? undefined);
    const docsUrl = typeof errObj?.docs_url === 'string' ? errObj.docs_url : undefined;
    const retryAfter =
      headerRetryAfter !== undefined
        ? headerRetryAfter
        : typeof errObj?.retry_after === 'number' && Number.isFinite(errObj.retry_after)
          ? errObj.retry_after
          : undefined;
    const param = typeof errObj?.param === 'string' ? errObj.param : undefined;
    const creditsRemaining =
      typeof errObj?.credits_remaining === 'number' && Number.isFinite(errObj.credits_remaining)
        ? errObj.credits_remaining
        : parseOptionalInt(response.headers.get('x-credits-remaining'));
    const topupUrl = typeof errObj?.topup_url === 'string' ? errObj.topup_url : undefined;
    const trialExhausted =
      typeof errObj?.trial_exhausted === 'boolean' ? errObj.trial_exhausted : undefined;

    const availableLanguages = Array.isArray(errObj?.available_languages)
      ? errObj.available_languages
          .map((item) =>
            typeof item === 'string'
              ? item
              : item && typeof item === 'object' && typeof (item as { code?: unknown }).code === 'string'
                ? (item as { code: string }).code
                : undefined,
          )
          .filter((v): v is string => Boolean(v))
      : undefined;

    return new SubtextError(message, {
      code,
      status: response.status,
      retryable,
      requestId,
      docsUrl,
      retryAfter,
      param,
      creditsRemaining,
      topupUrl,
      trialExhausted,
      availableLanguages,
      raw: parsed ?? rawText,
    });
  }
}
