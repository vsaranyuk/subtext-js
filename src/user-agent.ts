/** Keep equal to `version` in package.json; test/user-agent.test.mjs checks it. */
const VERSION = '1.1.1';

/**
 * `subtextapi-js/<version>` on server runtimes, `undefined` in browsers.
 *
 * Browsers must not send it: the API's CORS allowlist has no `User-Agent`, so the
 * preflight would fail. Only known server runtimes opt in, so an unknown one stays safe.
 */
export function sdkUserAgent(): string | undefined {
  const g = globalThis as {
    document?: unknown;
    process?: { versions?: { node?: string } };
    Deno?: unknown;
    EdgeRuntime?: unknown;
    navigator?: { userAgent?: string };
  };
  if (g.document !== undefined) return undefined;
  const isServer =
    Boolean(g.process?.versions?.node) || // Node.js, Bun
    g.Deno !== undefined ||
    g.EdgeRuntime !== undefined || // Vercel Edge
    g.navigator?.userAgent === 'Cloudflare-Workers';
  return isServer ? `subtextapi-js/${VERSION}` : undefined;
}
