import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeEach } from 'vitest';

// Fresh state per test: drop and re-create the schema.
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DROP TABLE IF EXISTS meta'),
    env.DB.prepare('DROP TABLE IF EXISTS items'),
    env.DB.prepare('DROP TABLE IF EXISTS versions'),
    env.DB.prepare('DROP TABLE IF EXISTS claude_notes'),
    env.DB.prepare('DROP TABLE IF EXISTS claude_inbox'),
    env.DB.prepare('DROP TABLE IF EXISTS d1_migrations')
  ]);
  await applyD1Migrations(env.DB, env.MIGRATIONS);
});
