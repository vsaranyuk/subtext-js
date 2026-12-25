import assert from 'node:assert/strict';
import test from 'node:test';
import { Subtext, SubtextError } from '../dist/esm/index.js';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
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

test('iteratePlaylist(), iterateChannelVideos(), and iterateSearch() send cursor-only follow-up pages', async () => {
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

test('batchTranscripts(), job(), and waitForJob() send POST JSON and poll to completion', async () => {
  const requests = [];
  let polls = 0;
  const client = new Subtext({
    apiKey: 'stx_batch',
    fetch: async (url, init) => {
      requests.push({ url: String(url), method: init.method, headers: init.headers, body: init.body });
      const parsed = new URL(String(url));
      if (init.method === 'POST' && parsed.pathname === '/api/v1/transcript/batch') {
        return jsonResponse(
          {
            job_id: 'job_01example',
            status: 'queued',
            kind: 'videos',
            total_items: 2,
            poll_url: '/api/v1/jobs/job_01example',
            created_at: 1797392900,
            expires_at: 1797479300,
          },
          202,
        );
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
    webhookUrl: 'https://hooks.example.com/subtext',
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
    webhook_url: 'https://hooks.example.com/subtext',
  });

  const done = await client.waitForJob('job_01example', { pollIntervalMs: 5, timeoutMs: 2000 });
  assert.equal(done.status, 'completed');
  assert.equal(done.credits_charged, 2);
  assert.equal(done.results[0].transcript, 'Hello world');
  assert.equal(polls, 2);
});

test('waitForJob() throws timeout error and respects AbortSignal', async () => {
  const client = new Subtext({
    apiKey: 'stx_key',
    fetch: async () =>
      jsonResponse({
        job_id: 'job_slow1',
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

  await assert.rejects(
    () => client.waitForJob('job_slow1', { pollIntervalMs: 5, timeoutMs: 25 }),
    (err) => err instanceof SubtextError && err.code === 'timeout' && err.status === 504 && err.retryable === true,
  );

  const ac = new AbortController();
  ac.abort(new Error('cancelled-by-user'));
  await assert.rejects(
    () => client.waitForJob('job_slow1', { pollIntervalMs: 5, timeoutMs: 1000, signal: ac.signal }),
    /cancelled-by-user/,
  );
});

test('POST batch retry safety avoids duplicate batch creation without idempotencyKey', async () => {
  let attempts = 0;
  const flakyFetch = async (_url, init) => {
    attempts++;
    assert.equal(init.method, 'POST');
    if (attempts === 1) {
      throw new TypeError('connection dropped');
    }
    return jsonResponse(
      {
        job_id: 'job_retry1',
        status: 'queued',
        kind: 'videos',
        total_items: 1,
        poll_url: '/api/v1/jobs/job_retry1',
        created_at: 1,
        expires_at: 2,
      },
      202,
    );
  };

  const client = new Subtext({ apiKey: 'stx_key', maxRetries: 2, fetch: flakyFetch });
  await assert.rejects(
    () => client.batchTranscripts({ videos: ['dQw4w9WgXcQ'] }),
    (err) => err instanceof SubtextError && err.code === 'network_error',
  );
  assert.equal(attempts, 1);

  attempts = 0;
  const created = await client.batchTranscripts({
    videos: ['dQw4w9WgXcQ'],
    idempotencyKey: 'safe-batch-1',
  });
  assert.equal(created.job_id, 'job_retry1');
  assert.equal(attempts, 2);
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
  await assert.rejects(() => client.job('../etc'), SubtextError);
  await assert.rejects(() => client.job('job_01example', { limit: 51 }), SubtextError);
  await assert.rejects(() => client.job('job_01example', { offset: -1 }), SubtextError);
  await assert.rejects(() => client.waitForJob('job_01example', { pollIntervalMs: -1 }), SubtextError);
  await assert.rejects(() => client.waitForJob('job_01example', { timeoutMs: 0 }), SubtextError);

  assert.equal(called, false);
});
