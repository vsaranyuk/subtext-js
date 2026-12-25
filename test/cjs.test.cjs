const assert = require('node:assert/strict');
const test = require('node:test');
const { Subtext, SubtextError } = require('../dist/cjs/index.cjs');

test('CommonJS require exports Subtext and SubtextError with v1.1.0 methods', () => {
  assert.equal(typeof Subtext, 'function');
  assert.equal(typeof SubtextError, 'function');
  const client = new Subtext({ apiKey: 'stx_cjs', fetch: async () => new Response('{}') });
  assert.ok(client instanceof Subtext);
  for (const method of [
    'video',
    'playlist',
    'iteratePlaylist',
    'channelVideos',
    'iterateChannelVideos',
    'resolveChannel',
    'channelLatest',
    'search',
    'iterateSearch',
    'batchTranscripts',
    'job',
    'waitForJob',
  ]) {
    assert.equal(typeof client[method], 'function', `missing CJS method ${method}`);
  }
});
