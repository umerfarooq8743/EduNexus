#!/usr/bin/env node
/**
 * Local development PostgreSQL using real PostgreSQL binaries (embedded-postgres).
 *
 * Used when Docker is not available. Production and CI use the PostgreSQL service
 * defined in docker-compose.yml / the CI workflow instead.
 *
 *   pnpm db:start            # starts on port 5433 and keeps running (Ctrl+C to stop)
 *
 * Data lives in .data/postgres (git-ignored). Creates `school_erp` and `school_erp_test`.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const port = Number(process.env.LOCAL_PG_PORT ?? 5433);
const databaseDir = resolve(import.meta.dirname, '..', '.data', 'postgres');
const databases = ['school_erp', 'school_erp_test'];

const pg = new EmbeddedPostgres({
  databaseDir,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
  onError: (message) => {
    const text = String(message);
    if (/error|fatal/i.test(text)) console.error(text.trim());
  },
});

const firstRun = !existsSync(resolve(databaseDir, 'PG_VERSION'));
if (firstRun) {
  console.info(`Initialising PostgreSQL cluster in ${databaseDir} ...`);
  await pg.initialise();
}

await pg.start();

const client = pg.getPgClient();
await client.connect();
for (const name of databases) {
  const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
  if (!rowCount) {
    await pg.createDatabase(name);
    console.info(`Created database ${name}`);
  }
}
await client.end();

console.info(`PostgreSQL is running on postgresql://postgres:postgres@localhost:${port}`);
console.info('Press Ctrl+C to stop.');

const shutdown = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
// Keep the process alive.
setInterval(() => {}, 1 << 30);
