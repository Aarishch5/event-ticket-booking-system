import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';

import { pool } from './pool.js';

export async function migrateUp() {
  const client = await pool.connect();

  try {
    await runner({
      dbClient: client,
      dir: fileURLToPath(new URL('../../migrations/', import.meta.url)),
      migrationsTable: 'pgmigrations',
      direction: 'up',
      singleTransaction: true,
    });
  } finally {
    client.release();
  }
}
