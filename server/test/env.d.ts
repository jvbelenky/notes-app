declare module 'cloudflare:test' {
  interface ProvidedEnv {
    DB: D1Database;
    IMAGES: R2Bucket;
    OAUTH_KV: KVNamespace;
    MCP_RESOURCE: string;
    MIGRATIONS: D1Migration[];
  }
}
