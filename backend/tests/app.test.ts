import 'dotenv/config';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { Client } from 'pg';

import { app } from '../src/app.js';
import { pool } from '../src/db/pool.js';

test('backend API', async (context) => {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  const client = new Client();
  const previousOptions = process.env.PGOPTIONS;
  await client.connect();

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

  const server = app.listen(0, '127.0.0.1');
  context.after(() => server.close());
  await once(server, 'listening');

  const address = server.address();
  assert(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  let userToken = '';

  function request(method: string, path: string, body?: object, token = userToken) {
    return fetch(`${url}/api${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function api(method: string, path: string, status: number, body?: object, token = userToken) {
    const response = await request(method, path, body, token);
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }

  async function rows(sql: string, values: unknown[] = []) {
    const result = await client.query(sql, values);
    return JSON.parse(JSON.stringify(result.rows));
  }

  async function readEvent(id: string) {
    return (await rows('SELECT * FROM events WHERE id = $1', [id]))[0];
  }

  function readBookings(id: string) {
    return rows('SELECT * FROM bookings WHERE event_id = $1', [id]);
  }

  const password = 'TestPassword1!';
  const user = await api('POST', '/auth/register', 201, {
    name: ' Aarish ', email: ' AARISH@example.com ', password, role: 'admin',
  });
  userToken = user.token;

  const admin = await api('POST', '/auth/register', 201, {
    name: 'Admin', email: 'admin@example.com', password,
  });
  await client.query("UPDATE users SET role = 'admin' WHERE id = $1", [admin.user.id]);
  const adminLogin = await api('POST', '/auth/login', 200, { email: 'admin@example.com', password });
  const adminToken = adminLogin.token;

  const eventInput = {
    name: 'Tech Conference',
    venue: 'Delhi',
    category: 'conference',
    starts_at: new Date(Date.now() + 86400000).toISOString(),
    ticket_price: 250.50,
    total_seats: 10,
  };

  function createEvent(changes: object = {}) {
    return api('POST', '/events', 201, { ...eventInput, event_code: randomUUID(), ...changes }, adminToken);
  }

  function book(id: string, tickets: number, status = 201, token = userToken) {
    return api('POST', `/events/${id}/book`, status, { tickets }, token);
  }

  function remove(id: string, status = 200) {
    return api('DELETE', `/events/${id}`, status, undefined, adminToken);
  }

  await context.test('health and request errors', async () => {
    assert.deepEqual(await api('GET', '/health', 200), { status: 'ok' });
    await api('GET', '/missing', 404);
    await api('POST', '/health', 413, { text: 'a'.repeat(101 * 1024) });

    const response = await fetch(`${url}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{invalid',
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { message: 'Invalid JSON body' });
  });

  await context.test('registration hashes passwords and assigns the user role', async () => {
    assert.equal(user.user.name, 'Aarish');
    assert.equal(user.user.email, 'aarish@example.com');
    assert.equal(user.user.role, 'user');
    assert.equal(user.user.password_hash, undefined);

    const [saved] = await rows('SELECT * FROM users WHERE id = $1', [user.user.id]);
    assert(await bcrypt.compare(password, saved.password_hash));
    const claims = jwt.verify(userToken, process.env.JWT_SECRET!) as jwt.JwtPayload;
    assert.equal(claims.user_id, user.user.id);
    assert.equal(claims.role, 'user');
    assert.equal(claims.exp! - claims.iat!, 86400);

    await api('POST', '/auth/register', 409, { name: 'Duplicate', email: 'AARISH@example.com', password });
    await api('POST', '/auth/register', 400, { name: '', email: 'invalid', password: 'short' });
  });

  await context.test('login validates credentials and uses the stored role', async () => {
    const login = await api('POST', '/auth/login', 200, {
      email: ' AARISH@EXAMPLE.COM ', password, role: 'admin',
    });
    assert.equal(login.user.id, user.user.id);
    assert.equal(login.user.role, 'user');
    assert.equal(login.user.password_hash, undefined);
    assert.equal(adminLogin.user.role, 'admin');

    for (const email of ['aarish@example.com', 'missing@example.com']) {
      const error = await api('POST', '/auth/login', 401, { email, password: 'wrong' });
      assert.equal(error.message, 'Invalid email or password');
    }
    await api('POST', '/auth/login', 400, {});
  });

  await context.test('all event and booking routes require authentication', async () => {
    const id = randomUUID();
    const routes = [
      ['GET', '/events'], ['GET', '/events/search'], ['GET', '/bookings/me'],
      ['POST', '/events'], ['PUT', `/events/${id}`], ['DELETE', `/events/${id}`],
      ['POST', `/events/${id}/add-seats`], ['POST', `/events/${id}/book`],
      ['POST', `/bookings/${id}/cancel`],
    ];
    for (const [method, path] of routes) {
      await api(method, path, 401, undefined, '');
    }

    const payload = { user_id: user.user.id, role: 'user' };
    for (const token of [
      'invalid-token',
      jwt.sign(payload, 'wrong-secret'),
      jwt.sign(payload, process.env.JWT_SECRET!, { expiresIn: -1 }),
      jwt.sign(payload, process.env.JWT_SECRET!, { algorithm: 'HS384', expiresIn: '1h' }),
    ]) {
      await api('GET', '/bookings/me', 401, undefined, token);
    }
  });

  await context.test('only admins can change events', async () => {
    const event = await createEvent();
    await api('POST', '/events', 403, { ...eventInput, event_code: 'DENIED' });
    await api('PUT', `/events/${event.id}`, 403, { name: 'Changed' });
    await api('POST', `/events/${event.id}/add-seats`, 403, { seats: 5 });
    await api('DELETE', `/events/${event.id}`, 403);
    assert.deepEqual(await readEvent(event.id), event);
  });

  await context.test('creates events and rejects duplicate codes', async () => {
    const event = await createEvent({ event_code: ' unique ', created_by: user.user.id, seats_available: 999 });
    assert.equal(event.event_code, 'UNIQUE');
    assert.equal(event.created_by, admin.user.id);
    assert.equal(event.total_seats, 10);
    assert.equal(event.seats_available, 10);
    assert.deepEqual(await readEvent(event.id), event);

    await api('POST', '/events', 409, { ...eventInput, event_code: 'unique' }, adminToken);
    const other = await createEvent();
    await api('PUT', `/events/${other.id}`, 409, { event_code: 'unique', name: 'Changed' }, adminToken);
    assert.deepEqual(await readEvent(other.id), other);
  });

  await context.test('validates event fields', async () => {
    for (const changes of [
      { name: '' }, { event_code: '' }, { ticket_price: -1 }, { ticket_price: 1.234 },
      { total_seats: 1.5 }, { starts_at: new Date(0).toISOString() },
    ]) {
      await api('POST', '/events', 400, { ...eventInput, event_code: 'INVALID', ...changes }, adminToken);
    }
    const free = await createEvent({ ticket_price: 0, total_seats: 0 });
    assert.equal(free.ticket_price, '0.00');
    assert.equal(free.seats_available, 0);
  });

  await context.test('lists upcoming events and searches all filters', async () => {
    const year = new Date().getUTCFullYear() + 1;
    const first = await createEvent({ name: 'Search Match', starts_at: `${year}-01-01T00:00:00Z` });
    const second = await createEvent({ name: 'Search Match', venue: 'Mumbai', ticket_price: 500 });
    const past = await createEvent();
    const deleted = await createEvent();
    await client.query('UPDATE events SET starts_at = now() WHERE id = $1', [past.id]);
    await remove(deleted.id);

    const listed = await api('GET', '/events?limit=100', 200);
    const ids = listed.events.map((event: { id: string }) => event.id);
    assert(ids.includes(first.id));
    assert(!ids.includes(past.id));
    assert(!ids.includes(deleted.id));

    const filters = new URLSearchParams({
      name: 'search', venue: 'DELHI', category: 'CONFERENCE',
      date_from: `${year}-01-01`, date_to: `${year}-01-01`,
      min_price: '250.50', max_price: '250.50',
    });
    const found = await api('GET', `/events/search?${filters}`, 200);
    assert.deepEqual(found.events.map((event: { id: string }) => event.id), [first.id]);

    const pages = await Promise.all([1, 2].map((page) =>
      api('GET', `/events/search?name=Search%20Match&limit=1&page=${page}`, 200),
    ));
    assert.deepEqual(pages.flatMap((page) => page.events.map((event: { id: string }) => event.id)).sort(),
      [first.id, second.id].sort());
    const empty = await api('GET', '/events/search?name=does-not-exist', 200);
    assert.deepEqual(empty.events, []);
  });

  await context.test('rejects invalid filters and pagination', async () => {
    for (const query of ['page=0', 'limit=101', 'min_price=-1', 'min_price=5&max_price=1',
      'date_from=invalid', 'date_from=2030-02-01&date_to=2030-01-01']) {
      await api('GET', `/events/search?${query}`, 400);
    }
    await api('GET', '/events?page=0', 400);
  });

  await context.test('updates event details without overwriting inventory', async () => {
    const event = await createEvent();
    const updated = await api('PUT', `/events/${event.id}`, 200, {
      name: ' Updated ', ticket_price: 0, total_seats: 999, seats_available: 999, created_by: user.user.id,
    }, adminToken);
    assert.deepEqual(updated, { ...event, name: 'Updated', ticket_price: '0.00', updated_at: updated.updated_at });
    assert.deepEqual(await readEvent(event.id), updated);

    await api('PUT', `/events/${event.id}`, 400, {}, adminToken);
    await api('PUT', '/events/invalid', 400, { name: 'Changed' }, adminToken);
    await api('PUT', `/events/${randomUUID()}`, 404, { name: 'Changed' }, adminToken);
  });

  await context.test('adds seats atomically and rejects invalid quantities', async () => {
    const event = await createEvent();
    for (const seats of [0, -1, 1.5, '2', 2147483647]) {
      await api('POST', `/events/${event.id}/add-seats`, 400, { seats }, adminToken);
    }
    assert.deepEqual(await readEvent(event.id), event);

    await Promise.all([5, 10].map((seats) =>
      api('POST', `/events/${event.id}/add-seats`, 200, { seats }, adminToken),
    ));
    const saved = await readEvent(event.id);
    assert.deepEqual(saved, { ...event, total_seats: 25, seats_available: 25, updated_at: saved.updated_at });
  });

  await context.test('soft deletes events and rejects later changes', async () => {
    const event = await createEvent({ name: 'Delete Test' });
    await remove(event.id);
    const saved = await readEvent(event.id);
    assert(saved.deleted_at);
    assert.deepEqual(saved, { ...event, deleted_at: saved.deleted_at, updated_at: saved.updated_at });
    assert.deepEqual((await api('GET', '/events/search?name=Delete%20Test', 200)).events, []);

    await remove(event.id, 404);
    await remove(randomUUID(), 404);
    await api('PUT', `/events/${event.id}`, 404, { name: 'Changed' }, adminToken);
    await api('POST', `/events/${event.id}/add-seats`, 404, { seats: 1 }, adminToken);
    await book(event.id, 1, 404);
    await api('POST', '/events', 409, { ...eventInput, event_code: event.event_code }, adminToken);
    assert.deepEqual(await readEvent(event.id), saved);
  });

  await context.test('books at the saved price and blocks event deletion', async () => {
    const event = await createEvent();
    const booking = await api('POST', `/events/${event.id}/book`, 201, {
      tickets: 2, user_id: admin.user.id, unit_price: 1, total_price: 2, status: 'cancelled',
    });
    assert.equal(booking.user_id, user.user.id);
    assert.equal(booking.event_id, event.id);
    assert.equal(booking.tickets, 2);
    assert.equal(booking.unit_price, '250.50');
    assert.equal(booking.total_price, '501.00');
    assert.equal(booking.status, 'confirmed');
    assert.equal(booking.cancelled_at, null);
    const saved = await readEvent(event.id);
    assert.equal(saved.seats_available, 8);
    assert.equal(saved.total_seats, 10);

    await remove(event.id, 409);
    assert.deepEqual(await readEvent(event.id), saved);
    await api('PUT', `/events/${event.id}`, 200, { ticket_price: 999 }, adminToken);
    assert.deepEqual(await readBookings(event.id), [booking]);
  });

  await context.test('rejects invalid bookings without changing seats', async () => {
    const event = await createEvent();
    for (const tickets of [undefined, 0, -1, 1.5, '2', 2147483648]) {
      await api('POST', `/events/${event.id}/book`, 400, { tickets });
    }
    await book('invalid', 1, 400);
    await book(randomUUID(), 1, 404);
    await book(event.id, 11, 409);
    assert.deepEqual(await readEvent(event.id), event);

    await client.query('UPDATE events SET starts_at = now() WHERE id = $1', [event.id]);
    const started = await readEvent(event.id);
    await book(event.id, 1, 409);
    assert.deepEqual(await readEvent(event.id), started);
    assert.deepEqual(await readBookings(event.id), []);
  });

  await context.test('only one user can book the last seat', async () => {
    const event = await createEvent({ total_seats: 1 });
    const responses = await Promise.all([
      request('POST', `/events/${event.id}/book`, { tickets: 1 }),
      request('POST', `/events/${event.id}/book`, { tickets: 1 }, adminToken),
    ]);

    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    await Promise.all(responses.map((response) => response.json()));
    assert.equal((await readEvent(event.id)).seats_available, 0);
    assert.equal((await readBookings(event.id)).length, 1);
    await book(event.id, 1, 409);
  });

  await context.test('rolls back seats when saving a booking fails', async () => {
    const event = await createEvent({ total_seats: 101, ticket_price: 9999999999.99 });
    await book(event.id, 101, 400);
    assert.deepEqual(await readEvent(event.id), event);
    assert.deepEqual(await readBookings(event.id), []);
  });

  await context.test('booking and deletion cannot both succeed', async () => {
    const event = await createEvent();
    const [booking, deletion] = await Promise.all([
      request('POST', `/events/${event.id}/book`, { tickets: 1 }),
      request('DELETE', `/events/${event.id}`, undefined, adminToken),
    ]);
    await Promise.all([booking.json(), deletion.json()]);

    const saved = await readEvent(event.id);
    const bookings = await readBookings(event.id);
    assert.equal(booking.status, saved.deleted_at ? 404 : 201);
    assert.equal(deletion.status, saved.deleted_at ? 200 : 409);
    assert.equal(bookings.length, saved.deleted_at ? 0 : 1);
    assert.equal(saved.seats_available, saved.deleted_at ? 10 : 9);
  });

  await context.test('lists only own bookings, including cancelled history', async () => {
    const reader = await api('POST', '/auth/register', 201, {
      name: 'Reader', email: 'reader@example.com', password,
    });
    assert.deepEqual(await api('GET', '/bookings/me', 200, undefined, reader.token), { bookings: [] });

    const first = await createEvent();
    const second = await createEvent();
    const older = await book(first.id, 2, 201, reader.token);
    const newer = await book(second.id, 1, 201, reader.token);
    await book(second.id, 1);

    const cancelled = await api('POST', `/bookings/${older.id}/cancel`, 200, undefined, reader.token);
    assert(cancelled.cancelled_at);
    assert.deepEqual(cancelled, { ...older, status: 'cancelled', cancelled_at: cancelled.cancelled_at });
    assert.equal((await readEvent(first.id)).seats_available, 10);
    await api('POST', `/bookings/${older.id}/cancel`, 409, undefined, reader.token);
    assert.equal((await readEvent(first.id)).seats_available, 10);

    await client.query("UPDATE bookings SET booked_at = '2000-01-01' WHERE id = $1", [older.id]);
    await remove(first.id);
    await api('PUT', `/events/${second.id}`, 200, { ticket_price: 999 }, adminToken);

    const { bookings } = await api('GET', `/bookings/me?user_id=${user.user.id}`, 200, undefined, reader.token);
    assert.deepEqual(bookings.map((booking: { id: string }) => booking.id), [newer.id, older.id]);
    assert(bookings.every((booking: { user_id: string }) => booking.user_id === reader.user.id));
    assert.equal(bookings[0].event_name, second.name);
    assert.equal(bookings[0].venue, second.venue);
    assert.equal(bookings[0].starts_at, second.starts_at);
    assert.equal(bookings[0].total_price, '250.50');
    assert.equal(bookings[1].status, 'cancelled');
    assert.equal(bookings[1].total_price, '501.00');
  });

  await context.test('rejects cancellation by another user or after the event starts', async () => {
    const event = await createEvent();
    const booking = await book(event.id, 2);
    const before = await readEvent(event.id);

    await api('POST', '/bookings/invalid/cancel', 400);
    await api('POST', `/bookings/${randomUUID()}/cancel`, 404);
    await api('POST', `/bookings/${booking.id}/cancel`, 404, undefined, adminToken);
    assert.deepEqual(await readEvent(event.id), before);
    assert.deepEqual(await readBookings(event.id), [booking]);

    await client.query('UPDATE events SET starts_at = now() WHERE id = $1', [event.id]);
    const started = await readEvent(event.id);

    await api('POST', `/bookings/${booking.id}/cancel`, 409);
    assert.deepEqual(await readEvent(event.id), started);
    assert.deepEqual(await readBookings(event.id), [booking]);
  });

  await context.test('concurrent cancellations restore seats only once', async () => {
    const event = await createEvent();
    const booking = await book(event.id, 2);
    const path = `/bookings/${booking.id}/cancel`;

    const responses = await Promise.all([request('POST', path), request('POST', path)]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    await Promise.all(responses.map((response) => response.json()));

    const saved = await readEvent(event.id);
    assert.equal(saved.seats_available, 10);
    assert.equal(saved.total_seats, 10);
    assert.equal((await readBookings(event.id))[0].status, 'cancelled');
  });

  await context.test('rolls back cancellation if restoring seats fails', async (testContext) => {
    const event = await createEvent();
    const booking = await book(event.id, 2);
    const before = await readEvent(event.id);
    testContext.mock.method(console, 'error', () => {});

    await client.query(`ALTER TABLE events ADD CONSTRAINT test_cancel_restore
      CHECK (id <> '${event.id}' OR seats_available <= 8)`);

    try {
      await api('POST', `/bookings/${booking.id}/cancel`, 500);
      assert.deepEqual(await readEvent(event.id), before);
      assert.deepEqual(await readBookings(event.id), [booking]);
    } finally {
      await client.query('ALTER TABLE events DROP CONSTRAINT test_cancel_restore');
    }
  });
});
