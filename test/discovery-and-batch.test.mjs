import assert from 'node:assert/strict';
import test from 'node:test';
import { Subtext, SubtextError } from '../dist/esm/index.js';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function queuedBatchResponse(jobId = 'job_retry1') {
  return jsonResponse(
    {
      job_id: jobId,
      status: 'queued',
      kind: 'videos',
      total_items: 1,
      poll_url: `/api/v1/jobs/${jobId}`,
      created_at: 1,
      expires_at: 2,
    },
    202,
  );
}

test('video() sends query param, Idempotency-Key, and normalizes arrays', async () => {
  const seen = [];
  const client = new Subtext({
    apiKey: 'stx_test',
    fetch: async (url, init) => {
      seen.push({ url: String(url), init });
      return jsonResponse({
        video_id: 'dQw4w9WgXcQ',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        title: 'Demo video',
        description: 'Details',
        author: 'Channel',
        author_id: 'UCYO_jab_esuFRV4b17AJtAw',
        author_url: 'https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw',
        duration: 212,
        views: 1000,
        likes: 50,
        published_at: '2026-01-01',
        tags: ['tutorial'],
        chapters: [{ title: 'Intro', start: 0, time_text: '0:00' }],
        thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        is_live: false,
        default_language: 'en',
        available_languages: [{ code: 'en', name: 'English', auto_generated: false, translatable: true }],
        credits_remaining: 98,
      });
    },
  });

  const meta = await client.video('dQw4w9WgXcQ', { idempotencyKey: 'vid-1' });
  const parsed = new URL(seen[0].url);
  assert.equal(parsed.pathname, '/api/v1/video');
  assert.equal(parsed.searchParams.get('video'), 'dQw4w9WgXcQ');
  assert.equal(seen[0].init.headers['Idempotency-Key'], 'vid-1');
  assert.equal(meta.title, 'Demo video');
  assert.equal(meta.chapters[0].title, 'Intro');
  assert.equal(meta.credits_remaining, 98);
});

test('iteratePlaylist(), iterateChannelVideos(), iterateSearch(), and bare cur_v1. cursors', async () => {
  const seen = [];
  const client = new Subtext({
    apiKey: 'stx_test',
    fetch: async (url) => {
      const parsed = new URL(String(url));
      seen.push({ path: parsed.pathname, params: Object.fromEntries(parsed.searchParams.entries()) });
      const isSecond = parsed.searchParams.has('cursor');
      if (parsed.pathname === '/api/v1/playlist') {
        return jsonResponse({
          playlist_id: 'PL1234567890',
          title: 'Course',
          author: 'Teacher',
          author_url: '',
          video_count: 2,
          items: [{ video_id: isSecond ? 'v2' : 'v1', index: isSecond ? 1 : 0 }],
          has_more: !isSecond,
          next_cursor: isSecond ? null : 'cur_v1.pl_next',
          credits_remaining: 97,
        });
      }
      if (parsed.pathname === '/api/v1/channel/videos') {
        return jsonResponse({
          channel_id: 'UC1234567890123456789012',
          channel_title: 'Chan',
          handle: '@chan',
          channel_url: '',
          tab: 'shorts',
          items: [{ video_id: isSecond ? 's2' : 's1' }],
          has_more: !isSecond,
          next_cursor: isSecond ? null : 'cur_v1.ch_next',
          credits_remaining: 96,
        });
      }
      return jsonResponse({
        query: 'neural networks',
        type: 'video',
        items: [{ kind: 'video', video_id: isSecond ? 'sr2' : 'sr1' }],
        has_more: !isSecond,
        next_cursor: isSecond ? null : 'cur_v1.sr_next',
        credits_remaining: 95,
      });
    },
  });

  const plIds = [];
  for await (const page of client.iteratePlaylist('PL1234567890', { limit: 10 })) {
    plIds.push(page.items[0].video_id);
  }
  assert.deepEqual(plIds, ['v1', 'v2']);

  const chIds = [];
  for await (const page of client.iterateChannelVideos('@chan', { tab: 'shorts', limit: 15 })) {
    chIds.push(page.items[0].video_id);
  }
  assert.deepEqual(chIds, ['s1', 's2']);

  const srIds = [];
  for await (const page of client.iterateSearch('neural networks', {
    type: 'video',
    sort: 'views',
    uploadDate: 'month',
    duration: 'medium',
  })) {
    srIds.push(page.items[0].video_id);
  }
  assert.deepEqual(srIds, ['sr1', 'sr2']);

  // Bare cur_v1. cursor strings as first argument forward cleanly as cursor param.
  await client.playlist('cur_v1.bare_pl', { limit: 5 });
  await client.channelVideos('cur_v1.bare_ch');
  await client.search('cur_v1.bare_sr');

  assert.deepEqual(seen, [
    { path: '/api/v1/playlist', params: { playlist: 'PL1234567890', limit: '10' } },
    { path: '/api/v1/playlist', params: { cursor: 'cur_v1.pl_next', limit: '10' } },
    { path: '/api/v1/channel/videos', params: { channel: '@chan', tab: 'shorts', limit: '15' } },
    { path: '/api/v1/channel/videos', params: { cursor: 'cur_v1.ch_next', limit: '15' } },
    {
      path: '/api/v1/search',
      params: {
        q: 'neural networks',
        type: 'video',
        sort: 'views',
        upload_date: 'month',
        duration: 'medium',
      },
    },
    { path: '/api/v1/search', params: { cursor: 'cur_v1.sr_next' } },
    { path: '/api/v1/playlist', params: { cursor: 'cur_v1.bare_pl', limit: '5' } },
    { path: '/api/v1/channel/videos', params: { cursor: 'cur_v1.bare_ch' } },
    { path: '/api/v1/search', params: { cursor: 'cur_v1.bare_sr' } },
  ]);
});

