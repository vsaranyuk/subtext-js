/** Keep equal to `version` in package.json; test/user-agent.test.mjs checks it. */
const VERSION = '1.2.0';

/**
 * `subtextapi-js/<version>` on server runtimes, `undefined` in browsers.
 *
 * Browsers must not send it: the API's CORS allowlist has no `User-Agent`, so the
 * preflight would fail. Only known server runtimes opt in, so an unknown one stays safe.
 */
export function sdkUserAgent(): string | undefined {
  const g = globalThis as {
    document?: unknown;
    importScripts?: unknown;
    process?: { versions?: { node?: string } };
    Deno?: unknown;
    EdgeRuntime?: unknown;
    WebSocketPair?: unknown;
  };
  if (g.document !== undefined) return undefined;
  // `importScripts` marks a browser worker, where `process` is a bundler shim or Electron's.
  const isNode = Boolean(g.process?.versions?.node) && g.importScripts === undefined;
  const isServer =
    isNode || // Node.js, Bun
    g.Deno !== undefined ||
    g.EdgeRuntime !== undefined || // Vercel Edge
    g.WebSocketPair !== undefined; // Cloudflare Workers
  return isServer ? `subtextapi-js/${VERSION}` : undefined;
}
