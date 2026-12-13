import { Link } from "react-router";

import { useAuth } from "../components/Auth";

export function Home() {
  const { user } = useAuth();

  return (
    <section className="rounded-2xl bg-ink px-6 py-12 text-white sm:p-12">
      <h1 className="text-4xl font-bold sm:text-5xl">Find your next event</h1>

      <p className="mt-4 text-lg text-slate-300">
        Discover events and book your tickets in one place.
      </p>

      <div className="mt-8 flex flex-wrap gap-3">
        <Link to="/events" className="button-primary">
          Explore events
        </Link>
        <Link
          to={user ? "/bookings" : "/register"}
          className="button-secondary"
        >
          {user ? "My bookings" : "Create an account"}
        </Link>
      </div>
    </section>
  );
}
