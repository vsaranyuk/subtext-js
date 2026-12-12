import assert from 'node:assert/strict';
import test from 'node:test';
import { Subtext, SubtextError } from '../dist/esm/index.js';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('transcript() sends Bearer auth, query params, Idempotency-Key, and computes .text', async () => {
  const seen = [];
  const client = new Subtext({
    apiKey: 'stx_test_key',
    fetch: async (url, init) => {
      seen.push({ url: String(url), init });
      return jsonResponse({
        video_id: 'dQw4w9WgXcQ',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        title: 'Test',
        author: 'Channel',
        author_url: 'https://youtube.com/@channel',
        language: 'en',
        language_name: 'English',
        source_language: 'en',
        translated: false,
        auto_generated: false,
        duration: 120,
        segments: [
          { start: 0, duration: 2, text: 'Hello' },
          { start: 2, duration: 3, text: 'world' },
        ],
        truncated: false,
      });
    },
  });

  const res = await client.transcript('dQw4w9WgXcQ', {
    lang: 'en',
    start: 0,
    end: 60,
    maxChars: 10000,
    idempotencyKey: 'tx-1',
  });

  assert.equal(seen.length, 1);
  const parsed = new URL(seen[0].url);
  assert.equal(parsed.pathname, '/api/v1/transcript');
  assert.equal(parsed.searchParams.get('video'), 'dQw4w9WgXcQ');
  assert.equal(parsed.searchParams.get('format'), 'json');
  assert.equal(parsed.searchParams.get('lang'), 'en');
  assert.equal(parsed.searchParams.get('start'), '0');
  assert.equal(parsed.searchParams.get('end'), '60');
  assert.equal(parsed.searchParams.get('max_chars'), '10000');
  assert.equal(seen[0].init.headers.Authorization, 'Bearer stx_test_key');
  assert.equal(seen[0].init.headers['Idempotency-Key'], 'tx-1');
  assert.equal(res.text, 'Hello world');
});

test('transcriptText() omits Authorization for anonymous trial when no apiKey is set', async () => {
  const prev = process.env.SUBTEXT_API_KEY;
  delete process.env.SUBTEXT_API_KEY;
  try {
    let sentHeaders;
    const client = new Subtext({
      fetch: async (_url, init) => {
        sentHeaders = init.headers;
        return new Response('[0:00] Plain text', { status: 200 });
      },
    });
    const text = await client.transcriptText('dQw4w9WgXcQ', { format: 'text', timestamps: true });
    assert.equal(text, '[0:00] Plain text');
    assert.equal(sentHeaders.Authorization, undefined);
  } finally {
    if (prev !== undefined) process.env.SUBTEXT_API_KEY = prev;
  }
});

test('languages(), comments(), commentsText(), and account() map exact endpoints', async () => {
  const urls = [];
  const client = new Subtext({
    apiKey: 'stx_abc',
    fetch: async (url) => {
      urls.push(String(url));
      const u = new URL(String(url));
      if (u.pathname === '/api/v1/languages') {
        return jsonResponse({ video_id: 'dQw4w9WgXcQ', default_language: 'en', languages: [], translation_languages: [] });
      }
      if (u.pathname === '/api/v1/comments' && u.searchParams.get('format') === 'json') {
        return jsonResponse({ video_id: 'dQw4w9WgXcQ', has_more: false, next_cursor: null, threads: [], truncated: false });
      }
      if (u.pathname === '/api/v1/comments') {
        return new Response('# Comments', { status: 200 });
      }
      return jsonResponse({ credits_remaining: 25, plan: 'free', rate_limit_per_minute: 60, key_credit_limit: null, key_credits_spent: null });
    },
  });

  const langs = await client.languages('dQw4w9WgXcQ');
  assert.equal(langs.default_language, 'en');
  const page = await client.comments('dQw4w9WgXcQ', { sort: 'newest', limit: 25, includeReplies: true, search: 'price' });
  assert.deepEqual(page.threads, []);
  const md = await client.commentsText('dQw4w9WgXcQ', { format: 'md' });
  assert.equal(md, '# Comments');
  const acc = await client.account();
  assert.equal(acc.credits_remaining, 25);
  assert.equal(urls.length, 4);
});

