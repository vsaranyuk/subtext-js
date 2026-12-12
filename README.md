# subtextapi (JavaScript / TypeScript SDK)

Zero-dependency TypeScript and JavaScript SDK for the [Subtext](https://subtextapi.com) YouTube Transcript and Comments API. Runs on Node.js 18+, Next.js, Vercel Edge, Cloudflare Workers, Bun, and Deno using native `fetch`.

## Install

```bash
npm install subtextapi
```

## Quick start

Create a free API key (25 starter credits, no credit card) at [subtextapi.com/account](https://subtextapi.com/account) and set `SUBTEXT_API_KEY`. In Node.js, `new Subtext()` reads `process.env.SUBTEXT_API_KEY` automatically.

If you omit the key, `transcript()`, `transcriptText()`, and page 1 of top-level `comments()` / `commentsText()` (without `includeReplies` or `cursor`) use the anonymous daily trial (2 calls/day per network). `languages()` and `account()` require an API key.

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

// 5. Check remaining balance (0 credits, requires API key)
const account = await subtext.account();
console.log(account.credits_remaining);
```

## Methods

| Method | Endpoint | Credits | Returns |
| --- | --- | --- | --- |
| `transcript(video, opts?)` | `GET /api/v1/transcript?format=json` | 1 | `Transcript` (metadata, `segments`, `truncated`, and client-joined `text`) |
| `transcriptText(video, opts?)` | `GET /api/v1/transcript` | 1 | `string` (`md`, `text` with optional `timestamps`, `srt`, `vtt`) |
| `languages(video, opts?)` | `GET /api/v1/languages` | 0 | `Languages` (caption tracks, translation targets, title, channel) |
| `comments(video, opts?)` | `GET /api/v1/comments?format=json` | 1 (2 w/ replies) | `CommentsPage` (`threads`, `next_cursor`, `has_more`, `truncated`, `partial`) |
| `commentsText(video, opts?)` | `GET /api/v1/comments` | 1 (2 w/ replies) | `string` (`md`, `text`, `csv`) |
| `iterateComments(video, opts?)` | `GET /api/v1/comments` | 1/page (2 w/ replies) | Async generator with `maxPages` cap (default `5`) |
| `account(opts?)` | `GET /api/v1/account` | 0 | `Account` (`credits_remaining`, `plan`, `rate_limit_per_minute`) |

## Error handling and retries

By default, the client retries retryable `429`, `500`, `502`, `503`, and `504` responses (plus transient network errors) up to 2 times (`maxRetries: 2`), honoring `Retry-After` (capped at 30 seconds). Pass `idempotencyKey` on transcript or comment calls if you want guaranteed zero double-charging across mid-flight network drops. Set `maxRetries: 0` to disable retries.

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
- [n8n Community Node (`n8n-nodes-subtext`)](https://github.com/vsaranyuk/n8n-nodes-subtext)

## License

[MIT](LICENSE)
