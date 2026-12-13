import 'dotenv/config';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import bcrypt from 'bcrypt';
import express, { type Express } from 'express';
import jwt from 'jsonwebtoken';
import { Client } from 'pg';
import { z } from 'zod';

import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { validate } from '../src/middleware/validate.js';
import { authenticate, requireAdmin } from '../src/middleware/auth.js';
import { generateToken } from '../src/utils/jwt.js';

async function startServer(app: Express, context: TestContext) {
  const server = app.listen(0, '127.0.0.1');
  context.after(() => server.close());

  await once(server, 'listening');

  const address = server.address();
  assert(address && typeof address !== 'string');

  return `http://127.0.0.1:${address.port}`;
}

test('GET /api/health returns ok', async (context) => {
  const url = await startServer(app, context);
  const response = await fetch(`${url}/api/health`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('unknown routes return a JSON 404', async (context) => {
  const url = await startServer(app, context);
  const response = await fetch(`${url}/missing`);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { message: 'Route not found' });
});

test('invalid JSON returns a clear error', async (context) => {
  const url = await startServer(app, context);
  const response = await fetch(`${url}/api/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{invalid',
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { message: 'Invalid JSON body' });
});

test('oversized requests return a JSON error', async (context) => {
  const url = await startServer(app, context);
  const response = await fetch(`${url}/api/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'a'.repeat(101 * 1024) }),
  });

  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { message: 'Request body is too large' });
});

test('validation rejects invalid fields and passes parsed data to the route', async (context) => {
  const testApp = express();
  const schema = z.object({ name: z.string().trim().min(1, 'Name is required') });

  testApp.use(express.json());
  testApp.post('/test', validate(schema), (req, res) => res.json(req.body));
  testApp.use(errorHandler);

  const url = await startServer(testApp, context);

  const invalid = await fetch(`${url}/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: ' ' }),
  });

  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), {
    message: 'Validation failed',
    errors: [{ field: 'name', message: 'Name is required' }],
  });

  const valid = await fetch(`${url}/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: ' Aarish ' }),
  });

  assert.equal(valid.status, 200);
  assert.deepEqual(await valid.json(), { name: 'Aarish' });
});

test('unexpected errors do not expose internal details', async (context) => {
  context.mock.method(console, 'error', () => {});

  const testApp = express();
  testApp.get('/test', async () => {
    throw new Error('Private database details');
  });
  testApp.use(errorHandler);

  const url = await startServer(testApp, context);
  const response = await fetch(`${url}/test`);

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { message: 'Internal server error' });
});

test('authentication and admin access', async (context) => {
  const testApp = express();
  testApp.get('/profile', authenticate, (req, res) => res.json(req.user));
  testApp.get('/admin', authenticate, requireAdmin, (req, res) => res.json({ status: 'ok' }));
  testApp.get('/admin-only', requireAdmin, (req, res) => res.json({ status: 'ok' }));
  testApp.use(errorHandler);

  const url = await startServer(testApp, context);
  const secret = process.env.JWT_SECRET!;
  const userId = randomUUID();
  const token = generateToken(userId, 'user', secret);

  await context.test('attaches the verified user and accepts a case-insensitive Bearer scheme', async () => {
    const response = await fetch(`${url}/profile`, {
      headers: { Authorization: `bearer ${token}` },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user_id: userId, role: 'user' });
  });

  await context.test('rejects missing or malformed authorization headers', async () => {
    for (const authorization of ['', 'Bearer', `Basic ${token}`, `Bearer ${token} extra`]) {
      const response = await fetch(`${url}/profile`, {
        headers: authorization ? { Authorization: authorization } : {},
      });

      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { message: 'Authentication required' });
    }
  });

  await context.test('rejects invalid signatures, expiry, algorithms and claims', async () => {
    const payload = { user_id: userId, role: 'user' };
    const tokens = [
      'invalid-token',
      generateToken(userId, 'admin', 'wrong-secret'),
      jwt.sign(payload, secret, { expiresIn: -1 }),
      jwt.sign(payload, secret, { expiresIn: '1h', algorithm: 'HS384' }),
      jwt.sign(payload, '', { expiresIn: '1h', algorithm: 'none' }),
      jwt.sign(payload, secret),
      jwt.sign({ role: 'user' }, secret, { expiresIn: '1h' }),
      jwt.sign({ ...payload, user_id: 123 }, secret, { expiresIn: '1h' }),
      jwt.sign({ ...payload, user_id: ' ' }, secret, { expiresIn: '1h' }),
      jwt.sign({ user_id: userId }, secret, { expiresIn: '1h' }),
      jwt.sign({ ...payload, role: 'owner' }, secret, { expiresIn: '1h' }),
      jwt.sign(payload, secret, { expiresIn: '1h', notBefore: '1h' }),
    ];

    for (const invalidToken of tokens) {
      const response = await fetch(`${url}/profile`, {
        headers: { Authorization: `Bearer ${invalidToken}` },
      });

      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { message: 'Invalid or expired token' });
    }
  });

  await context.test('rejects regular users on admin routes', async () => {
    const response = await fetch(`${url}/admin`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { message: 'Admin access required' });
  });

  await context.test('allows admins on admin routes', async () => {
    const adminToken = generateToken(userId, 'admin', secret);
    const response = await fetch(`${url}/admin`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });

  await context.test('requires authentication before checking the admin role', async () => {
    const response = await fetch(`${url}/admin-only`);

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: 'Authentication required' });
  });
});