test('iterateComments() respects maxPages safety cap', async () => {
  let calls = 0;
  const client = new Subtext({
    apiKey: 'stx_abc',
    fetch: async () => {
      calls++;
      return jsonResponse({
        video_id: 'dQw4w9WgXcQ',
        has_more: true,
        next_cursor: `cur_${calls}`,
        threads: [{ comment_id: `c_${calls}` }],
        truncated: false,
      });
    },
  });

  const pages = [];
  for await (const page of client.iterateComments('dQw4w9WgXcQ', { maxPages: 2 })) {
    pages.push(page);
  }
  assert.equal(pages.length, 2);
  assert.equal(calls, 2);
});

test('retries 503 with Retry-After: 0 and throws typed SubtextError on 404 language_not_available', async () => {
  let attempts = 0;
  const client = new Subtext({
    apiKey: 'stx_abc',
    maxRetries: 2,
    fetch: async () => {
      attempts++;
      if (attempts === 1) {
        return jsonResponse(
          { error: { code: 'busy', message: 'Busy', retryable: true } },
          503,
          { 'retry-after': '0' },
        );
      }
      return jsonResponse(
        {
          error: {
            code: 'language_not_available',
            message: 'No caption track for de.',
            retryable: false,
            request_id: 'req_404',
            available_languages: [{ code: 'en', name: 'English' }, { code: 'es', name: 'Spanish' }],
          },
        },
        404,
      );
    },
  });

  await assert.rejects(
    () => client.transcript('dQw4w9WgXcQ', { lang: 'de' }),
    (err) => {
      assert.ok(err instanceof SubtextError);
      assert.equal(err.code, 'language_not_available');
      assert.equal(err.status, 404);
      assert.equal(err.retryable, false);
      assert.equal(err.requestId, 'req_404');
      assert.deepEqual(err.availableLanguages, ['en', 'es']);
      return true;
    },
  );
  assert.equal(attempts, 2);
});

test('client-side validation rejects bad ranges and bad Idempotency-Key before fetch', async () => {
  let called = false;
  const client = new Subtext({
    fetch: async () => {
      called = true;
      return jsonResponse({});
    },
  });

  await assert.rejects(() => client.transcript('dQw4w9WgXcQ', { start: 100, end: 50 }), SubtextError);
  await assert.rejects(() => client.transcript('dQw4w9WgXcQ', { maxChars: 50 }), SubtextError);
  await assert.rejects(() => client.transcript('dQw4w9WgXcQ', { idempotencyKey: 'has space' }), SubtextError);
  await assert.rejects(() => client.comments('dQw4w9WgXcQ', { limit: 101 }), SubtextError);
  await assert.rejects(() => client.transcriptText('dQw4w9WgXcQ', { format: /** @type {any} */ ('json') }), SubtextError);
  await assert.rejects(() => client.commentsText('dQw4w9WgXcQ', { format: /** @type {any} */ ('txt') }), SubtextError);
  await assert.rejects(() => client.comments('dQw4w9WgXcQ', { sort: /** @type {any} */ ('recent') }), SubtextError);
  assert.throws(() => new Subtext({ baseUrl: 'ftp://example.com' }), SubtextError);
  assert.throws(() => new Subtext({ timeoutMs: -1 }), SubtextError);
  assert.throws(() => new Subtext({ maxRetries: -1 }), SubtextError);
  assert.equal(called, false);
});

