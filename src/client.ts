import { SubtextError } from './errors.js';
import type {
  Account,
  CommentsOptions,
  CommentsPage,
  CommentsTextOptions,
  IterateCommentsOptions,
  Languages,
  RequestOptions,
  SubtextClientOptions,
  Transcript,
  TranscriptOptions,
  TranscriptTextOptions,
} from './types.js';

const DEFAULT_BASE_URL = 'https://subtextapi.com';
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_RETRIES = 2;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const TRANSCRIPT_TEXT_FORMATS = new Set<string>(['md', 'text', 'srt', 'vtt']);
const COMMENTS_TEXT_FORMATS = new Set<string>(['md', 'text', 'csv']);
const COMMENT_SORTS = new Set<string>(['top', 'newest']);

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
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Request aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Request aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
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

function validateIdempotencyKey(key: string): string {
  const trimmed = key.trim();
  if (!IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw new SubtextError(
      'idempotencyKey must be 1 to 128 characters matching [A-Za-z0-9_.:-]',
      { code: 'invalid_parameter', status: 422, retryable: false, param: 'Idempotency-Key' },
    );
  }
  return trimmed;
}

function validateMaxChars(maxChars: number): number {
  if (!Number.isInteger(maxChars) || maxChars < 100 || maxChars > 500_000) {
    throw new SubtextError('maxChars must be an integer between 100 and 500000', {
      code: 'invalid_parameter',
      status: 422,
      retryable: false,
      param: 'max_chars',
    });
  }
  return maxChars;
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
      throw new SubtextError('start must be a finite number >= 0', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'start',
      });
    }
    params.set('start', String(options.start));
  }
  if (options.end !== undefined) {
    if (typeof options.end !== 'number' || !Number.isFinite(options.end) || options.end < 0) {
      throw new SubtextError('end must be a finite number >= 0', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'end',
      });
    }
    if (options.start !== undefined && options.end <= options.start) {
      throw new SubtextError('end must be greater than start', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'end',
      });
    }
    params.set('end', String(options.end));
  }
  if (options.maxChars !== undefined) {
    params.set('max_chars', String(validateMaxChars(options.maxChars)));
  }

  const headers: Record<string, string> = {};
  if (options.idempotencyKey?.trim()) {
    headers['Idempotency-Key'] = validateIdempotencyKey(options.idempotencyKey);
  }
  return { params, headers };
}

function buildCommentsParams(
  video: string,
  format: string,
  options: CommentsOptions = {},
): { params: URLSearchParams; headers: Record<string, string> } {
  const params = new URLSearchParams({ video: validateVideo(video), format });
  if (options.sort !== undefined) {
    if (!COMMENT_SORTS.has(options.sort)) {
      throw new SubtextError("sort must be 'top' or 'newest'", {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'sort',
      });
    }
    params.set('sort', options.sort);
  }
  if (options.limit !== undefined) {
    if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100) {
      throw new SubtextError('limit must be an integer between 1 and 100', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'limit',
      });
    }
    params.set('limit', String(options.limit));
  }
  if (options.cursor?.trim()) params.set('cursor', options.cursor.trim());
  if (options.includeReplies === true) params.set('include_replies', 'true');
  if (options.search?.trim()) {
    const search = options.search.trim();
    if (search.length > 200) {
      throw new SubtextError('search cannot exceed 200 characters', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'search',
      });
    }
    params.set('search', search);
  }
  if (options.maxChars !== undefined) {
    params.set('max_chars', String(validateMaxChars(options.maxChars)));
  }

  const headers: Record<string, string> = {};
  if (options.idempotencyKey?.trim()) {
    headers['Idempotency-Key'] = validateIdempotencyKey(options.idempotencyKey);
  }
  return { params, headers };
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
      throw new SubtextError('baseUrl must start with http:// or https://', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
      });
    }
    this.baseUrl = rawBase.replace(/\/api\/v1$/i, '');

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new SubtextError('timeoutMs must be a finite number >= 0', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
      });
    }
    this.timeoutMs = timeoutMs;

    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    if (typeof maxRetries !== 'number' || !Number.isFinite(maxRetries) || maxRetries < 0) {
      throw new SubtextError('maxRetries must be a finite integer >= 0', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
      });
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
      throw new SubtextError("format must be 'md', 'text', 'srt', or 'vtt'", {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'format',
      });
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
      throw new SubtextError("format must be 'md', 'text', or 'csv'", {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
        param: 'format',
      });
    }
    const { params, headers } = buildCommentsParams(video, format, options);
    return this.requestText('/api/v1/comments', params, headers, options.signal);
  }

  /** Paginate through comment pages with a mandatory `maxPages` credit cap (default: 5 pages). */
  async *iterateComments(
    video: string,
    options: IterateCommentsOptions = {},
  ): AsyncGenerator<CommentsPage, void, undefined> {
    const maxPages = options.maxPages ?? 5;
    if (!Number.isInteger(maxPages) || maxPages < 1) {
      throw new SubtextError('maxPages must be an integer >= 1', {
        code: 'invalid_parameter',
        status: 422,
        retryable: false,
      });
    }
    const { maxPages: _ignored, ...rest } = options;
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const result = await this.comments(video, { ...rest, cursor });
      yield result;
      if (!result.has_more || !result.next_cursor) break;
      cursor = result.next_cursor;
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
  ): Promise<{ response: Response; bodyText: string }> {
    const query = params && params.toString() ? `?${params.toString()}` : '';
    const url = `${this.baseUrl}${path}${query}`;
    const headers: Record<string, string> = {
      Accept: accept,
      ...extraHeaders,
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      let timedOut = false;
      const timer =
        this.timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort(new Error('Request timed out'));
            }, this.timeoutMs)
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
        response = await this.fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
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
        if (attempt >= this.maxRetries) {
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

      const canRetry = attempt < this.maxRetries && error.retryable;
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
