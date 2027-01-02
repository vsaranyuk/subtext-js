export type TranscriptTextFormat = 'md' | 'text' | 'srt' | 'vtt';
export type CommentsTextFormat = 'md' | 'text' | 'csv';
export type CommentSort = 'top' | 'newest';
export type ChannelTab = 'videos' | 'shorts' | 'streams';
export type SearchType = 'video' | 'shorts' | 'channel' | 'playlist';
export type SearchSort = 'relevance' | 'views' | 'date';
export type UploadDateFilter = 'all' | 'hour' | 'today' | 'week' | 'month' | 'year';
export type DurationFilter = 'all' | 'short' | 'medium' | 'long';
export type LatestSource = 'rss' | 'browse';
export type BatchFormat = 'json' | 'text' | 'md' | 'srt' | 'vtt';
export type BatchSourceKind = 'videos' | 'playlist' | 'channel';
export type BatchJobStatus = 'queued' | 'running' | 'completed' | 'failed';
export type BatchItemStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface SubtextClientOptions {
  /** Subtext API key (starts with `stx_`). Falls back to `process.env.SUBTEXT_API_KEY` in Node.js; omit to use the anonymous daily trial for transcripts, video metadata, page 1 search, and page 1 top-level comments. */
  apiKey?: string;
  /** Override API origin (default: `https://subtextapi.com`). */
  baseUrl?: string;
  /** Per-request timeout in milliseconds (default: `60000`). */
  timeoutMs?: number;
  /** Automatic retries on retryable HTTP 429, 500, 502, 503, and 504 responses plus transient network errors (default: `2`; set `0` to disable). */
  maxRetries?: number;
  /** Custom `fetch` implementation (defaults to global `fetch`). */
  fetch?: typeof globalThis.fetch;
}

export interface RequestOptions {
  /** Optional `AbortSignal` to cancel the request. */
  signal?: AbortSignal;
}

export interface TranscriptOptions extends RequestOptions {
  /** Caption language code (for example `en` or `pt-BR`). Uses the video's original language when omitted. */
  lang?: string;
  /** Target language code for YouTube caption translation (best effort; YouTube may refuse). */
  translate?: string;
  /** Inclusive start offset in seconds (`>= 0`). */
  start?: number;
  /** Inclusive end offset in seconds (`>= 0`; must exceed `start` when `start` is also set). */
  end?: number;
  /** Optional character cap (`100` to `500000`) to fit LLM context windows. */
  maxChars?: number;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). Duplicate retries with identical parameters within 24 hours cost 0 credits. */
  idempotencyKey?: string;
}

export interface TranscriptTextOptions extends TranscriptOptions {
  /** Output format (default: `'md'`). */
  format?: TranscriptTextFormat;
  /** Prefix each paragraph with `[m:ss]` when `format` is `'text'` (default: `false`). */
  timestamps?: boolean;
}

