import assert from 'node:assert/strict';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import express, { type Express } from 'express';
import { z } from 'zod';

import { app } from '../src/app.js';
import { errorHandler } from '../src/middleware/error-handler.js';
import { validate } from '../src/middleware/validate.js';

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