test('resolveChannel() and channelLatest() hit exact endpoints', async () => {
  const paths = [];
  const client = new Subtext({
    apiKey: 'stx_test',
    fetch: async (url) => {
      const parsed = new URL(String(url));
      paths.push(parsed.pathname);
      if (parsed.pathname === '/api/v1/channel/resolve') {
        return jsonResponse({
          channel_id: 'UCYO_jab_esuFRV4b17AJtAw',
          handle: '@3blue1brown',
          title: '3Blue1Brown',
          channel_url: 'https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw',
          rss_url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw',
          resolved_from: 'handle',
        });
      }
      return jsonResponse({
        channel_id: 'UCYO_jab_esuFRV4b17AJtAw',
        channel_title: '3Blue1Brown',
        channel_url: 'https://www.youtube.com/channel/UCYO_jab_esuFRV4b17AJtAw',
        rss_url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCYO_jab_esuFRV4b17AJtAw',
        source: 'rss',
        items: [{ video_id: 'dQw4w9WgXcQ', title: 'Latest', views: 4200 }],
      });
    },
  });

  const resolved = await client.resolveChannel('@3blue1brown');
  assert.equal(resolved.channel_id, 'UCYO_jab_esuFRV4b17AJtAw');

  const latest = await client.channelLatest('@3blue1brown');
  assert.equal(latest.source, 'rss');
  assert.equal(latest.items[0].views, 4200);
  assert.deepEqual(paths, ['/api/v1/channel/resolve', '/api/v1/channel/latest']);
});

