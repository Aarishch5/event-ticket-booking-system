import { Pool } from 'pg';

export const pool = new Pool({ connectionTimeoutMillis: 5000 });

pool.on('error', (error) => {
  console.error('Database connection error:', error.message);
});
