import { Link, NavLink, Outlet } from 'react-router';

export function Layout() {
  return (
    <>
      <a href="#main-content" className="sr-only focus:not-sr-only">Skip to content</a>

      <header className="border-b border-line bg-white">
        <nav aria-label="Main navigation" className="mx-auto flex max-w-5xl flex-wrap items-center gap-6 p-5">
          <Link to="/" className="mr-auto text-2xl font-bold">Evently</Link>
          <NavLink to="/events">Events</NavLink>
          <NavLink to="/bookings">My bookings</NavLink>
          <NavLink to="/login">Log in</NavLink>
        </nav>
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-5 py-10">
        <Outlet />
      </main>
    </>
  );
}
