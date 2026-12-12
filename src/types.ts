export type TranscriptTextFormat = 'md' | 'text' | 'srt' | 'vtt';
export type CommentsTextFormat = 'md' | 'text' | 'csv';
export type CommentSort = 'top' | 'newest';

export interface SubtextClientOptions {
  /** Subtext API key (starts with `stx_`). Falls back to `process.env.SUBTEXT_API_KEY` in Node.js; omit to use the anonymous daily trial for transcripts and page 1 top-level comments. */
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
