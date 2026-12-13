import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('application routing', () => {
  it('opens the events route from the home page', async () => {
    const user = userEvent.setup();

    render(<MemoryRouter><App /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Find your next event' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Explore events' }));

    expect(screen.getByRole('heading', { name: 'Upcoming events' })).toBeInTheDocument();
    expect(screen.getByText('Coming soon.')).toBeInTheDocument();
  });

  it('provides a recovery link for unknown URLs', async () => {
    const user = userEvent.setup();

    render(<MemoryRouter initialEntries={['/missing']}><App /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Back to home' }));

    expect(screen.getByRole('heading', { name: 'Find your next event' })).toBeInTheDocument();
  });
});
