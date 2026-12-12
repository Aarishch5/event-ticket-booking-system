import 'dotenv/config';

import { app } from './app.js';
import { getConfig } from './config/env.js';
import { pool } from './db/pool.js';
import { migrateUp } from './db/migrate.js';

const { port } = getConfig();

try {
  await migrateUp();
  console.log('Database connected');

  app.listen(port, (error) => {
    if (error) {
      console.error('Failed to start server:', error.message);
      void pool.end();
      process.exitCode = 1;
      return;
    }

    console.log(`Server listening on port ${port}`);
  });
} catch (error) {
  console.error(
    'Failed to start server:',
    error instanceof Error ? error.message : error,
  );

  await pool.end();
  process.exitCode = 1;
}
