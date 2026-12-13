import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApi } from './api';

describe('API client', () => {
  it('uses the configured API URL and sends the bearer token and JSON body', async () => {
    const mockFetch = vi.fn().mockResolvedValue(Response.json({ id: 'booking-id' }));

    vi.stubGlobal('fetch', mockFetch);

    const api = createApi('https://api.example.com/api/');

    await expect(api('/events/event-id/book', {
      method: 'POST', token: 'test-token', body: { tickets: 2 },
    })).resolves.toEqual({ id: 'booking-id' });

    const [url, options] = mockFetch.mock.calls[0];

    expect(url).toBe('https://api.example.com/api/events/event-id/book');
    expect(options.method).toBe('POST');
    expect(options.body).toBe('{"tickets":2}');
    expect(options.headers.get('Authorization')).toBe('Bearer test-token');
    expect(options.headers.get('Content-Type')).toBe('application/json');
  });

  it('preserves backend validation errors and HTTP status', async () => {
    const errors = [{ field: 'tickets', message: 'Choose at least one ticket' }];

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(
      { message: 'Validation failed', errors }, { status: 400 },
    )));

    await expect(createApi('/api')('/events/id/book')).rejects.toMatchObject({
      name: 'ApiError', message: 'Validation failed', status: 400, errors,
    });
  });

  it('accepts a successful response without a body', async () => {

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));

    await expect(createApi('/api')('/events/id', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('provides a readable error when a proxy returns HTML', async () => {

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<h1>Bad gateway</h1>', { status: 502 })));

    await expect(createApi('/api')('/health')).rejects.toEqual(
      new ApiError('Request failed (502). Please try again.', 502),
    );
  });

  it('rejects an unexpected non-JSON success response', async () => {

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>SPA fallback</html>')));

    await expect(createApi('/api')('/health')).rejects.toThrow('The server returned an invalid response.');
  });

  it('does not add authentication or JSON content headers to public GET requests', async () => {
    const mockFetch = vi.fn().mockResolvedValue(Response.json({ status: 'ok' }));

    vi.stubGlobal('fetch', mockFetch);
    await createApi('/api')('/health');

    const headers = mockFetch.mock.calls[0][1].headers;

    expect(headers.has('Authorization')).toBe(false);
    expect(headers.has('Content-Type')).toBe(false);
  });
});
