import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import { Subtext } from '../dist/esm/index.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const EXPECTED = `subtextapi-js/${version}`;

async function sentHeaders() {
  let headers;
  const client = new Subtext({
    apiKey: 'stx_test_key',
    fetch: async (_url, init) => {
      headers = init.headers;
      return new Response('{}');
    },
  });
  await client.account();
  return headers;
}

/** Run `fn` with globals replaced, then put the original property descriptors back. */
async function withGlobals(values, fn) {
  const saved = Object.keys(values).map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  try {
    for (const [key, value] of Object.entries(values)) {
      Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    }
    return await fn();
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
}

test('the package version reaches the server as User-Agent through native fetch', async () => {
  let received;
  const server = createServer((req, res) => {
    received = req.headers['user-agent'];
    res.setHeader('content-type', 'application/json');
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const client = new Subtext({
      apiKey: 'stx_test_key',
      baseUrl: `http://127.0.0.1:${server.address().port}`,
    });
    await client.account();
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
  assert.equal(received, EXPECTED);
});

for (const [name, globals] of [
  ['Deno', { process: undefined, Deno: { version: { deno: '2.0.0' } } }],
  // WebSocketPair is there with every compatibility date and flag; navigator is not.
  ['Cloudflare Workers', { process: undefined, navigator: undefined, WebSocketPair: class {} }],
  ['Vercel Edge', { process: { env: {} }, EdgeRuntime: 'edge-runtime' }],
]) {
  test(`${name} sends the SDK User-Agent`, async () => {
    const headers = await withGlobals(globals, sentHeaders);
    assert.equal(headers['User-Agent'], EXPECTED);
  });
}

// The API's CORS allowlist has no User-Agent, so sending it would fail the preflight.
for (const [name, globals] of [
  ['a browser page', { process: undefined, document: {}, navigator: { userAgent: 'Mozilla/5.0' } }],
  ['a bundled page with a process shim', { process: { env: {}, versions: {} }, document: {} }],
  ['a browser web worker', { process: undefined, navigator: { userAgent: 'Mozilla/5.0' } }],
  ['an Electron page with Node access', { document: {} }],
  ['a browser worker with a full process shim or Electron Node access', { importScripts() {} }],
]) {
  test(`${name} does not send User-Agent`, async () => {
    const headers = await withGlobals(globals, sentHeaders);
    assert.equal('User-Agent' in headers, false);
  });
}