test('batchTranscripts() supports videos, playlist, and channel payloads and waitForJob() polls to completion', async () => {
  const requests = [];
  let polls = 0;
  const client = new Subtext({
    apiKey: 'stx_batch',
    fetch: async (url, init) => {
      requests.push({ url: String(url), method: init.method, headers: init.headers, body: init.body });
      const parsed = new URL(String(url));
      if (init.method === 'POST' && parsed.pathname === '/api/v1/transcript/batch') {
        return queuedBatchResponse('job_01example');
      }
      polls++;
      const status = polls === 1 ? 'running' : 'completed';
      return jsonResponse({
        job_id: 'job_01example',
        kind: 'videos',
        status,
        total_items: 2,
        completed_items: status === 'completed' ? 2 : 1,
        failed_items: 0,
        credits_charged: status === 'completed' ? 2 : 1,
        has_webhook: true,
        created_at: 1797392900,
        started_at: 1797392901,
        finished_at: status === 'completed' ? 1797392905 : null,
        expires_at: 1797479300,
        error: null,
        results: [
          {
            index: 0,
            video_id: 'dQw4w9WgXcQ',
            url: 'https://youtu.be/dQw4w9WgXcQ',
            status: 'completed',
            title: 'Demo',
            author: 'Chan',
            language: 'en',
            duration: 212,
            charged: 1,
            transcript: 'Hello world',
            error_code: null,
            error: null,
          },
        ],
      });
    },
  });

  const created = await client.batchTranscripts({
    videos: ['dQw4w9WgXcQ', 'arj7oStGLkU'],
    format: 'text',
    timestamps: true,
    lang: 'en',
    webhookUrl: 'HTTPS://hooks.example.com/subtext',
    idempotencyKey: 'batch-1',
  });
  assert.equal(created.job_id, 'job_01example');
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].headers['Content-Type'], 'application/json');
  assert.equal(requests[0].headers['Idempotency-Key'], 'batch-1');
  assert.deepEqual(JSON.parse(requests[0].body), {
    format: 'text',
    videos: ['dQw4w9WgXcQ', 'arj7oStGLkU'],
    lang: 'en',
    timestamps: true,
    webhook_url: 'HTTPS://hooks.example.com/subtext',
  });

  // Playlist and channel source defaults (`limit: 20`, `tab: 'videos'`)
  await client.batchTranscripts({ playlist: 'PL1234567890' });
  assert.deepEqual(JSON.parse(requests[1].body), {
    format: 'json',
    limit: 20,
    playlist: 'PL1234567890',
  });
  await client.batchTranscripts({ channel: '@3blue1brown', tab: 'shorts', limit: 10 });
  assert.deepEqual(JSON.parse(requests[2].body), {
    format: 'json',
    limit: 10,
    channel: '@3blue1brown',
    tab: 'shorts',
  });

  const done = await client.waitForJob('job_01example', { pollIntervalMs: 5, timeoutMs: 2000 });
  assert.equal(done.status, 'completed');
  assert.equal(done.credits_charged, 2);
  assert.equal(done.results[0].transcript, 'Hello world');
  assert.equal(polls, 2);
});

test('waitForJob() enforces strict deadline over hanging fetch, Retry-After sleeps, and mid-sleep abort', async () => {
  // 1. Hanging fetch that settles only on abort
  const hangingClient = new Subtext({
    apiKey: 'stx_key',
    timeoutMs: 60_000,
    maxRetries: 2,
    fetch: async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      }),
  });
  const t0 = Date.now();
  await assert.rejects(
    () => hangingClient.waitForJob('job_hang1', { pollIntervalMs: 10, timeoutMs: 40 }),
    (err) => err instanceof SubtextError && err.code === 'timeout' && err.status === 504 && err.retryable === true,
  );
  assert.ok(Date.now() - t0 < 500, 'waitForJob overran hanging fetch deadline');

  // 2. 429 with Retry-After: 30 must still abort at waitForJob timeoutMs
  const retryAfterClient = new Subtext({
    apiKey: 'stx_key',
    maxRetries: 2,
    fetch: async () =>
      jsonResponse(
        { error: { code: 'rate_limited', message: 'Slow down', retryable: true } },
        429,
        { 'retry-after': '30' },
      ),
  });
  const t1 = Date.now();
  await assert.rejects(
    () => retryAfterClient.waitForJob('job_429', { pollIntervalMs: 10, timeoutMs: 40 }),
    (err) => err instanceof SubtextError && err.code === 'timeout' && err.status === 504,
  );
  assert.ok(Date.now() - t1 < 500, 'waitForJob overran Retry-After sleep deadline');

  // 3. Aborting mid-sleep during polling rejects with caller abort reason
  const sleepingClient = new Subtext({
    apiKey: 'stx_key',
    fetch: async () =>
      jsonResponse({
        job_id: 'job_abort1',
        kind: 'videos',
        status: 'running',
        total_items: 1,
        completed_items: 0,
        failed_items: 0,
        credits_charged: 0,
        has_webhook: false,
        created_at: 1,
        started_at: 2,
        finished_at: null,
        expires_at: 999,
        error: null,
        results: [],
      }),
  });
  const ac = new AbortController();
  setTimeout(() => ac.abort(new Error('mid-sleep-cancel')), 20);
  await assert.rejects(
    () => sleepingClient.waitForJob('job_abort1', { pollIntervalMs: 500, timeoutMs: 5000, signal: ac.signal }),
    /mid-sleep-cancel/,
  );
});

