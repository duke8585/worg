/** Placeholder entry so `vite build` and `wrangler` have a main. Routing, auth and MCP arrive with U2. */
export type Env = {
  ASSETS: Fetcher;
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  LOGINS: unknown;
  MCP_RESOURCE: string;
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname.startsWith("/api/")) return new Response("not implemented", { status: 501 });
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
