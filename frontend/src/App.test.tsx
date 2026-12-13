import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { Auth, useAuth } from './components/Auth';

function session(role = 'user', seconds = 3600) {
  const claims = { user_id: 'user-id', role, exp: Math.floor(Date.now() / 1000) + seconds };

  return {
    token: `header.${btoa(JSON.stringify(claims))}.signature`,
    user: { id: 'user-id', name: 'Sam', email: 'sam@example.com', role },
  };
}

function open(path = '/') {
  return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
}

function send(name = 'Log in') {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'sam@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Password1!' } });

  fireEvent.click(screen.getByRole('button', { name }));
}

function reply(data: unknown, status = 200) {
  const mock = vi.fn().mockResolvedValueOnce(Response.json(data, { status }))
    .mockImplementation(async () => Response.json({ events: [] }));

  vi.stubGlobal('fetch', mock);

  return mock;
}

function Check() {
  const { user, message, request } = useAuth();

  return (
    <>
      <p>{user ? user.name : 'Signed out'}</p>
      <p>{message}</p>
      <button onClick={() => request('/events').catch(() => {})}>Load events</button>
    </>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => Response.json({ events: [] })));
});
afterEach(() => vi.useRealTimers());

describe('authentication', () => {
  it('asks visitors to log in before viewing events', async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole('link', { name: 'Explore events' }));

    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument();
  });

  it.each([
    ['Log in', '/bookings', '/api/auth/login', 'My bookings'],
    ['Create account', '/register', '/api/auth/register', 'Upcoming events'],
  ])('%s saves the session and supports logout', async (action, path, url, title) => {
    const data = session();
    const mock = reply(data);
    const register = action === 'Create account';
    open(path);

    if (register) fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Sam ' } });
    send(action);

    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(mock.mock.calls[0][0]).toBe(url);
    expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({
      ...(register ? { name: ' Sam ' } : {}), email: 'sam@example.com', password: 'Password1!',
    });
    expect(JSON.parse(sessionStorage.getItem('session')!).token).toBe(data.token);

    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));

    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(sessionStorage.getItem('session')).toBeNull();
  });

  it.each([
    [false, 'Invalid email or password'],
    [true, 'Cannot reach the server. Please try again.'],
  ])('shows sign-in errors and allows retrying (network: %s)', async (network, message) => {
    if (network) vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    else reply({ message }, 401);

    open('/login');
    send();

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(sessionStorage.getItem('session')).toBeNull();
    expect(screen.getByRole('button', { name: 'Log in' })).toBeEnabled();
  });

  it('shows field errors returned by the backend', async () => {
    reply({
      message: 'Validation failed',
      errors: [{ field: 'password', message: 'Password must contain an uppercase letter' }],
    }, 400);
    open('/register');

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sam' } });
    send('Create account');

    expect(await screen.findByText('Password must contain an uppercase letter')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
  });

  it.each(['', '   '])('blocks an empty or blank name: %j', (name) => {
    const mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);
    open('/register');

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
    send('Create account');

    expect(screen.getByLabelText('Name')).toBeInvalid();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('keeps the user signed in after a reload', async () => {
    sessionStorage.setItem('session', JSON.stringify(session()));
    open('/events');

    expect(screen.getByRole('heading', { name: 'Upcoming events' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    await screen.findByText('No events found.');
  });

  it('sends the token and signs out when the server rejects it', async () => {
    const data = session();
    sessionStorage.setItem('session', JSON.stringify(data));
    const mockFetch = reply({ message: 'Invalid or expired token' }, 401);
    render(<Auth><Check /></Auth>);

    fireEvent.click(screen.getByRole('button', { name: 'Load events' }));

    expect(await screen.findByText('Signed out')).toBeInTheDocument();
    expect(mockFetch.mock.calls[0][1].headers.get('Authorization')).toBe(`Bearer ${data.token}`);
    expect(screen.getByText('Your session has expired. Please log in again.')).toBeInTheDocument();
    expect(sessionStorage.getItem('session')).toBeNull();
  });

  it('prevents repeated submits and cancels sign-in when leaving the form', async () => {
    let finish!: (response: Response) => void;
    const mockFetch = vi.fn().mockReturnValue(new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', mockFetch);
    open('/login');

    send();
    const button = screen.getByRole('button', { name: 'Please wait…' });
    expect(button).toBeDisabled();

    fireEvent.click(button);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('link', { name: 'Evently' }));
    expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);

    await act(async () => { finish(Response.json(session())); });

    expect(screen.getByRole('heading', { name: 'Find your next event' })).toBeInTheDocument();
    expect(sessionStorage.getItem('session')).toBeNull();
  });

  it.each(['broken json', JSON.stringify(session('user', -1))])('ignores an invalid or expired saved session', (value) => {
    sessionStorage.setItem('session', value);
    open('/events');

    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(sessionStorage.getItem('session')).toBeNull();
  });

  it('logs out when the token expires', () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    sessionStorage.setItem('session', JSON.stringify(session('user', 2)));
    open('/events');

    act(() => { vi.advanceTimersByTime(2000); });

    expect(screen.getByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Your session has expired. Please log in again.');
    expect(sessionStorage.getItem('session')).toBeNull();
  });

  it.each([
    ['user', 'Access denied'],
    ['admin', 'Manage events'],
  ])('checks admin access for %s', (role, title) => {
    sessionStorage.setItem('session', JSON.stringify(session(role)));
    open('/admin');

    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(Boolean(screen.queryByRole('link', { name: 'Admin' }))).toBe(role === 'admin');
  });

  it('provides a recovery link for unknown URLs', async () => {
    const user = userEvent.setup();
    open('/missing');

    await user.click(screen.getByRole('link', { name: 'Back to home' }));

    expect(screen.getByRole('heading', { name: 'Find your next event' })).toBeInTheDocument();
  });
});