test('POST batch HTTP & network retry matrix enforces idempotency safety', async () => {
  const cases = [
    // Without key: 500/502/504 and generic non-JSON proxy 503 make 1 attempt.
    { status: 500, body: JSON.stringify({ error: { code: 'internal_error', message: 'boom', retryable: true } }), key: undefined, expectedAttempts: 1, ok: false },
    { status: 502, body: 'Bad Gateway', key: undefined, expectedAttempts: 1, ok: false },
    { status: 504, body: JSON.stringify({ error: { code: 'timeout', message: 'timeout', retryable: true } }), key: undefined, expectedAttempts: 1, ok: false },
    { status: 503, body: 'Service Unavailable (proxy)', key: undefined, expectedAttempts: 1, ok: false },
    // Without key: explicit pre-commit 429 rate_limited and 503 busy DO retry.
    { status: 429, body: JSON.stringify({ error: { code: 'rate_limited', message: 'slow', retryable: true } }), key: undefined, expectedAttempts: 2, ok: true },
    { status: 503, body: JSON.stringify({ error: { code: 'busy', message: 'db busy', retryable: true } }), key: undefined, expectedAttempts: 2, ok: true },
    // With key: 500/502/503/504 all retry safely with identical key & body.
    { status: 500, body: JSON.stringify({ error: { code: 'internal_error', message: 'boom', retryable: true } }), key: 'k-500', expectedAttempts: 2, ok: true },
    { status: 502, body: 'Bad Gateway', key: 'k-502', expectedAttempts: 2, ok: true },
    { status: 503, body: 'Service Unavailable (proxy)', key: 'k-503', expectedAttempts: 2, ok: true },
    { status: 504, body: JSON.stringify({ error: { code: 'timeout', message: 'timeout', retryable: true } }), key: 'k-504', expectedAttempts: 2, ok: true },
  ];

  for (const c of cases) {
    let attempts = 0;
    const seenKeys = [];
    const seenBodies = [];
    const client = new Subtext({
      apiKey: 'stx_key',
      maxRetries: 2,
      fetch: async (_url, init) => {
        attempts++;
        assert.equal(init.method, 'POST');
        seenKeys.push(init.headers['Idempotency-Key']);
        seenBodies.push(init.body);
        if (attempts === 1) {
          return new Response(c.body, { status: c.status, headers: { 'retry-after': '0' } });
        }
        return queuedBatchResponse();
      },
    });
    if (c.ok) {
      const res = await client.batchTranscripts({ videos: ['dQw4w9WgXcQ'], idempotencyKey: c.key });
      assert.equal(res.job_id, 'job_retry1');
    } else {
      await assert.rejects(() => client.batchTranscripts({ videos: ['dQw4w9WgXcQ'], idempotencyKey: c.key }), SubtextError);
    }
    assert.equal(attempts, c.expectedAttempts, `status=${c.status} key=${c.key}`);
    if (c.expectedAttempts === 2 && c.key) {
      assert.deepEqual(seenKeys, [c.key, c.key]);
      assert.equal(seenBodies[0], seenBodies[1]);
    }
  }

  // Network drop: no retry without key, retry with key.
  let netAttempts = 0;
  const flakyFetch = async (_url, init) => {
    netAttempts++;
    assert.equal(init.method, 'POST');
    if (netAttempts === 1) throw new TypeError('connection dropped');
    return queuedBatchResponse();
  };
  const netClient = new Subtext({ apiKey: 'stx_key', maxRetries: 2, fetch: flakyFetch });
  await assert.rejects(
    () => netClient.batchTranscripts({ videos: ['dQw4w9WgXcQ'] }),
    (err) => err instanceof SubtextError && err.code === 'network_error',
  );
  assert.equal(netAttempts, 1);

  netAttempts = 0;
  const created = await netClient.batchTranscripts({
    videos: ['dQw4w9WgXcQ'],
    idempotencyKey: 'safe-batch-1',
  });
  assert.equal(created.job_id, 'job_retry1');
  assert.equal(netAttempts, 2);
});

