# subtextapi (JavaScript / TypeScript SDK)

Zero-dependency TypeScript and JavaScript SDK for the [Subtext](https://subtextapi.com) YouTube Transcript, Comments, Discovery, Queue, and Batch API. Runs on Node.js 18+, Next.js, Vercel Edge, Cloudflare Workers, Bun, and Deno using native `fetch`.

## Install

```bash
npm install subtextapi
```

## Quick start

Create a free API key (50 starter credits on browser sign-up, or 25 via headless `POST /api/v1/signup`; no credit card) at [subtextapi.com/account](https://subtextapi.com/account) and set `SUBTEXT_API_KEY`. In Node.js, `new Subtext()` reads `process.env.SUBTEXT_API_KEY` automatically.

If you omit the key, `transcript()`, `transcriptText()`, `video()`, page 1 of `search()`, and page 1 of top-level `comments()` / `commentsText()` (without `includeReplies` or `cursor`) use the anonymous daily trial (2 calls/day per network). All other methods require an API key.

```ts
import { Subtext, SubtextError } from 'subtextapi';

const subtext = new Subtext(); // reads process.env.SUBTEXT_API_KEY in Node.js

// 1. Fetch structured JSON transcript (1 credit; 24h free Idempotency-Key retries)
const transcript = await subtext.transcript('https://youtu.be/dQw4w9WgXcQ', {
  lang: 'en',
  maxChars: 30_000,
  idempotencyKey: 'yt-dQw4w9WgXcQ-en-json',
});
console.log(transcript.title, transcript.text);

// 2. Fetch Markdown for an LLM prompt (1 credit)
const markdown = await subtext.transcriptText('dQw4w9WgXcQ', {
  format: 'md',
  start: 0,
  end: 600,
});

// 3. Check available caption languages (0 credits, requires API key)
const langs = await subtext.languages('dQw4w9WgXcQ');
console.log(langs.default_language, langs.languages.length);

// 4. Fetch top viewer comments and replies (1 credit, or 2 with includeReplies: true)
const comments = await subtext.comments('dQw4w9WgXcQ', {
  sort: 'top',
  limit: 50,
  includeReplies: true,
});

// 5. Video metadata, search, playlists, and channels
const meta = await subtext.video('dQw4w9WgXcQ');
const search = await subtext.search('neural networks', { type: 'video', sort: 'relevance' });
const shorts = await subtext.search('pizza', { type: 'shorts', subtitles: true });
const clips = await subtext.search('neural networks', {
  includeMatches: true, includeChapters: true, language: 'en', region: 'US',
});
const latest = await subtext.channelLatest('@3blue1brown'); // 0 credits (RSS)

// 6. Async batch transcripts (up to 50 videos, or a playlist / channel)
const created = await subtext.batchTranscripts({
  videos: ['dQw4w9WgXcQ', 'arj7oStGLkU'],
  format: 'md',
  idempotencyKey: 'batch-2026-12-25-run-1', // unique per logical batch; reuse only when retrying
});
const done = await subtext.waitForJob(created.job_id);
console.log(done.status, done.completed_items, done.credits_charged);

// 7. Check remaining balance (0 credits, requires API key)
const account = await subtext.account();
console.log(account.credits_remaining);
```

## Choose a transcript method

| When | Method | What you receive |
| --- | --- | --- |
| Someone is waiting, or you need a time range | `transcript` (GET) | The transcript in the response |
| Independent videos arrive in bursts, or you may disconnect | `queueTranscript` (POST, SDK 1.3.0+) | One durable job ID per video |
| A list of up to 50 videos, playlist or channel belongs together | `batchTranscripts` (Batch POST) | One job ID with per-video results |

GET never switches to a job. Submitting a POST after a GET timeout can charge twice. Both POST methods require an API key.

```ts
import { Subtext } from 'subtextapi';

const client = new Subtext();
const job = await client.queueTranscript('dQw4w9WgXcQ', {
  format: 'text', idempotencyKey: 'order-123-video-1',
});
console.log(job.job_id); // Save this ID before waiting.
const done = await client.waitForJob(job.job_id, { pollIntervalMs: 5000 });
const item = done.results[0];
if (!item || item.error_code) throw new Error(item?.error_code ?? done.error ?? 'No result');
console.log(item.transcript);
```

Use a unique `idempotencyKey` for each operation. If submission times out, retry the same POST with the same key and parameters within 24 hours. Reusing that key across single and Batch requests returns 409. Without a key, each submission can create a new purchase.

A single job reserves one credit on acceptance and spends it only on success. Check the item even when the job says `completed`: `no_captions` costs zero. A wait timeout stops polling. Resume with `job` and the saved ID, or call `cancelTranscriptJob` before processing starts (404 if no longer cancellable). Results expire 24 hours after submission.

Allow up to 500 active single jobs per account, separate from the default five Batch jobs. At the account limit (409), wait for jobs to finish. Polling costs zero credits but shares the account RPM limit. For many jobs, use an HTTPS webhook. Respect `Retry-After` on 429 or 503.

## Methods

| Method | Endpoint | Credits | Returns |
| --- | --- | --- | --- |
| `transcript(video, opts?)` | `GET /api/v1/transcript?format=json` | 1 | `Transcript` (metadata, `segments`, `truncated`, and client-joined `text`) |
| `transcriptText(video, opts?)` | `GET /api/v1/transcript` | 1 | `string` (`md`, `text` with optional `timestamps`, `srt`, `vtt`) |
| `languages(video, opts?)` | `GET /api/v1/languages` | 0 | `Languages` (caption tracks, translation targets, title, channel) |
| `comments(video, opts?)` | `GET /api/v1/comments?format=json` | 1 (2 w/ replies) | `CommentsPage` (`threads`, `next_cursor`, `has_more`, `truncated`, `partial`) |
| `commentsText(video, opts?)` | `GET /api/v1/comments` | 1 (2 w/ replies) | `string` (`md`, `text`, `csv`) |
| `iterateComments(video, opts?)` | `GET /api/v1/comments` | 1/page (2 w/ replies) | Async generator with `maxPages` cap (default `5`) |
| `video(video, opts?)` | `GET /api/v1/video` | 1 | `VideoMetadata` (`title`, `description`, `chapters`, `views`, `tags`, `available_languages`) |
| `playlist(playlist \| { cursor }, opts?)` | `GET /api/v1/playlist` | 1/page | `PlaylistPage` (`items`, `has_more`, `next_cursor`) |
| `iteratePlaylist(playlist, opts?)` | `GET /api/v1/playlist` | 1/page | Async generator with `maxPages` cap (default `5`) |
| `channelVideos(channel \| { cursor }, opts?)` | `GET /api/v1/channel/videos` | 1/page | `ChannelVideosPage` (`items`, `tab`, `has_more`, `next_cursor`) |
| `iterateChannelVideos(channel, opts?)` | `GET /api/v1/channel/videos` | 1/page | Async generator with `maxPages` cap (default `5`) |
| `resolveChannel(channel, opts?)` | `GET /api/v1/channel/resolve` | 0 | `ChannelResolution` (`channel_id`, `handle`, `rss_url`) |
| `channelLatest(channel, opts?)` | `GET /api/v1/channel/latest` | 0 | `ChannelLatest` (`source`, latest ~15 `items` from Atom RSS) |
| `search(query \| { cursor }, opts?)` | `GET /api/v1/search` | 1/page | `SearchPage` (`items` of video (including Shorts)/channel/playlist, `has_more`, `next_cursor`) |
| `iterateSearch(query, opts?)` | `GET /api/v1/search` | 1/page | Async generator with `maxPages` cap (default `5`) |
| `queueTranscript(video, ...)` | `POST /api/v1/transcript/jobs` | 1 on success | `BatchJobCreated` |
| `cancelTranscriptJob(job_id)` | `DELETE /api/v1/transcript/jobs/{job_id}` | 0 | Releases the queued job's reserve |
| `batchTranscripts(opts)` | `POST /api/v1/transcript/batch` | 1/succeeded item | `BatchJobCreated` (`job_id`, `status`, `poll_url`, `expires_at`) |
| `job(jobId, opts?)` | `GET /api/v1/jobs/{job_id}` | 0 | `BatchJob` (`status`, `completed_items`, `failed_items`, `results`) |
| `waitForJob(jobId, opts?)` | `GET /api/v1/jobs/{job_id}` | 0 | Polls `job()` until `completed` or `failed` (`pollIntervalMs`, `timeoutMs`, `signal`) |
| `account(opts?)` | `GET /api/v1/account` | 0 | `Account` (`credits_remaining`, `plan`, `rate_limit_per_minute`) |

## Error handling and retries

On server runtimes (Node.js, Bun, Deno, Cloudflare Workers, Vercel Edge) requests carry `User-Agent: subtextapi-js/<version>`. Browsers keep their own.

By default, the client retries retryable `429`, `500`, `502`, `503`, and `504` responses (plus transient network errors) on `GET` calls (except unkeyed search) up to 2 times (`maxRetries: 2`), honoring `Retry-After` (capped at 30 seconds). On either transcript POST without an `idempotencyKey`, only explicit pre-commit API rejections (`429 rate_limited`, `503 busy`) are retried — generic proxy `503`, `500`/`502`/`504`, and network drops do not retry unless `idempotencyKey` is provided (preventing duplicate jobs). Pass `idempotencyKey` on transcripts, comments, discovery, or batch calls for guaranteed zero double-charging. Set `maxRetries: 0` to disable retries.

Refused calls (`no_captions`, `language_not_available`, `comments_disabled`, `video_unavailable`) cost 0 credits and throw `SubtextError`:

```ts
try {
  await subtext.transcript('dQw4w9WgXcQ', { lang: 'de' });
} catch (err) {
  if (err instanceof SubtextError && err.code === 'language_not_available') {
    console.log('Available tracks:', err.availableLanguages);
  }
}
```

## Migrating from `@supadata/js`

```ts
// Before (@supadata/js)
import { Supadata } from '@supadata/js';
const supadata = new Supadata({ apiKey: process.env.SUPADATA_API_KEY! });
const res = await supadata.transcript({ url: 'https://youtu.be/dQw4w9WgXcQ', lang: 'en', text: true });
console.log(res.content);

// After (subtextapi)
import { Subtext } from 'subtextapi';
const subtext = new Subtext(); // reads process.env.SUBTEXT_API_KEY
const tx = await subtext.transcript('https://youtu.be/dQw4w9WgXcQ', {
  lang: 'en',
  idempotencyKey: 'yt-dQw4w9WgXcQ-en',
});
console.log(tx.text); // plain text; use transcriptText(..., { format: 'md' }) for formatted Markdown
```

## Links

- [JavaScript & Node.js guide](https://subtextapi.com/youtube-transcript-api-javascript)
- [API docs](https://subtextapi.com/api) ([Markdown](https://subtextapi.com/api.md) / [OpenAPI 3.1](https://subtextapi.com/api/openapi.json))
- [Python SDK (`subtextapi`)](https://github.com/vsaranyuk/subtext-python)
- [Hosted MCP Server & Agent Skill](https://subtextapi.com/youtube-mcp-server)
- [n8n Community Node (`n8n-nodes-subtext`)](https://github.com/vsaranyuk/n8n-nodes-subtext)

## License

[MIT](LICENSE)

## Search results

Pass `{ type: 'shorts' }` to receive cards with `kind: 'video'`. Duration and author can be missing on Shorts shelves (0 and empty string). The `subtitles` filter asks YouTube for captioned videos. It cannot guarantee transcript access. Language and region set the YouTube interface locale, not the spoken language.

Request speech snippets and chapters independently on the first page. Each match has `text`, `source`, `start_seconds` and a timestamped `url`. Chapters have `title`, `start` in seconds and `time_text`. Both collections can be empty. English and Russian caption labels are recognized. Other labels yield `source` of `unknown`. Regional language codes such as `zh-TW` and `es-419` are accepted. The cursor carries the original options. YouTube treats date and popularity as preferences, so strict order is not guaranteed.

### Filter and rank video or Shorts results

Each new search contacts YouTube. Without an idempotency key, search retries only explicit rate-limit or busy rejections. Network failures may occur after billing. Supply a unique key per page for safe automatic retries. Reuse `idempotencyKey` only to retry the same request. Each page costs one credit, including pages where all cards were filtered out. A page can be empty and still have a cursor. Pass options on the first request only.

```ts
for await (const page of subtext.iterateSearch('git rebase', {
  minDuration: 60, maxDuration: 900, minViews: 100, excludeLive: true,
  deduplicate: true, compact: true, chaptersLimit: 2, maxPages: 3,
})) {
  console.log(page.stats, page.items);
}
```

`minDuration` and `maxDuration` are inclusive seconds. `minViews` and `maxViews` require exact counts. `channelId` matches a UC identifier and `excludeLive` keeps known non-live videos. Required unknowns are excluded. The page's `stats` reports received, returned, unknown, filtered and duplicate counts. Exact `view_count`, `channel_id` and `is_live` can be missing. Verified count labels include English, Russian, Spanish, German, French and Traditional Chinese. Shorts shelves can lack exact counts or channel IDs.

`deduplicate` remembers the last 128 returned IDs in the cursor. The SDK iterator also suppresses repeats across its entire run. `compact` selects up to one speech match and three relevant chapters per video. Use `matchesLimit` or `chaptersLimit` (1–20) to request ranked excerpts independently. Compare the returned arrays with `matches_count` and `chapters_count`. Compact responses target 12 KiB and keep all cards even if the target is exceeded. Check `stats.budget_trimmed` and `stats.over_budget`. The SDK maps omitted display strings to empty strings and unknown duration to zero.
