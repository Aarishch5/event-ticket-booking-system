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

function request(url: string, method = 'GET', body?: object, token?: string) {
  return fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function readResponse(response: Response, status: number) {
  assert.equal(response.status, status);

  return response.json();
}

function checkToken(token: string, user: { id: string; role: string }) {
  const claims = jwt.verify(token, process.env.JWT_SECRET!, { algorithms: ['HS256'] });

  assert(typeof claims === 'object');
  assert.equal(claims.user_id, user.id);
  assert.equal(claims.role, user.role);
  assert.equal(claims.exp! - claims.iat!, 24 * 60 * 60);
}

async function startServer(app: Express, context: TestContext) {
  const server = app.listen(0, '127.0.0.1');
  context.after(() => server.close());

  await once(server, 'listening');

  const address = server.address();
  assert(address && typeof address !== 'string');

  return `http://127.0.0.1:${address.port}`;
}

test('health check returns ok', async (context) => {
  const url = await startServer(app, context);
  const response = await fetch(`${url}/api/health`);

  assert.deepEqual(await readResponse(response, 200), { status: 'ok' });
});

test('unknown routes return 404', async (context) => {
  const url = await startServer(app, context);
  const response = await fetch(`${url}/missing`);

  assert.deepEqual(await readResponse(response, 404), { message: 'Route not found' });
});

test('rejects invalid JSON', async (context) => {
  const url = await startServer(app, context);
  const response = await fetch(`${url}/api/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{invalid',
  });

  assert.deepEqual(await readResponse(response, 400), { message: 'Invalid JSON body' });
});

test('rejects oversized requests', async (context) => {
  const url = await startServer(app, context);
  const response = await request(`${url}/api/health`, 'POST', { name: 'a'.repeat(101 * 1024) });

  assert.deepEqual(await readResponse(response, 413), { message: 'Request body is too large' });
});

test('validates and trims request data', async (context) => {
  const testApp = express();
  const schema = z.object({ name: z.string().trim().min(1, 'Name is required') });

  testApp.use(express.json());
  testApp.post('/test', validate(schema), (req, res) => res.json(req.body));
  testApp.use(errorHandler);

  const url = await startServer(testApp, context);

  const invalid = await request(`${url}/test`, 'POST', { name: ' ' });

  assert.deepEqual(await readResponse(invalid, 400), {
    message: 'Validation failed',
    errors: [{ field: 'name', message: 'Name is required' }],
  });

  const valid = await request(`${url}/test`, 'POST', { name: ' Aarish ' });

  assert.deepEqual(await readResponse(valid, 200), { name: 'Aarish' });
});

test('hides internal error details', async (context) => {
  context.mock.method(console, 'error', () => {});

  const testApp = express();
  testApp.get('/test', async () => {
    throw new Error('Private database details');
  });
  testApp.use(errorHandler);

  const url = await startServer(testApp, context);
  const response = await fetch(`${url}/test`);

  assert.deepEqual(await readResponse(response, 500), { message: 'Internal server error' });
});

test('auth middleware', async (context) => {
  const testApp = express();
  testApp.get('/profile', authenticate, (req, res) => res.json(req.user));
  testApp.get('/admin', authenticate, requireAdmin, (req, res) => res.json({ status: 'ok' }));
  testApp.get('/admin-only', requireAdmin, (req, res) => res.json({ status: 'ok' }));
  testApp.use(errorHandler);

  const url = await startServer(testApp, context);
  const secret = process.env.JWT_SECRET!;
  const userId = randomUUID();
  const token = generateToken(userId, 'user', secret);

  await context.test('accepts a valid bearer token', async () => {
    const response = await fetch(`${url}/profile`, {
      headers: { Authorization: `bearer ${token}` },
    });

    assert.deepEqual(await readResponse(response, 200), { user_id: userId, role: 'user' });
  });

  await context.test('rejects missing or malformed auth headers', async () => {
    for (const authorization of ['', 'Bearer', `Basic ${token}`, `Bearer ${token} extra`]) {
      const response = await fetch(`${url}/profile`, {
        headers: authorization ? { Authorization: authorization } : {},
      });

      assert.deepEqual(await readResponse(response, 401), { message: 'Authentication required' });
    }
  });

  await context.test('rejects invalid or expired tokens', async () => {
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
      const response = await request(`${url}/profile`, 'GET', undefined, invalidToken);

      assert.deepEqual(await readResponse(response, 401), { message: 'Invalid or expired token' });
    }
  });

  await context.test('blocks users from admin routes', async () => {
    const response = await request(`${url}/admin`, 'GET', undefined, token);

    assert.deepEqual(await readResponse(response, 403), { message: 'Admin access required' });
  });

  await context.test('allows admin access', async () => {
    const adminToken = generateToken(userId, 'admin', secret);
    const response = await request(`${url}/admin`, 'GET', undefined, adminToken);

    assert.deepEqual(await readResponse(response, 200), { status: 'ok' });
  });

  await context.test('requires authentication before admin access', async () => {
    const response = await fetch(`${url}/admin-only`);

    assert.deepEqual(await readResponse(response, 401), { message: 'Authentication required' });
  });
});

test('database and API', async (context) => {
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
    return request(`${url}/api/auth/register`, 'POST', body);
  }

  function login(body: object) {
    return request(`${url}/api/auth/login`, 'POST', body);
  }

  await context.test('registers a user with a hashed password and token', async () => {
    const response = await register({
      name: ' Aarish ',
      email: ' Aarish@Example.com ',
      password,
      role: 'admin',
    });

    const body = await readResponse(response, 201);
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

    checkToken(body.token, body.user);
  });

  await context.test('rejects duplicate emails', async () => {
    const response = await register({ name: 'Aarish', email: 'AARISH@EXAMPLE.COM', password });
    assert.deepEqual(await readResponse(response, 409), { message: 'Email is already registered' });
  });

  await context.test('rejects invalid registration data', async () => {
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
      assert.equal((await readResponse(response, 400)).message, 'Validation failed');
    }
    const missing = await register({});
    await readResponse(missing, 400);
    assert.deepEqual((await client.query('SELECT count(*) FROM users')).rows, before.rows);
  });

  await context.test('prevents duplicate concurrent registrations', async () => {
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

  await context.test('logs in with a normalized email', async () => {
    const response = await login({ email: ' AARISH@EXAMPLE.COM ', password, role: 'admin' });

    const body = await readResponse(response, 200);
    assert.equal(body.user.name, 'Aarish');
    assert.equal(body.user.email, 'aarish@example.com');
    assert.equal(body.user.role, 'user');
    assert.equal(body.user.password_hash, undefined);
    assert.equal(body.user.password, undefined);

    checkToken(body.token, body.user);
  });

  await context.test('rejects incorrect login credentials', async () => {
    for (const credentials of [
      { email: 'missing@example.com', password },
      { email: 'aarish@example.com', password: 'wrong' },
      { email: 'aarish@example.com', password: ` ${password} ` },
    ]) {
      const response = await login(credentials);

      assert.deepEqual(await readResponse(response, 401), { message: 'Invalid email or password' });
    }
  });

  await context.test('validates login fields', async () => {
    for (const body of [
      {},
      { email: 'invalid', password },
      { email: 'aarish@example.com', password: '' },
      { email: 'aarish@example.com', password: 12345 },
      { email: 'aarish@example.com', password: 'Aa1!' + 'é'.repeat(35) },
    ]) {
      const response = await login(body);

      assert.equal((await readResponse(response, 400)).message, 'Validation failed');
    }
  });

  await context.test('uses the stored admin role', async () => {
    await client.query('UPDATE users SET role = $1 WHERE email = $2', ['admin', 'aarish@example.com']);
    const response = await login({ email: 'aarish@example.com', password, role: 'user' });

    const body = await readResponse(response, 200);
    assert.equal(body.user.role, 'admin');

    checkToken(body.token, body.user);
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

  await context.test('reruns the migration without losing events', async () => {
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

  await context.test('enforces unique event codes', async () => {
    await assert.rejects(createEvent('conf-2030'), { code: '23505' });

    const result = await createEvent('SECOND-EVENT');
    await assert.rejects(
      client.query('UPDATE events SET event_code = $1 WHERE id = $2', ['Conf-2030', result.rows[0].id]),
      { code: '23505' },
    );
  });

  await context.test('enforces event database constraints', async () => {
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
    return request(`${url}/api/events`, 'POST', body, token);
  }

  await context.test('only admins can create events', async () => {
    const before = await client.query('SELECT count(*) FROM events');

    for (const [token, status] of [['', 401], ['invalid-token', 401], [userToken, 403]] as const) {
      const response = await postEvent(eventInput, token);
      await readResponse(response, status);
    }

    assert.deepEqual((await client.query('SELECT count(*) FROM events')).rows, before.rows);
  });

  await context.test('creates an event with the correct owner and seats', async () => {
    const response = await postEvent({
      ...eventInput,
      created_by: randomUUID(),
      seats_available: 999,
      deleted_at: new Date().toISOString(),
    });

    const event = await readResponse(response, 201);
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

  await context.test('returns 409 for duplicate event codes', async () => {
    const response = await postEvent({ ...eventInput, event_code: ' api-conf ' });

    assert.deepEqual(await readResponse(response, 409), { message: 'Event code is already in use' });
  });

  await context.test('rejects invalid event data', async () => {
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
      assert.equal((await readResponse(response, 400)).message, 'Validation failed');
    }

    const missing = await postEvent({});
    await readResponse(missing, 400);
    assert.deepEqual((await client.query('SELECT count(*) FROM events')).rows, before.rows);
  });

  await context.test('allows free events with no seats', async () => {
    const response = await postEvent({
      ...eventInput, event_code: 'api-free', ticket_price: 0, total_seats: 0,
    });

    const event = await readResponse(response, 201);
    assert.equal(event.ticket_price, '0.00');
    assert.equal(event.seats_available, 0);
  });

  await context.test('prevents duplicate concurrent events', async () => {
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
    return request(`${url}/api/events${query}`, 'GET', undefined, token);
  }

  await context.test('requires login to list events', async () => {
    for (const token of ['', 'invalid-token']) {
      const response = await getEvents('', token);
      await readResponse(response, 401);
    }
  });

  await context.test('lists upcoming events, including sold-out events', async () => {
    await createEvent('LIST-PAST');
    await createEvent('LIST-STARTED');
    await createEvent('LIST-DELETED');
    await client.query("UPDATE events SET starts_at = now() - interval '1 day' WHERE event_code = 'LIST-PAST'");
    await client.query("UPDATE events SET starts_at = now() WHERE event_code = 'LIST-STARTED'");
    await client.query("UPDATE events SET deleted_at = now() WHERE event_code = 'LIST-DELETED'");

    for (const token of [userToken, adminToken]) {
      const response = await getEvents('', token);
      const body = await readResponse(response, 200);
      assert.equal(body.page, 1);
      assert.equal(body.limit, 10);
      assert.equal(body.events.length, 6);
      assert(body.events.every((event: { starts_at: string; deleted_at: string | null }) =>
        Date.parse(event.starts_at) > Date.now() && event.deleted_at === null));
      assert(body.events.some((event: { seats_available: number }) => event.seats_available === 0));
      assert(!body.events.some((event: { event_code: string }) => event.event_code.startsWith('LIST-')));
    }
  });

  await context.test('paginates events in a stable order', async () => {
    const expected = await client.query(
      `SELECT id FROM events
       WHERE starts_at > now() AND deleted_at IS NULL
       ORDER BY starts_at, id`,
    );
    const ids: string[] = [];

    for (let page = 1; page <= 3; page++) {
      const response = await getEvents(`?page=${page}&limit=2`);
      const body = await readResponse(response, 200);
      assert.equal(body.page, page);
      assert.equal(body.limit, 2);
      assert.equal(body.events.length, 2);
      ids.push(...body.events.map((event: { id: string }) => event.id));
    }

    assert.deepEqual(ids, expected.rows.map((event) => event.id));
    const response = await getEvents('?page=4&limit=2');
    assert.deepEqual(await readResponse(response, 200), { events: [], page: 4, limit: 2 });
  });

  await context.test('validates pagination', async () => {
    for (const query of [
      '?page=0', '?page=-1', '?page=1.5', '?page=abc', '?page=',
      '?page=2147483648', '?page=1&page=2',
      '?limit=0', '?limit=-1', '?limit=1.5', '?limit=abc', '?limit=101',
    ]) {
      const response = await getEvents(query);
      assert.equal((await readResponse(response, 400)).message, 'Validation failed');
    }
  });

  await context.test('returns an empty list when no events are upcoming', async () => {
    await client.query("UPDATE events SET starts_at = now() - interval '1 day'");
    const response = await getEvents();

    assert.deepEqual(await readResponse(response, 200), { events: [], page: 1, limit: 10 });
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

  async function checkSearch(filters: Record<string, string>, expected: string[]) {
    const response = await searchEvents(filters);
    const body = await readResponse(response, 200);
    const codes = body.events.map((event: { event_code: string }) => event.event_code);

    assert.deepEqual(codes.sort(), expected);
  }

  await context.test('requires login to search events', async () => {
    for (const token of ['', 'invalid-token']) {
      const response = await searchEvents({}, token);
      await readResponse(response, 401);
    }

    for (const token of [userToken, adminToken]) {
      const response = await searchEvents({}, token);
      const body = await readResponse(response, 200);
      assert.equal(body.events.length, 5);
      assert.equal(body.page, 1);
      assert.equal(body.limit, 10);
      assert(body.events.every((event: { seats_available: number }) => event.seats_available === 0));
    }
  });

  await context.test('searches name, venue and category', async () => {
    await checkSearch({ name: ' sUmMiT ' }, ['SEARCH-A', 'SEARCH-E']);
    await checkSearch({ venue: 'delHI' }, ['SEARCH-A', 'SEARCH-B', 'SEARCH-D', 'SEARCH-E']);
    await checkSearch({ category: 'CONFERENCE' }, ['SEARCH-A', 'SEARCH-D', 'SEARCH-E']);
    await checkSearch({ name: '100%_' }, ['SEARCH-D']);
    await checkSearch({ name: "' OR 1=1 --" }, []);
    await checkSearch({ venue: 'unknown' }, []);
  });

  await context.test('searches inclusive UTC date ranges', async () => {
    await checkSearch({ date_from: from, date_to: to }, ['SEARCH-A', 'SEARCH-B', 'SEARCH-E']);
    await checkSearch({ date_from: from, date_to: from }, ['SEARCH-A', 'SEARCH-E']);
    await checkSearch({ date_from: `${year}-01-12` }, ['SEARCH-C']);
    await checkSearch({ date_to: `${year}-01-09` }, ['SEARCH-D']);
  });

  await context.test('searches inclusive price ranges', async () => {
    await checkSearch({ min_price: '100', max_price: '250.50' }, ['SEARCH-A', 'SEARCH-B', 'SEARCH-E']);
    await checkSearch({ min_price: '100', max_price: '100' }, ['SEARCH-A', 'SEARCH-E']);
    await checkSearch({ min_price: '500' }, ['SEARCH-C']);
    await checkSearch({ max_price: '0' }, ['SEARCH-D']);
  });

  await context.test('combines filters with pagination', async () => {
    const filters = {
      name: 'tech', venue: 'delhi', category: 'conference',
      date_from: from, date_to: to, min_price: '100', max_price: '100', limit: '1',
    };
    const expected = await client.query("SELECT id FROM events WHERE event_code IN ('SEARCH-A', 'SEARCH-E') ORDER BY id");

    for (const page of [1, 2, 3]) {
      const response = await searchEvents({ ...filters, page: String(page) });
      const body = await readResponse(response, 200);
      assert.equal(body.page, page);
      assert.equal(body.limit, 1);
      assert.deepEqual(body.events.map((event: { id: string }) => event.id),
        page <= 2 ? [expected.rows[page - 1].id] : []);
    }
  });

  await context.test('rejects invalid search filters', async () => {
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
      assert.equal((await readResponse(response, 400)).message, 'Validation failed');
    }

    const repeated = await getEvents('/search?min_price=1&min_price=2');
    await readResponse(repeated, 400);
  });

  const created = await postEvent({ ...eventInput, event_code: 'UPDATE-EVENT' });
  const original = await readResponse(created, 201);
  await client.query('UPDATE events SET seats_available = 80 WHERE id = $1', [original.id]);

  function updateEvent(id: string, body: object, token = adminToken) {
    return request(`${url}/api/events/${id}`, 'PUT', body, token);
  }

  async function readEvent(id: string) {
    const result = await client.query('SELECT * FROM events WHERE id = $1', [id]);

    return JSON.parse(JSON.stringify(result.rows[0]));
  }

  await context.test('only admins can update events', async () => {
    for (const [token, status] of [['', 401], ['invalid-token', 401], [userToken, 403]] as const) {
      const response = await updateEvent(original.id, { name: 'Changed' }, token);

      await readResponse(response, status);
    }

    assert.equal((await readEvent(original.id)).name, original.name);
  });

  await context.test('updates details without changing seats or ownership', async () => {
    const startsAt = new Date(Date.now() + 2 * 86400000).toISOString();
    const response = await updateEvent(original.id, {
      event_code: ' updated-event ',
      name: ' Updated Conference ',
      venue: ' Mumbai ',
      category: ' workshop ',
      starts_at: startsAt,
      ticket_price: 300.25,
      total_seats: 999,
      seats_available: 999,
      created_by: randomUUID(),
      deleted_at: new Date().toISOString(),
      created_at: '2000-01-01T00:00:00Z',
      updated_at: '2000-01-01T00:00:00Z',
    });

    const event = await readResponse(response, 200);

    assert.deepEqual(event, {
      ...original,
      event_code: 'UPDATED-EVENT',
      name: 'Updated Conference',
      venue: 'Mumbai',
      category: 'workshop',
      starts_at: startsAt,
      ticket_price: '300.25',
      seats_available: 80,
      updated_at: event.updated_at,
    });

    assert(Date.parse(event.updated_at) > Date.parse(original.updated_at));
    assert.deepEqual(await readEvent(original.id), event);
  });

  await context.test('allows partial updates and a zero price', async () => {
    const before = await readEvent(original.id);
    const response = await updateEvent(original.id, { event_code: 'updated-event', ticket_price: 0 });

    const event = await readResponse(response, 200);

    assert.deepEqual(event, { ...before, ticket_price: '0.00', updated_at: event.updated_at });
  });

  await context.test('rejects duplicate codes without saving changes', async () => {
    const before = await readEvent(original.id);
    const response = await updateEvent(original.id, { event_code: ' search-a ', name: 'Must not change' });

    assert.deepEqual(await readResponse(response, 409), { message: 'Event code is already in use' });
    assert.deepEqual(await readEvent(original.id), before);
  });

  await context.test('returns 404 for missing or deleted events', async () => {
    const deleted = await client.query("SELECT id FROM events WHERE event_code = 'SEARCH-DELETED'");
    const id = deleted.rows[0].id;
    const before = await readEvent(id);

    for (const eventId of [randomUUID(), id]) {
      const response = await updateEvent(eventId, { name: 'Changed' });

      assert.deepEqual(await readResponse(response, 404), { message: 'Event not found' });
    }

    assert.deepEqual(await readEvent(id), before);
  });

  await context.test('rejects empty updates and invalid fields or IDs', async () => {
    const before = await readEvent(original.id);

    for (const body of [
      {},
      { total_seats: 200 },
      { unexpected: 'value' },
      { event_code: ' ' },
      { event_code: 'A'.repeat(51) },
      { name: ' ' },
      { name: 'A'.repeat(201) },
      { venue: null },
      { category: ' ' },
      { starts_at: 'invalid' },
      { starts_at: '2030-02-30T10:00:00Z' },
      { starts_at: new Date(Date.now() - 1000).toISOString() },
      { ticket_price: -1 },
      { ticket_price: 1.234 },
      { ticket_price: 10000000000 },
      { ticket_price: '100' },
    ]) {
      const response = await updateEvent(original.id, body);

      assert.equal((await readResponse(response, 400)).message, 'Validation failed');
    }

    const invalidId = await updateEvent('invalid-id', { name: 'Changed' });

    assert.equal(invalidId.status, 400);
    assert.equal((await invalidId.json()).errors[0].field, 'id');
    assert.deepEqual(await readEvent(original.id), before);
  });

  await context.test('prevents duplicate codes during concurrent updates', async () => {
    const other = await postEvent({ ...eventInput, event_code: 'UPDATE-SECOND' });
    const event = await readResponse(other, 201);

    const responses = await Promise.all([
      updateEvent(original.id, { event_code: 'UPDATE-SHARED' }),
      updateEvent(event.id, { event_code: 'update-shared' }),
    ]);

    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    await Promise.all(responses.map((response) => response.json()));

    const result = await client.query(
      'SELECT count(*) FROM events WHERE event_code = $1',
      ['UPDATE-SHARED'],
    );

    assert.equal(result.rows[0].count, '1');
  });

  function addSeats(id: string, body: object, token = adminToken) {
    return request(`${url}/api/events/${id}/add-seats`, 'POST', body, token);
  }

  await context.test('only admins can add seats', async () => {
    const before = await readEvent(original.id);

    for (const [token, status] of [['', 401], ['invalid-token', 401], [userToken, 403]] as const) {
      await readResponse(await addSeats(original.id, { seats: 10 }, token), status);
    }

    assert.deepEqual(await readEvent(original.id), before);
  });

  await context.test('adds seats to both counts without changing other details', async () => {
    const before = await readEvent(original.id);

    const response = await addSeats(original.id, {
      seats: 50,
      total_seats: 999,
      seats_available: 999,
      ticket_price: 1000,
    });

    const event = await readResponse(response, 200);

    assert.deepEqual(event, {
      ...before,
      total_seats: before.total_seats + 50,
      seats_available: before.seats_available + 50,
      updated_at: event.updated_at,
    });

    assert(Date.parse(event.updated_at) > Date.parse(before.updated_at));
    assert.deepEqual(await readEvent(original.id), event);
  });

  await context.test('rejects invalid seat requests without saving changes', async () => {
    const before = await readEvent(original.id);

    for (const seats of [undefined, null, 0, -1, 1.5, '10', true, 2147483648]) {
      const response = await addSeats(original.id, { seats });

      assert.equal((await readResponse(response, 400)).message, 'Validation failed');
    }

    const invalidId = await addSeats('invalid-id', { seats: 1 });

    assert.equal((await readResponse(invalidId, 400)).errors[0].field, 'id');

    const overflow = await addSeats(original.id, { seats: 2147483647 });

    assert.deepEqual(await readResponse(overflow, 400), {
      message: 'Seat count exceeds the supported limit',
    });

    assert.deepEqual(await readEvent(original.id), before);

    const deleted = await client.query("SELECT id FROM events WHERE event_code = 'SEARCH-DELETED'");
    const deletedEvent = await readEvent(deleted.rows[0].id);

    for (const id of [randomUUID(), deletedEvent.id]) {
      const response = await addSeats(id, { seats: 10 });

      assert.deepEqual(await readResponse(response, 404), { message: 'Event not found' });
    }

    assert.deepEqual(await readEvent(deletedEvent.id), deletedEvent);
  });

  await context.test('keeps both concurrent seat additions', async () => {
    const before = await readEvent(original.id);

    const responses = await Promise.all([
      addSeats(original.id, { seats: 10 }),
      addSeats(original.id, { seats: 20 }),
    ]);

    await Promise.all(responses.map((response) => readResponse(response, 200)));

    const event = await readEvent(original.id);

    assert.equal(event.total_seats, before.total_seats + 30);
    assert.equal(event.seats_available, before.seats_available + 30);
  });

  function deleteEvent(id: string, token = adminToken) {
    return request(`${url}/api/events/${id}`, 'DELETE', undefined, token);
  }

  await context.test('only admins can delete events', async () => {
    const before = await readEvent(original.id);

    for (const [token, status] of [['', 401], ['invalid-token', 401], [userToken, 403]] as const) {
      await readResponse(await deleteEvent(original.id, token), status);
    }

    assert.deepEqual(await readEvent(original.id), before);
  });

  await context.test('rejects invalid or missing events when deleting', async () => {
    const invalid = await deleteEvent('invalid-id');

    assert.equal((await readResponse(invalid, 400)).errors[0].field, 'id');

    assert.deepEqual(await readResponse(await deleteEvent(randomUUID()), 404), {
      message: 'Event not found',
    });
  });

  await context.test('soft deletes an event and hides it from results', async () => {
    const input = {
      ...eventInput,
      event_code: 'DELETE-EVENT',
      name: 'Event to delete',
    };

    const event = await readResponse(await postEvent(input), 201);

    const response = await deleteEvent(event.id);

    assert.deepEqual(await readResponse(response, 200), {
      message: 'Event deleted successfully',
    });

    const saved = await readEvent(event.id);

    assert(saved.deleted_at);
    assert.equal(saved.updated_at, saved.deleted_at);

    assert.deepEqual(saved, {
      ...event,
      deleted_at: saved.deleted_at,
      updated_at: saved.updated_at,
    });

    const listed = await readResponse(await getEvents('?limit=100'), 200);
    const searched = await readResponse(await searchEvents({ name: input.name }), 200);

    assert(!listed.events.some((item: { id: string }) => item.id === event.id));
    assert.deepEqual(searched.events, []);

    await readResponse(await deleteEvent(event.id), 404);
    await readResponse(await updateEvent(event.id, { name: 'Changed' }), 404);
    await readResponse(await addSeats(event.id, { seats: 10 }), 404);
    await readResponse(await postEvent(input), 409);

    assert.deepEqual(await readEvent(event.id), saved);
  });

  function bookEvent(id: string, body: object, token = userToken) {
    return request(`${url}/api/events/${id}/book`, 'POST', body, token);
  }

  async function bookingEvent(code: string, total = 10, price = 250.50) {
    return readResponse(await postEvent({
      ...eventInput,
      event_code: code,
      total_seats: total,
      ticket_price: price,
    }), 201);
  }

  async function readBookings(id: string) {
    const result = await client.query('SELECT * FROM bookings WHERE event_id = $1', [id]);

    return JSON.parse(JSON.stringify(result.rows));
  }

  await context.test('books tickets and protects the saved booking', async () => {
    const event = await bookingEvent('BOOK-PRICE');

    const response = await bookEvent(event.id, {
      tickets: 2,
      user_id: admin,
      unit_price: 1,
      total_price: 2,
      status: 'cancelled',
    });

    const booking = await readResponse(response, 201);
    const user = await client.query("SELECT id FROM users WHERE email = 'concurrent@example.com'");

    assert.equal(booking.user_id, user.rows[0].id);
    assert.equal(booking.event_id, event.id);
    assert.equal(booking.tickets, 2);
    assert.equal(booking.unit_price, '250.50');
    assert.equal(booking.total_price, '501.00');
    assert.equal(booking.status, 'confirmed');
    assert.equal(booking.cancelled_at, null);
    assert(Number.isFinite(Date.parse(booking.booked_at)));
    const saved = await readEvent(event.id);

    assert.equal(saved.seats_available, 8);
    assert.equal(saved.total_seats, 10);

    assert.deepEqual(await readResponse(await deleteEvent(event.id), 409), {
      message: 'Cannot delete an event with confirmed bookings',
    });
    assert.deepEqual(await readEvent(event.id), saved);

    await readResponse(await updateEvent(event.id, { ticket_price: 0 }), 200);

    assert.deepEqual(await readBookings(event.id), [booking]);
  });

  await context.test('rejects invalid bookings without changing seats', async () => {
    const event = await bookingEvent('BOOK-INVALID');

    for (const token of ['', 'invalid-token']) {
      await readResponse(await bookEvent(event.id, { tickets: 1 }, token), 401);
    }

    for (const tickets of [undefined, null, 0, -1, 1.5, '2', true, 2147483648]) {
      await readResponse(await bookEvent(event.id, { tickets }), 400);
    }

    await readResponse(await bookEvent('invalid-id', { tickets: 1 }), 400);
    await readResponse(await bookEvent(randomUUID(), { tickets: 1 }), 404);

    assert.deepEqual(await readEvent(event.id), event);
    assert.deepEqual(await readBookings(event.id), []);

    await readResponse(await bookEvent(event.id, { tickets: 11 }), 409);

    assert.deepEqual(await readEvent(event.id), event);

    await client.query('UPDATE events SET starts_at = now() WHERE id = $1', [event.id]);

    const before = await readEvent(event.id);

    await readResponse(await bookEvent(event.id, { tickets: 1 }), 409);

    assert.deepEqual(await readEvent(event.id), before);

    await readResponse(await deleteEvent(event.id), 200);
    await readResponse(await bookEvent(event.id, { tickets: 1 }), 404);

    assert.deepEqual(await readBookings(event.id), []);
  });

  await context.test('allows only one booking for the last seat', async () => {
    const event = await bookingEvent('BOOK-LAST-SEAT', 1);

    const responses = await Promise.all([
      bookEvent(event.id, { tickets: 1 }, userToken),
      bookEvent(event.id, { tickets: 1 }, adminToken),
    ]);

    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    await Promise.all(responses.map((response) => response.json()));

    assert.equal((await readEvent(event.id)).seats_available, 0);
    assert.equal((await readBookings(event.id)).length, 1);
  });

  await context.test('rolls back seats if saving the booking fails', async () => {
    const event = await bookingEvent('BOOK-OVERFLOW', 101, 9999999999.99);

    await readResponse(await bookEvent(event.id, { tickets: 101 }), 400);

    assert.deepEqual(await readEvent(event.id), event);
    assert.deepEqual(await readBookings(event.id), []);
  });

  await context.test('handles booking and deletion at the same time', async () => {
    const event = await bookingEvent('BOOK-DELETE-RACE');

    const [booking, deletion] = await Promise.all([
      bookEvent(event.id, { tickets: 1 }),
      deleteEvent(event.id),
    ]);

    await Promise.all([booking.json(), deletion.json()]);

    const saved = await readEvent(event.id);
    const bookings = await readBookings(event.id);

    if (booking.status === 201) {
      assert.equal(deletion.status, 409);
      assert.equal(saved.deleted_at, null);
      assert.equal(saved.seats_available, 9);
      assert.equal(bookings.length, 1);
    } else {
      assert.equal(booking.status, 404);
      assert.equal(deletion.status, 200);
      assert(saved.deleted_at);
      assert.equal(saved.seats_available, 10);
      assert.equal(bookings.length, 0);
    }
  });

  function myBookings(token: string, query = '') {
    return request(`${url}/api/bookings/me${query}`, 'GET', undefined, token);
  }

  await context.test('requires login to view bookings', async () => {
    for (const token of ['', 'invalid-token']) {
      await readResponse(await myBookings(token), 401);
    }
  });

  const account = await readResponse(await register({
    name: 'Booking Reader',
    email: 'reader@example.com',
    password,
  }), 201);

  await context.test('returns an empty list for a user without bookings', async () => {
    assert.deepEqual(await readResponse(await myBookings(account.token), 200), {
      bookings: [],
    });
  });

  await context.test('lists only own bookings with event details and saved prices', async () => {
    const first = await bookingEvent('MY-BOOKINGS-OLD');
    const second = await bookingEvent('MY-BOOKINGS-NEW');

    const older = await readResponse(await bookEvent(first.id, { tickets: 2 }, account.token), 201);
    const newer = await readResponse(await bookEvent(second.id, { tickets: 1 }, account.token), 201);

    await readResponse(await bookEvent(second.id, { tickets: 1 }, adminToken), 201);

    await client.query(
      `UPDATE bookings
       SET status = 'cancelled',
           cancelled_at = now(),
           booked_at = '2000-01-01'
       WHERE id = $1`,
      [older.id],
    );

    await client.query(
      `UPDATE events
       SET seats_available = total_seats,
           starts_at = now(),
           deleted_at = now()
       WHERE id = $1`,
      [first.id],
    );

    await readResponse(await updateEvent(second.id, { ticket_price: 999 }), 200);

    const response = await myBookings(account.token, `?user_id=${admin.rows[0].id}`);
    const { bookings } = await readResponse(response, 200);

    assert.deepEqual(bookings.map((booking: { id: string }) => booking.id), [newer.id, older.id]);
    assert(bookings.every((booking: { user_id: string }) => booking.user_id === account.user.id));

    assert.equal(bookings[0].event_code, second.event_code);
    assert.equal(bookings[0].event_name, second.name);
    assert.equal(bookings[0].venue, second.venue);
    assert.equal(bookings[0].category, second.category);
    assert.equal(bookings[0].starts_at, second.starts_at);

    assert.equal(bookings[0].unit_price, '250.50');
    assert.equal(bookings[0].total_price, '250.50');
    assert.equal(bookings[1].total_price, '501.00');
    assert.equal(bookings[1].status, 'cancelled');

    const other = await readResponse(await myBookings(adminToken), 200);

    assert(other.bookings.length > 0);
    assert(other.bookings.every((booking: { user_id: string }) => booking.user_id === admin.rows[0].id));
  });

});