test('client-side validation rejects invalid discovery and batch inputs before fetch', async () => {
  let called = false;
  const client = new Subtext({
    apiKey: 'stx_key',
    fetch: async () => {
      called = true;
      return jsonResponse({});
    },
  });

  await assert.rejects(() => client.playlist('PL1234567890', { cursor: 'cur_v1.abc' }), SubtextError);
  await assert.rejects(() => client.playlist(''), SubtextError);
  await assert.rejects(() => client.playlist('PL1234567890', { limit: 101 }), SubtextError);
  await assert.rejects(() => client.channelVideos('@chan', { cursor: 'cur_v1.abc' }), SubtextError);
  await assert.rejects(() => client.channelVideos('@chan', { tab: /** @type {any} */ ('live') }), SubtextError);
  await assert.rejects(() => client.resolveChannel('   '), SubtextError);
  await assert.rejects(() => client.channelLatest(''), SubtextError);
  await assert.rejects(() => client.search('ai', { cursor: 'cur_v1.abc' }), SubtextError);
  await assert.rejects(() => client.search('a'.repeat(201)), SubtextError);
  await assert.rejects(() => client.search('ai', { type: /** @type {any} */ ('short') }), SubtextError);
  await assert.rejects(() => client.batchTranscripts({}), SubtextError);
  await assert.rejects(() => client.batchTranscripts({ videos: ['dQw4w9WgXcQ'], playlist: 'PL123' }), SubtextError);
  await assert.rejects(() => client.batchTranscripts({ videos: [] }), SubtextError);
  await assert.rejects(() => client.batchTranscripts({ playlist: 'PL1234567890', limit: 51 }), SubtextError);
  await assert.rejects(
    () => client.batchTranscripts({ playlist: 'PL1234567890', webhookUrl: 'http://insecure.example.com/hook' }),
    SubtextError,
  );
  await assert.rejects(
    () => client.batchTranscripts({ playlist: 'PL1234567890', webhookUrl: 'https://' }),
    SubtextError,
  );
  await assert.rejects(
    () => client.batchTranscripts({ playlist: 'PL1234567890', webhookUrl: 'https:///hook' }),
    SubtextError,
  );
  await assert.rejects(
    () => client.batchTranscripts({ playlist: 'PL1234567890', webhookUrl: 'https:hooks.example.com/x' }),
    SubtextError,
  );
  await assert.rejects(
    () => client.batchTranscripts({ playlist: 'PL1234567890', webhookUrl: /** @type {any} */ (null) }),
    SubtextError,
  );
  await assert.rejects(
    () => client.batchTranscripts({ videos: ['dQw4w9WgXcQ'], idempotencyKey: '   ' }),
    SubtextError,
  );
  await assert.rejects(() => client.job('../etc'), SubtextError);
  await assert.rejects(() => client.job('job_01example', { limit: 51 }), SubtextError);
  await assert.rejects(() => client.job('job_01example', { offset: -1 }), SubtextError);
  await assert.rejects(() => client.waitForJob('job_01example', { pollIntervalMs: 0 }), SubtextError);
  await assert.rejects(() => client.waitForJob('job_01example', { pollIntervalMs: -1 }), SubtextError);
  await assert.rejects(() => client.waitForJob('job_01example', { timeoutMs: 0 }), SubtextError);

  assert.equal(called, false);
});

test('Shorts, caption matches and chapters persist through cursor pagination', async () => {
  const seen = [];
  const client = new Subtext({
    apiKey: 'stx_test',
    fetch: async (url) => {
      seen.push(Object.fromEntries(new URL(url).searchParams));
      return jsonResponse({
        type: 'shorts',
        items: [{ kind: 'video', matches: [{ start_seconds: 0 }], chapters: [{ title: 'Intro' }] }],
        has_more: seen.length === 1,
        next_cursor: 'cur_v1.more',
      });
    },
  });
  for await (const page of client.iterateSearch('pizza', {
    type: 'shorts', includeMatches: true, includeChapters: true, subtitles: true,
    region: 'KZ', language: 'ru',
  })) {
    assert.equal(page.items[0].matches[0].start_seconds, 0);
    assert.equal(page.items[0].chapters[0].title, 'Intro');
  }
  assert.deepEqual(seen, [
    { q: 'pizza', type: 'shorts', include_matches: 'true', include_chapters: 'true',
      subtitles: 'true', region: 'KZ', language: 'ru' },
    { cursor: 'cur_v1.more' },
  ]);
  await assert.rejects(client.search('pizza', { type: 'channel', subtitles: true }), SubtextError);
});

test('Search validates regional languages, regions and cursor-only requests', async () => {
  const seen = [];
  const client = new Subtext({
    apiKey: 'stx_test',
    fetch: async (url) => {
      seen.push(new URL(url).searchParams.get('language'));
      return jsonResponse({ items: [] });
    },
  });
  for (const language of ['zh-TW', 'es-419']) {
    await client.search('pizza', { language });
  }
  await assert.rejects(client.search('pizza', { language: 'en-!' }), SubtextError);
  await assert.rejects(client.search('pizza', { region: 'USA' }), SubtextError);
  await assert.rejects(client.search({ cursor: 'cur_v1.more', includeMatches: true }), SubtextError);
  assert.deepEqual(seen, ['zh-TW', 'es-419']);
});

