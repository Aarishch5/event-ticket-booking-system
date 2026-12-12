import { pool } from '../../db/pool.js';

interface User {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  created_at: Date;
}

export async function createUser(name: string, email: string, passwordHash: string) {
  const result = await pool.query<User>(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'user')
     ON CONFLICT (lower(email)) DO NOTHING
     RETURNING id, name, email, role, created_at`,
    [name, email, passwordHash],
  );

  return result.rows[0] ?? null;
}

export async function findUserByEmail(email: string) {
  const result = await pool.query<User & { password_hash: string }>(
    `SELECT id, name, email, password_hash, role, created_at
     FROM users
     WHERE lower(email) = $1`,
    [email],
  );

  return result.rows[0] ?? null;
}
