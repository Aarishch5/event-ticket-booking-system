import { useEffect } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";

import { useAuth } from "./Auth";

export function Layout() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();

  useEffect(() => {
    const main = document.getElementById("main-content");

    document.title = `${
      main?.querySelector("h1")?.textContent || "Events"
    } | Evently`;
    main?.focus();
  }, [pathname]);

  return (
    <>
      <a href="#main-content" className="sr-only focus:not-sr-only">
        Skip to content
      </a>

      <header className="border-b border-line bg-white">
        <nav
          aria-label="Main navigation"
          className="mx-auto flex max-w-5xl flex-wrap items-center gap-6 p-5"
        >
          <Link to="/" className="mr-auto text-2xl font-bold">
            Evently
          </Link>
          <NavLink to="/events">Events</NavLink>
          {user && <NavLink to="/bookings">My bookings</NavLink>}
          {user?.role === "admin" && <NavLink to="/admin">Admin</NavLink>}

          {user ? (
            <button type="button" onClick={logout}>
              Log out
            </button>
          ) : (
            <NavLink to="/login">Log in</NavLink>
          )}
        </nav>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-5xl px-5 py-10"
      >
        <Outlet />
      </main>
    </>
  );
}