test('Quality filters and compact search stay on the first request', async () => {
  const seen = [];
  const client = new Subtext({ apiKey: 'stx_test', fetch: async (url) => {
    seen.push(Object.fromEntries(new URL(url).searchParams));
    return jsonResponse({ items: [{ kind: 'video', video_id: 'abc12345678', duration: null, view_count: 0 }],
      stats: { unknown: 1 }, has_more: seen.length === 1, next_cursor: 'cur_v1.more' });
  } });
  for await (const page of client.iterateSearch('git', { compact: true, deduplicate: true, excludeLive: true,
    minDuration: 2, maxDuration: 900, minViews: 0, maxViews: 10, chaptersLimit: 3, matchesLimit: 1 })) {
    assert.equal(page.stats.unknown, 1);
    if (seen.length === 2) {
      assert.equal(page.stats.duplicates, 1);
      assert.deepEqual(page.items, []);
      continue;
    }
    assert.equal(page.items[0].duration, 0);
    assert.equal(page.items[0].view_count, 0);
  }
  assert.deepEqual(seen, [{ q: 'git', compact: 'true', deduplicate: 'true', exclude_live: 'true',
    min_duration: '2', max_duration: '900', min_views: '0', max_views: '10', chapters_limit: '3',
    matches_limit: '1' }, { cursor: 'cur_v1.more' }]);
  await assert.rejects(client.search('git', { minViews: 4, maxViews: 3 }), SubtextError);
  await assert.rejects(client.search('git', { chaptersLimit: 0 }), SubtextError);
  assert.equal(seen.length, 2);
});

test('Search only retries ambiguous failures with a stable idempotency key', async () => {
  for (const key of [undefined, 'retry-search']) {
    for (const failure of ['disconnect', 'gateway', 'busy']) {
      const attempts = [];
      const client = new Subtext({ apiKey: 'stx_test', maxRetries: 1, fetch: async (_, init) => {
        attempts.push(init.headers['Idempotency-Key']);
        if (attempts.length > 1) return jsonResponse({ items: [] });
        if (failure === 'disconnect') throw new TypeError('lost response');
        return jsonResponse({ error: { code: failure, message: 'try again' } }, 503);
      } });
      const call = client.search('git', { idempotencyKey: key });
      if (key || failure === 'busy') {
        await call;
        assert.deepEqual(attempts, [key, key]);
      } else {
        await assert.rejects(call, SubtextError);
        assert.deepEqual(attempts, [undefined]);
      }
    }
  }
});

test('queue one transcript, pass options and cancel without a JSON response', async () => {
  const calls = [];
  const client = new Subtext({
    apiKey: 'stx_test',
    fetch: async (url, init) => {
      calls.push([init.method, new URL(url).pathname]);
      if (init.method === 'DELETE') {
        assert.equal(init.body, undefined);
        return new Response(null, { status: 204 });
      }
      assert.equal(init.headers['Idempotency-Key'], 'order-1');
      assert.deepEqual(JSON.parse(init.body), {
        video: 'dQw4w9WgXcQ', format: 'text', lang: 'en', translate: 'es',
        timestamps: true, webhook_url: 'https://example.com/done',
      });
      return queuedBatchResponse();
    },
  });
  const job = await client.queueTranscript(' dQw4w9WgXcQ ', {
    format: 'text', lang: 'en', translate: 'es', timestamps: true,
    webhookUrl: 'https://example.com/done', idempotencyKey: 'order-1',
  });
  await client.cancelTranscriptJob(job.job_id);
  await assert.rejects(client.queueTranscript(' '), SubtextError);
  await assert.rejects(client.cancelTranscriptJob('../bad'), SubtextError);
  assert.deepEqual(calls, [
    ['POST', '/api/v1/transcript/jobs'],
    ['DELETE', '/api/v1/transcript/jobs/job_retry1'],
  ]);
});

test('unkeyed queue request does not retry ambiguous failure', async () => {
  let attempts = 0;
  const client = new Subtext({
    apiKey: 'stx_test',
    fetch: async () => { attempts++; throw new Error('lost response'); },
  });
  await assert.rejects(client.queueTranscript('dQw4w9WgXcQ'), SubtextError);
  assert.equal(attempts, 1);
});