test('database and authentication', async (context) => {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const client = new Client();
  await client.connect();

  const previousOptions = process.env.PGOPTIONS;
  context.after(async () => {
    await pool.end();
    try {
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await client.end();
      if (previousOptions === undefined) {
        delete process.env.PGOPTIONS;
      } else {
        process.env.PGOPTIONS = previousOptions;
      }
    }
  });

  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  const migrations = new URL('../migrations/', import.meta.url);
  const files = (await readdir(migrations)).filter((file) => file.endsWith('.up.sql')).sort();

  for (const file of files) {
    await client.query(await readFile(new URL(file, migrations), 'utf8'));
  }
  process.env.PGOPTIONS = `-c search_path=${schema}`;

  const url = await startServer(app, context);
  const password = 'TestPassword1!';

  function register(body: object) {
    return fetch(`${url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  function login(body: object) {
    return fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  await context.test('saves a normal user and returns a signed token', async () => {
    const response = await register({
      name: ' Aarish ',
      email: ' Aarish@Example.com ',
      password,
      role: 'admin',
    });

    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.user.name, 'Aarish');
    assert.equal(body.user.email, 'aarish@example.com');
    assert.equal(body.user.role, 'user');
    assert.equal(body.user.password_hash, undefined);
    assert.equal(body.user.password, undefined);

    const result = await client.query('SELECT * FROM users WHERE id = $1', [body.user.id]);
    assert.equal(result.rows[0].role, 'user');
    assert.notEqual(result.rows[0].password_hash, password);
    assert.equal(await bcrypt.compare(password, result.rows[0].password_hash), true);
    assert.equal(bcrypt.getRounds(result.rows[0].password_hash), 10);

    const claims = jwt.verify(body.token, process.env.JWT_SECRET!, { algorithms: ['HS256'] });
    assert(typeof claims === 'object');
    assert.equal(claims.user_id, body.user.id);
    assert.equal(claims.role, 'user');
    assert.equal(claims.exp! - claims.iat!, 24 * 60 * 60);
  });

  await context.test('rejects the same email with different casing', async () => {
    const response = await register({ name: 'Aarish', email: 'AARISH@EXAMPLE.COM', password });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { message: 'Email is already registered' });
  });

  await context.test('rejects invalid input before saving a user', async () => {
    const before = await client.query('SELECT count(*) FROM users');
    for (const changes of [
      { name: ' ' },
      { email: 'invalid' },
      { password: 'short' },
      { password: 'NoNumbersHere!' },
      { password: 'Aa1!' + 'é'.repeat(35) },
    ]) {
      const response = await register({
        name: 'Aarish',
        email: 'invalid@example.com',
        password,
        ...changes,
      });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).message, 'Validation failed');
    }
    const missing = await register({});
    assert.equal(missing.status, 400);
    await missing.json();
    assert.deepEqual((await client.query('SELECT count(*) FROM users')).rows, before.rows);
  });

  await context.test('allows only one concurrent registration for an email', async () => {
    const responses = await Promise.all([
      register({ name: 'First user', email: 'concurrent@example.com', password }),
      register({ name: 'Second user', email: 'CONCURRENT@example.com', password }),
    ]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    await Promise.all(responses.map((response) => response.json()));
    const result = await client.query(
      'SELECT count(*) FROM users WHERE email = $1',
      ['concurrent@example.com'],
    );
    assert.equal(result.rows[0].count, '1');
  });

  await context.test('logs in with a normalized email and returns a signed token', async () => {
    const response = await login({ email: ' AARISH@EXAMPLE.COM ', password, role: 'admin' });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.user.name, 'Aarish');
    assert.equal(body.user.email, 'aarish@example.com');
    assert.equal(body.user.role, 'user');
    assert.equal(body.user.password_hash, undefined);
    assert.equal(body.user.password, undefined);

    const claims = jwt.verify(body.token, process.env.JWT_SECRET!, { algorithms: ['HS256'] });
    assert(typeof claims === 'object');
    assert.equal(claims.user_id, body.user.id);
    assert.equal(claims.role, 'user');
    assert.equal(claims.exp! - claims.iat!, 24 * 60 * 60);
  });

  await context.test('returns the same error for an unknown email or wrong password', async () => {
    for (const credentials of [
      { email: 'missing@example.com', password },
      { email: 'aarish@example.com', password: 'wrong' },
      { email: 'aarish@example.com', password: ` ${password} ` },
    ]) {
      const response = await login(credentials);

      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { message: 'Invalid email or password' });
    }
  });

  await context.test('rejects missing or invalid login fields', async () => {
    for (const body of [
      {},
      { email: 'invalid', password },
      { email: 'aarish@example.com', password: '' },
      { email: 'aarish@example.com', password: 12345 },
      { email: 'aarish@example.com', password: 'Aa1!' + 'é'.repeat(35) },
    ]) {
      const response = await login(body);

      assert.equal(response.status, 400);
      assert.equal((await response.json()).message, 'Validation failed');
    }
  });

  await context.test('uses the stored role when an admin logs in', async () => {
    await client.query('UPDATE users SET role = $1 WHERE email = $2', ['admin', 'aarish@example.com']);
    const response = await login({ email: 'aarish@example.com', password, role: 'user' });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.user.role, 'admin');

    const claims = jwt.verify(body.token, process.env.JWT_SECRET!, { algorithms: ['HS256'] });
    assert(typeof claims === 'object');
    assert.equal(claims.role, 'admin');
  });

  const admin = await client.query('SELECT id FROM users WHERE email = $1', ['aarish@example.com']);

  function createEvent(code: string, price = '250.50', total = 100, available = total) {
    return client.query(
      `INSERT INTO events (
         event_code, name, venue, category, starts_at,
         ticket_price, total_seats, seats_available, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [code, 'Tech Conference', 'Delhi', 'conference', '2030-01-01T10:00:00Z',
        price, total, available, admin.rows[0].id],
    );
  }

  await context.test('stores event details and preserves rows when the migration is rerun', async () => {
    const result = await createEvent('CONF-2030');
    const event = result.rows[0];

    assert.match(event.id, /^[0-9a-f-]{36}$/);
    assert.equal(event.ticket_price, '250.50');
    assert.equal(event.total_seats, 100);
    assert.equal(event.seats_available, 100);
    assert.equal(event.starts_at.toISOString(), '2030-01-01T10:00:00.000Z');
    assert(event.created_at instanceof Date);
    assert(event.updated_at instanceof Date);
    assert.equal(event.deleted_at, null);

    await client.query(await readFile(new URL('002_created_events_table.up.sql', migrations), 'utf8'));
    const saved = await client.query('SELECT * FROM events WHERE id = $1', [event.id]);
    assert.deepEqual(saved.rows[0], event);
  });

  await context.test('rejects duplicate event codes on creation and update', async () => {
    await assert.rejects(createEvent('conf-2030'), { code: '23505' });

    const result = await createEvent('SECOND-EVENT');
    await assert.rejects(
      client.query('UPDATE events SET event_code = $1 WHERE id = $2', ['Conf-2030', result.rows[0].id]),
      { code: '23505' },
    );
  });

  await context.test('rejects invalid prices, seat counts and missing creators', async () => {
    for (const [price, total, available] of [
      ['-1.00', 100, 100],
      ['10.00', -1, 0],
      ['10.00', 100, -1],
      ['10.00', 100, 101],
    ] as const) {
      await assert.rejects(createEvent('INVALID', price, total, available), { code: '23514' });
    }

    await assert.rejects(createEvent('FRACTIONAL', '10.00', 1.5, 1), { code: '22P02' });
    await assert.rejects(
      client.query('UPDATE events SET created_by = $1 WHERE event_code = $2', [randomUUID(), 'CONF-2030']),
      { code: '23503' },
    );

    const result = await createEvent('FREE-EVENT', '0.00', 0, 0);
    assert.equal(result.rows[0].ticket_price, '0.00');
    assert.equal(result.rows[0].seats_available, 0);
  });

  const adminLogin = await login({ email: 'aarish@example.com', password });
  const adminToken = (await adminLogin.json()).token;
  const userLogin = await login({ email: 'concurrent@example.com', password });
  const userToken = (await userLogin.json()).token;

  const eventInput = {
    event_code: ' API-CONF ',
    name: ' Tech Conference ',
    venue: ' Delhi ',
    category: ' conference ',
    starts_at: new Date(Date.now() + 86400000).toISOString(),
    ticket_price: 250.50,
    total_seats: 100,
  };

  function postEvent(body: object, token = adminToken) {
    return fetch(`${url}/api/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  await context.test('only admins can create events', async () => {
    const before = await client.query('SELECT count(*) FROM events');

    for (const [token, status] of [['', 401], ['invalid-token', 401], [userToken, 403]] as const) {
      const response = await postEvent(eventInput, token);
      assert.equal(response.status, status);
      await response.json();
    }

    assert.deepEqual((await client.query('SELECT count(*) FROM events')).rows, before.rows);
  });

  await context.test('creates an event with the authenticated creator and full seat availability', async () => {
    const response = await postEvent({
      ...eventInput,
      created_by: randomUUID(),
      seats_available: 999,
      deleted_at: new Date().toISOString(),
    });

    assert.equal(response.status, 201);
    const event = await response.json();
    assert.equal(event.event_code, 'API-CONF');
    assert.equal(event.name, 'Tech Conference');
    assert.equal(event.venue, 'Delhi');
    assert.equal(event.category, 'conference');
    assert.equal(event.starts_at, eventInput.starts_at);
    assert.equal(event.ticket_price, '250.50');
    assert.equal(event.total_seats, 100);
    assert.equal(event.seats_available, 100);
    assert.equal(event.created_by, admin.rows[0].id);
    assert.equal(event.deleted_at, null);

    const saved = await client.query('SELECT * FROM events WHERE id = $1', [event.id]);
    assert.deepEqual(JSON.parse(JSON.stringify(saved.rows[0])), event);
  });

  await context.test('returns a conflict for an existing event code', async () => {
    const response = await postEvent({ ...eventInput, event_code: ' api-conf ' });

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { message: 'Event code is already in use' });
  });

  await context.test('rejects invalid event fields without creating rows', async () => {
    const before = await client.query('SELECT count(*) FROM events');

    for (const changes of [
      { event_code: ' ' },
      { event_code: 'A'.repeat(51) },
      { name: ' ' },
      { name: 'A'.repeat(201) },
      { venue: ' ' },
      { category: ' ' },
      { starts_at: 'not-a-date' },
      { starts_at: '2030-02-30T10:00:00Z' },
      { starts_at: '2030-01-01T10:00:00' },
      { starts_at: new Date(Date.now() - 1000).toISOString() },
      { ticket_price: -1 },
      { ticket_price: 10.123 },
      { ticket_price: 10000000000 },
      { ticket_price: '250.50' },
      { total_seats: -1 },
      { total_seats: 1.5 },
      { total_seats: 2147483648 },
      { total_seats: '100' },
    ]) {
      const response = await postEvent({ ...eventInput, ...changes });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).message, 'Validation failed');
    }

    const missing = await postEvent({});
    assert.equal(missing.status, 400);
    await missing.json();
    assert.deepEqual((await client.query('SELECT count(*) FROM events')).rows, before.rows);
  });

  await context.test('allows free events and zero initial seats', async () => {
    const response = await postEvent({
      ...eventInput, event_code: 'api-free', ticket_price: 0, total_seats: 0,
    });

    assert.equal(response.status, 201);
    const event = await response.json();
    assert.equal(event.ticket_price, '0.00');
    assert.equal(event.seats_available, 0);
  });

  await context.test('creates only one event when the same code is submitted concurrently', async () => {
    const responses = await Promise.all([
      postEvent({ ...eventInput, event_code: 'API-RACE' }),
      postEvent({ ...eventInput, event_code: 'api-race' }),
    ]);

    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    await Promise.all(responses.map((response) => response.json()));
    const result = await client.query('SELECT count(*) FROM events WHERE lower(event_code) = $1', ['api-race']);
    assert.equal(result.rows[0].count, '1');
  });

  function getEvents(query = '', token = userToken) {
    return fetch(`${url}/api/events${query}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  }

  await context.test('requires a valid token to list events', async () => {
    for (const token of ['', 'invalid-token']) {
      const response = await getEvents('', token);
      assert.equal(response.status, 401);
      await response.json();
    }
  });

  await context.test('lists upcoming events for users and admins, including sold-out events', async () => {
    await createEvent('LIST-PAST');
    await createEvent('LIST-STARTED');
    await createEvent('LIST-DELETED');
    await client.query("UPDATE events SET starts_at = now() - interval '1 day' WHERE event_code = 'LIST-PAST'");
    await client.query("UPDATE events SET starts_at = now() WHERE event_code = 'LIST-STARTED'");
    await client.query("UPDATE events SET deleted_at = now() WHERE event_code = 'LIST-DELETED'");

    for (const token of [userToken, adminToken]) {
      const response = await getEvents('', token);
      assert.equal(response.status, 200);

      const body = await response.json();
      assert.equal(body.page, 1);
      assert.equal(body.limit, 10);
      assert.equal(body.events.length, 6);
      assert(body.events.every((event: { starts_at: string; deleted_at: string | null }) =>
        Date.parse(event.starts_at) > Date.now() && event.deleted_at === null));
      assert(body.events.some((event: { seats_available: number }) => event.seats_available === 0));
      assert(!body.events.some((event: { event_code: string }) => event.event_code.startsWith('LIST-')));
    }
  });

  await context.test('paginates in date order with stable ordering for matching dates', async () => {
    const expected = await client.query(
      `SELECT id FROM events
       WHERE starts_at > now() AND deleted_at IS NULL
       ORDER BY starts_at, id`,
    );
    const ids: string[] = [];

    for (let page = 1; page <= 3; page++) {
      const response = await getEvents(`?page=${page}&limit=2`);
      assert.equal(response.status, 200);

      const body = await response.json();
      assert.equal(body.page, page);
      assert.equal(body.limit, 2);
      assert.equal(body.events.length, 2);
      ids.push(...body.events.map((event: { id: string }) => event.id));
    }

    assert.deepEqual(ids, expected.rows.map((event) => event.id));
    const response = await getEvents('?page=4&limit=2');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { events: [], page: 4, limit: 2 });
  });

  await context.test('rejects invalid event pagination', async () => {
    for (const query of [
      '?page=0', '?page=-1', '?page=1.5', '?page=abc', '?page=',
      '?page=2147483648', '?page=1&page=2',
      '?limit=0', '?limit=-1', '?limit=1.5', '?limit=abc', '?limit=101',
    ]) {
      const response = await getEvents(query);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).message, 'Validation failed');
    }
  });

  await context.test('returns an empty list when no upcoming events remain', async () => {
    await client.query("UPDATE events SET starts_at = now() - interval '1 day'");
    const response = await getEvents();

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { events: [], page: 1, limit: 10 });
  });

  const year = new Date().getUTCFullYear() + 1;
  const from = `${year}-01-10`;
  const to = `${year}-01-11`;
  const searchFixtures = [
    ['SEARCH-A', 'Tech Summit', 'Delhi', 'conference', `${from}T00:00:00Z`, 100],
    ['SEARCH-B', 'Tech Workshop', 'Delhi', 'workshop', `${to}T23:59:59.999Z`, 250.50],
    ['SEARCH-C', 'Music Night', 'Mumbai', 'concert', `${year}-01-12T00:00:00Z`, 500],
    ['SEARCH-D', 'Tech 100%_Lab', 'New Delhi', 'conference', `${year}-01-09T23:59:59.999Z`, 0],
    ['SEARCH-E', 'Tech Summit Two', 'Delhi', 'conference', `${from}T00:00:00Z`, 100],
    ['SEARCH-DELETED', 'Tech Summit', 'Delhi', 'conference', `${from}T00:00:00Z`, 100],
    ['SEARCH-PAST', 'Tech Summit', 'Delhi', 'conference', `${from}T00:00:00Z`, 100],
  ] as const;

  for (const [code, name, venue, category, startsAt, price] of searchFixtures) {
    await client.query(
      `INSERT INTO events (event_code, name, venue, category, starts_at,
         ticket_price, total_seats, seats_available, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, 10, 0, $7)`,
      [code, name, venue, category, startsAt, price, admin.rows[0].id],
    );
  }
  await client.query("UPDATE events SET deleted_at = now() WHERE event_code = 'SEARCH-DELETED'");
  await client.query("UPDATE events SET starts_at = now() WHERE event_code = 'SEARCH-PAST'");

  function searchEvents(filters: Record<string, string> = {}, token = userToken) {
    return getEvents(`/search?${new URLSearchParams(filters)}`, token);
  }

  await context.test('requires authentication for event search and allows users and admins', async () => {
    for (const token of ['', 'invalid-token']) {
      const response = await searchEvents({}, token);
      assert.equal(response.status, 401);
      await response.json();
    }

    for (const token of [userToken, adminToken]) {
      const response = await searchEvents({}, token);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.events.length, 5);
      assert.equal(body.page, 1);
      assert.equal(body.limit, 10);
      assert(body.events.every((event: { seats_available: number }) => event.seats_available === 0));
    }
  });

  await context.test('filters by name, venue and category without case sensitivity', async () => {
    const cases: [Record<string, string>, string[]][] = [
      [{ name: ' sUmMiT ' }, ['SEARCH-A', 'SEARCH-E']],
      [{ venue: 'delHI' }, ['SEARCH-A', 'SEARCH-B', 'SEARCH-D', 'SEARCH-E']],
      [{ category: 'CONFERENCE' }, ['SEARCH-A', 'SEARCH-D', 'SEARCH-E']],
      [{ name: '100%_' }, ['SEARCH-D']],
      [{ name: "' OR 1=1 --" }, []],
      [{ venue: 'unknown' }, []],
    ];

    for (const [filters, expected] of cases) {
      const response = await searchEvents(filters);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body.events.map((event: { event_code: string }) => event.event_code).sort(), expected);
    }
  });

  await context.test('includes both dates in UTC and supports one-sided date ranges', async () => {
    const cases: [Record<string, string>, string[]][] = [
      [{ date_from: from, date_to: to }, ['SEARCH-A', 'SEARCH-B', 'SEARCH-E']],
      [{ date_from: from, date_to: from }, ['SEARCH-A', 'SEARCH-E']],
      [{ date_from: `${year}-01-12` }, ['SEARCH-C']],
      [{ date_to: `${year}-01-09` }, ['SEARCH-D']],
    ];

    for (const [filters, expected] of cases) {
      const response = await searchEvents(filters);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body.events.map((event: { event_code: string }) => event.event_code).sort(), expected);
    }
  });

  await context.test('includes price boundaries and supports one-sided price ranges', async () => {
    const cases: [Record<string, string>, string[]][] = [
      [{ min_price: '100', max_price: '250.50' }, ['SEARCH-A', 'SEARCH-B', 'SEARCH-E']],
      [{ min_price: '100', max_price: '100' }, ['SEARCH-A', 'SEARCH-E']],
      [{ min_price: '500' }, ['SEARCH-C']],
      [{ max_price: '0' }, ['SEARCH-D']],
    ];

    for (const [filters, expected] of cases) {
      const response = await searchEvents(filters);
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.deepEqual(body.events.map((event: { event_code: string }) => event.event_code).sort(), expected);
    }
  });

  await context.test('combines all filters and paginates matching events consistently', async () => {
    const filters = {
      name: 'tech', venue: 'delhi', category: 'conference',
      date_from: from, date_to: to, min_price: '100', max_price: '100', limit: '1',
    };
    const expected = await client.query("SELECT id FROM events WHERE event_code IN ('SEARCH-A', 'SEARCH-E') ORDER BY id");

    for (const page of [1, 2, 3]) {
      const response = await searchEvents({ ...filters, page: String(page) });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.page, page);
      assert.equal(body.limit, 1);
      assert.deepEqual(body.events.map((event: { id: string }) => event.id),
        page <= 2 ? [expected.rows[page - 1].id] : []);
    }
  });

  await context.test('rejects invalid search fields, reversed ranges and pagination', async () => {
    const cases: Record<string, string>[] = [
      { name: ' ' }, { name: 'A'.repeat(201) }, { venue: ' ' }, { category: ' ' },
      { date_from: 'invalid' }, { date_to: `${year}-02-30` },
      { date_from: `${from}T00:00:00Z` }, { date_from: to, date_to: from },
      { min_price: '-1' }, { max_price: 'abc' }, { min_price: '' },
      { min_price: '100.123' }, { max_price: '10000000000' },
      { min_price: '500', max_price: '100' },
      { page: '0' }, { page: '1.5' }, { limit: '101' },
    ];

    for (const filters of cases) {
      const response = await searchEvents(filters);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).message, 'Validation failed');
    }

    const repeated = await getEvents('/search?min_price=1&min_price=2');
    assert.equal(repeated.status, 400);
    await repeated.json();
  });
});
