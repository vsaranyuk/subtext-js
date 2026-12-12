const assert = require('node:assert/strict');
const test = require('node:test');
const { Subtext, SubtextError } = require('../dist/cjs/index.cjs');

test('CommonJS require exports Subtext and SubtextError', () => {
  assert.equal(typeof Subtext, 'function');
  assert.equal(typeof SubtextError, 'function');
  const client = new Subtext({ apiKey: 'stx_cjs', fetch: async () => new Response('{}') });
  assert.ok(client instanceof Subtext);
});