export interface CommentsOptions extends RequestOptions {
  /** Comment sort order (default: `'top'`). */
  sort?: CommentSort;
  /** Top-level comments (or replies with a `replies_cursor`) per page (`1` to `100`, default: `100`). */
  limit?: number;
  /** Opaque `next_cursor` or thread `replies_cursor` from a previous JSON response. */
  cursor?: string;
  /** Expand initial replies for up to 10 top threads on the page (costs 2 credits instead of 1). */
  includeReplies?: boolean;
  /** Case-insensitive filter matched against comment text and author on the returned page (max 200 chars). */
  search?: string;
  /** Optional character cap (`100` to `500000`). */
  maxChars?: number;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface CommentsTextOptions extends CommentsOptions {
  /** Output format (default: `'md'`). */
  format?: CommentsTextFormat;
}

export interface IterateCommentsOptions extends Omit<CommentsOptions, 'cursor' | 'idempotencyKey'> {
  /** Hard page limit to avoid spending unbounded credits on viral videos (default: `5`). */
  maxPages?: number;
}

export interface VideoOptions extends RequestOptions {
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface PlaylistOptions extends RequestOptions {
  /** Items per page (`1` to `100`, default: `100`). */
  limit?: number;
  /** Pagination cursor from a previous `PlaylistPage` (cannot be combined with a playlist ID/URL). */
  cursor?: string;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface PlaylistCursorOptions extends RequestOptions {
  /** Pagination cursor (`cur_v1....`) from a previous `PlaylistPage`. */
  cursor: string;
  /** Items per page (`1` to `100`, default: `100`). */
  limit?: number;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface IteratePlaylistOptions extends RequestOptions {
  /** Items per page (`1` to `100`, default: `100`). */
  limit?: number;
  /** Hard page limit to avoid unbounded credit spend (default: `5`). */
  maxPages?: number;
}

export interface ChannelVideosOptions extends RequestOptions {
  /** Channel tab (`'videos'`, `'shorts'`, or `'streams'`; default `'videos'`). */
  tab?: ChannelTab;
  /** Items per page (`1` to `100`, default: `100`). */
  limit?: number;
  /** Pagination cursor from a previous `ChannelVideosPage` (cannot be combined with a channel). */
  cursor?: string;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface ChannelVideosCursorOptions extends RequestOptions {
  /** Pagination cursor (`cur_v1....`) from a previous `ChannelVideosPage`. */
  cursor: string;
  /** Items per page (`1` to `100`, default: `100`). */
  limit?: number;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface IterateChannelVideosOptions extends RequestOptions {
  /** Channel tab (default: `'videos'`). */
  tab?: ChannelTab;
  /** Items per page (`1` to `100`, default: `100`). */
  limit?: number;
  /** Hard page limit to avoid unbounded credit spend (default: `5`). */
  maxPages?: number;
}

export interface SearchOptions extends RequestOptions {
  /** Result type (default: `'video'`). */
  type?: SearchType;
  /** Request results with subtitles. Track availability may vary. */
  subtitles?: boolean;
  includeMatches?: boolean;
  includeChapters?: boolean;
  minDuration?: number;
  maxDuration?: number;
  minViews?: number;
  maxViews?: number;
  channelId?: string;
  excludeLive?: boolean;
  deduplicate?: boolean;
  compact?: boolean;
  chaptersLimit?: number;
  matchesLimit?: number;
  /** YouTube interface language, e.g. en, zh-TW or es-419. */
  language?: string;
  /** Two-letter country code. */
  region?: string;
  /** Sort order (default: `'relevance'`). */
  sort?: SearchSort;
  /** Upload date filter (default: `'all'`). */
  uploadDate?: UploadDateFilter;
  /** Duration filter (default: `'all'`). */
  duration?: DurationFilter;
  /** Pagination cursor from a previous `SearchPage` (cannot be combined with a query). */
  cursor?: string;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface SearchCursorOptions extends RequestOptions {
  /** Pagination cursor (`cur_v1....`) from a previous `SearchPage`. */
  cursor: string;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). */
  idempotencyKey?: string;
}

export interface IterateSearchOptions extends Omit<SearchOptions, 'cursor' | 'idempotencyKey'> {
  /** Hard page limit to avoid unbounded credit spend (default: `5`). */
  maxPages?: number;
}

export interface BatchTranscriptsOptions extends RequestOptions {
  /** Explicit list of 1 to 50 YouTube video URLs or IDs (mutually exclusive with `playlist` and `channel`). */
  videos?: string[];
  /** YouTube playlist URL or ID to expand (mutually exclusive with `videos` and `channel`). */
  playlist?: string;
  /** YouTube channel `@handle`, `UC...` ID, or URL to expand (mutually exclusive with `videos` and `playlist`). */
  channel?: string;
  /** Channel tab when `channel` is set (default: `'videos'`). */
  tab?: ChannelTab;
  /** Max items to expand from `playlist` or `channel` (`1` to `50`, default: `20`). */
  limit?: number;
  /** Caption language code (optional). */
  lang?: string;
  /** Target translation language code (optional). */
  translate?: string;
  /** Transcript output format for each item (default: `'json'`). */
  format?: BatchFormat;
  /** Prefix paragraphs with `[m:ss]` when `format` is `'text'` (default: `false`). */
  timestamps?: boolean;
  /** Optional HTTPS webhook URL receiving completion/failure notifications. */
  webhookUrl?: string;
  /** Optional `Idempotency-Key` header (`[A-Za-z0-9_.:-]{1,128}`). Strongly recommended for safe retries. */
  idempotencyKey?: string;
}

export type QueueTranscriptOptions = Omit<
  BatchTranscriptsOptions, 'videos' | 'playlist' | 'channel' | 'tab' | 'limit'
>;

export interface JobOptions extends RequestOptions {
  /** Max item results returned in this page (`1` to `50`, default: `50`). */
  limit?: number;
  /** Zero-based item offset for pagination (default: `0`). */
  offset?: number;
}

export interface WaitForJobOptions extends JobOptions {
  /** Delay between polls in milliseconds (default: `2000`). */
  pollIntervalMs?: number;
  /** Total wait timeout in milliseconds before throwing a `timeout` `SubtextError` (default: `300000`). */
  timeoutMs?: number;
}

export interface Segment {
  start: number;
  duration: number;
  text: string;
}

export interface Transcript {
  video_id: string;
  url: string;
  title: string;
  author: string;
  author_url: string;
  language: string;
  language_name: string;
  source_language: string;
  translated: boolean;
  auto_generated: boolean;
  duration: number;
  segments: Segment[];
  truncated: boolean;
  /** Convenience plain text joined from non-empty `segments` (computed client-side). */
  text: string;
}

export interface Track {
  code: string;
  name: string;
  auto_generated: boolean;
  translatable: boolean;
}

export interface TranslationLanguage {
  code: string;
  name: string;
}

export interface Languages {
  video_id: string;
  title: string;
  author: string;
  author_url: string;
  default_language: string;
  languages: Track[];
  translation_languages: TranslationLanguage[];
}

export interface CommentItem {
  comment_id: string;
  parent_id: string | null;
  is_reply: boolean;
  author: string;
  author_id: string;
  author_url: string;
  author_is_creator: boolean;
  author_is_verified: boolean;
  author_is_member: boolean;
  text: string;
  published_time: string;
  like_count: number;
  like_count_text: string;
  reply_count: number;
  is_pinned: boolean;
  is_hearted: boolean;
  url: string;
}

export interface CommentThread extends CommentItem {
  replies: CommentItem[];
  has_more_replies: boolean;
  replies_cursor: string | null;
}

export interface CommentsPage {
  video_id: string;
  url: string;
  title: string;
  author: string;
  author_url: string;
  sort: CommentSort;
  parent_id: string | null;
  total_count_approx: number | null;
  thread_count: number;
  comment_count: number;
  has_more: boolean;
  next_cursor: string | null;
  threads: CommentThread[];
  truncated: boolean;
  partial: boolean;
}

export interface Account {
  credits_remaining: number;
  plan: string;
  rate_limit_per_minute: number;
  key_credit_limit: number | null;
  key_credits_spent: number | null;
}

export interface Chapter {
  title: string;
  start: number;
  time_text: string;
}

export interface VideoMetadata {
  video_id: string;
  url: string;
  title: string;
  description: string;
  author: string;
  author_id: string;
  author_url: string;
  duration: number;
  views: number | null;
  likes: number | null;
  published_at: string;
  tags: string[];
  chapters: Chapter[];
  thumbnail_url: string;
  is_live: boolean;
  default_language: string;
  available_languages: Track[];
  credits_remaining: number | null;
}

export interface PlaylistItem {
  video_id: string;
  url: string;
  title: string;
  author: string;
  author_url: string;
  duration: number;
  duration_text: string;
  thumbnail_url: string;
  index: number;
}

export interface PlaylistPage {
  playlist_id: string;
  title: string;
  author: string;
  author_url: string;
  video_count: number | null;
  items: PlaylistItem[];
  has_more: boolean;
  next_cursor: string | null;
  credits_remaining: number | null;
}

export interface ChannelVideoItem {
  video_id: string;
  url: string;
  title: string;
  author: string;
  duration: number;
  duration_text: string;
  published_text: string;
  view_count_text: string;
  thumbnail_url: string;
}

export interface ChannelVideosPage {
  channel_id: string;
  channel_title: string;
  handle: string;
  channel_url: string;
  tab: ChannelTab;
  items: ChannelVideoItem[];
  has_more: boolean;
  next_cursor: string | null;
  credits_remaining: number | null;
}

export interface ChannelResolution {
  channel_id: string;
  handle: string;
  title: string;
  channel_url: string;
  rss_url: string;
  resolved_from: string;
}

export interface RssVideoItem {
  video_id: string;
  url: string;
  title: string;
  author: string;
  published_at: string;
  updated_at: string;
  description: string;
  views: number | null;
  thumbnail_url: string;
}

export interface ChannelLatest {
  channel_id: string;
  channel_title: string;
  channel_url: string;
  rss_url: string;
  source: LatestSource;
  items: RssVideoItem[];
}

export interface SearchMatch {
  text: string;
  source: 'automatic_captions' | 'creator_captions' | 'unknown';
  start_seconds: number;
  url: string;
}

export interface SearchVideoItem {
  view_count?: number | null;
  is_live?: boolean | null;
  channel_id?: string | null;
  matches_count?: number;
  chapters_count?: number;
  matches?: SearchMatch[];
  chapters?: Chapter[];
  kind: 'video';
  video_id: string;
  url: string;
  title: string;
  author: string;
  author_url: string;
  duration: number;
  duration_text: string;
  published_text: string;
  view_count_text: string;
  thumbnail_url: string;
}

export interface SearchChannelItem {
  kind: 'channel';
  channel_id: string;
  channel_url: string;
  title: string;
  handle: string;
  subscriber_text: string;
  description: string;
  thumbnail_url: string;
}

export interface SearchPlaylistItem {
  kind: 'playlist';
  playlist_id: string;
  playlist_url: string;
  title: string;
  author: string;
  video_count: number | null;
  thumbnail_url: string;
}

export type SearchItem = SearchVideoItem | SearchChannelItem | SearchPlaylistItem;

export interface SearchStats {
  received: number;
  returned: number;
  unknown: number;
  filtered: number;
  duplicates: number;
  history_trimmed: boolean;
  budget_trimmed?: boolean;
  over_budget?: boolean;
}

export interface SearchPage {
  stats?: SearchStats;
  query: string;
  type: SearchType;
  items: SearchItem[];
  has_more: boolean;
  next_cursor: string | null;
  credits_remaining: number | null;
}

export interface BatchJobCreated {
  job_id: string;
  status: BatchJobStatus;
  kind: BatchSourceKind;
  total_items: number;
  poll_url: string;
  created_at: number;
  expires_at: number;
}

export interface BatchItem {
  index: number;
  video_id: string;
  url: string;
  status: BatchItemStatus;
  title: string;
  author: string;
  language: string;
  duration: number;
  charged: number;
  transcript: Record<string, unknown> | string | null;
  error_code: string | null;
  error: string | null;
}

export interface BatchJob {
  job_id: string;
  kind: BatchSourceKind;
  status: BatchJobStatus;
  total_items: number;
  completed_items: number;
  failed_items: number;
  credits_charged: number;
  has_webhook: boolean;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  expires_at: number;
  error: string | null;
  results: BatchItem[];
}