test('normalizes omitted response fields, cleans whitespace in .text, and strips /api/v1 from baseUrl', async () => {
  const seen = [];
  const client = new Subtext({
    apiKey: 'stx_abc',
    baseUrl: 'https://subtextapi.com/api/v1/',
    fetch: async (url) => {
      seen.push(String(url));
      const u = new URL(String(url));
      if (u.pathname === '/api/v1/transcript') {
        return jsonResponse({
          video_id: 'dQw4w9WgXcQ',
          url: 'https://youtu.be/dQw4w9WgXcQ',
          title: 'Demo',
          author: 'Channel',
          author_url: '',
          language: 'en',
          language_name: 'English',
          source_language: 'en',
          translated: false,
          auto_generated: false,
          duration: 10,
          segments: [
            { start: 0, duration: 2, text: '  Hello\n  there  ' },
            { start: 2, duration: 2, text: '   ' },
            { start: 4, duration: 2, text: 'world\t!' },
          ],
        });
      }
      if (u.pathname === '/api/v1/comments') {
        return jsonResponse({
          video_id: 'dQw4w9WgXcQ',
          has_more: false,
          next_cursor: null,
          threads: [],
        });
      }
      return jsonResponse({ credits_remaining: 10, plan: 'free', rate_limit_per_minute: 60 });
    },
  });

  const tx = await client.transcript('dQw4w9WgXcQ');
  assert.equal(tx.truncated, false);
  assert.equal(tx.text, 'Hello there world !');

  const page = await client.comments('dQw4w9WgXcQ');
  assert.equal(page.truncated, false);
  assert.equal(page.partial, false);

  const acc = await client.account();
  assert.equal(acc.key_credit_limit, null);
  assert.equal(acc.key_credits_spent, null);

  assert.ok(seen.every((u) => !u.includes('/api/v1/api/v1')));
});

test('wraps network errors, timeouts, malformed 2xx JSON, and header error metadata in SubtextError', async () => {
  let attempts = 0;
  const retryingClient = new Subtext({
    apiKey: 'stx_abc',
    maxRetries: 1,
    fetch: async () => {
      attempts++;
      if (attempts === 1) {
        throw new TypeError('fetch failed');
      }
      return jsonResponse({ credits_remaining: 42, plan: 'pro', rate_limit_per_minute: 120 });
    },
  });
  const acc = await retryingClient.account();
  assert.equal(acc.credits_remaining, 42);
  assert.equal(attempts, 2);

  const timeoutClient = new Subtext({
    apiKey: 'stx_abc',
    maxRetries: 0,
    timeoutMs: 25,
    fetch: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      }),
  });
  await assert.rejects(
    () => timeoutClient.account(),
    (err) => err instanceof SubtextError && err.code === 'timeout' && err.status === 504 && err.retryable === true,
  );

  const badJsonClient = new Subtext({
    apiKey: 'stx_abc',
    maxRetries: 0,
    fetch: async () => new Response('not-json', { status: 200, headers: { 'x-request-id': 'req_bad' } }),
  });
  await assert.rejects(
    () => badJsonClient.account(),
    (err) => err instanceof SubtextError && err.code === 'invalid_response' && err.requestId === 'req_bad',
  );

  const headerFallbackClient = new Subtext({
    apiKey: 'stx_abc',
    maxRetries: 0,
    fetch: async () =>
      jsonResponse(
        {
          error: {
            code: 'insufficient_credits',
            message: 'Out of credits',
            retryable: false,
            topup_url: 'https://subtextapi.com/pricing',
            trial_exhausted: false,
          },
        },
        402,
        { 'x-request-id': 'req_hdr', 'x-credits-remaining': '0' },
      ),
  });
  await assert.rejects(
    () => headerFallbackClient.transcript('dQw4w9WgXcQ'),
    (err) =>
      err instanceof SubtextError &&
      err.code === 'insufficient_credits' &&
      err.requestId === 'req_hdr' &&
      err.creditsRemaining === 0 &&
      err.topupUrl === 'https://subtextapi.com/pricing' &&
      err.trialExhausted === false,
  );
});
