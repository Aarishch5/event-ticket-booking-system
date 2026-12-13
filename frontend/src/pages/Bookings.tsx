import { useEffect, useState } from "react";
import { Link } from "react-router";

import { useAuth } from "../components/Auth";
import { ApiError } from "../lib/api";
import { money } from "../lib/money";

type Booking = {
  id: string;
  event_name: string;
  event_code: string;
  venue: string;
  starts_at: string;

  tickets: number;
  unit_price: string;
  total_price: string;
  status: "confirmed" | "cancelled";
};

export function Bookings() {
  const { request } = useAuth();

  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState({ message: "", error: false });
  const [busy, setBusy] = useState("");
  const [retry, setRetry] = useState(0);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    setBookings(null);
    setError("");

    request<{ bookings: Booking[] }>("/bookings/me", {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setBookings(data.bookings);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(
            error instanceof ApiError
              ? error.message
              : "Could not load bookings. Please try again."
          );
      });

    return () => controller.abort();
  }, [request, retry]);

  async function cancel(booking: Booking) {
    if (
      busy ||
      booking.status === "cancelled" ||
      Date.parse(booking.starts_at) <= Date.now()
    )
      return;
    if (!window.confirm(`Cancel your booking for ${booking.event_name}?`))
      return;
    if (Date.parse(booking.starts_at) <= Date.now()) return setNow(Date.now());

    setBusy(booking.id);
    setNote({ message: "", error: false });

    try {
      const data = await request<Pick<Booking, "status">>(
        `/bookings/${booking.id}/cancel`,
        { method: "POST" }
      );

      setBookings(
        (bookings) =>
          bookings?.map((item) =>
            item.id === booking.id ? { ...item, status: data.status } : item
          ) ?? null
      );
      setNote({
        message: `Booking cancelled for ${booking.event_name}.`,
        error: false,
      });
    } catch (error) {
      setNote({
        message:
          error instanceof ApiError
            ? error.message
            : "Could not confirm cancellation. Refresh bookings before trying again.",
        error: true,
      });

      if (error instanceof ApiError && [404, 409].includes(error.status))
        setRetry((retry) => retry + 1);
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">My bookings</h1>

        <button
          className="button-secondary"
          disabled={!!busy || (!bookings && !error)}
          onClick={() => setRetry(retry + 1)}
        >
          {error ? "Retry" : "Refresh"}
        </button>
      </div>

      {note.message && (
        <p
          role={note.error ? "alert" : "status"}
          className={`mb-5 rounded-lg p-4 ${
            note.error ? "bg-red-50 text-red-700" : "bg-lime-100 text-ink"
          }`}
        >
          {note.message}
        </p>
      )}

      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}

      {!bookings && !error && <p role="status">Loading bookings…</p>}

      {bookings?.length === 0 && (
        <p role="status">
          No bookings yet.{" "}
          <Link to="/events" className="underline">
            Browse events
          </Link>
        </p>
      )}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {bookings?.map((booking) => {
          const started = Date.parse(booking.starts_at) <= now;

          return (
            <article
              key={booking.id}
              className="space-y-3 rounded-xl border border-line bg-white p-5"
            >
              <p className="text-sm font-medium">
                {booking.status === "cancelled" ? "Cancelled" : "Confirmed"}
              </p>
              <h2 className="text-xl font-semibold">{booking.event_name}</h2>
              <p>{booking.venue}</p>
              <time dateTime={booking.starts_at} className="block text-muted">
                {new Date(booking.starts_at).toLocaleString()}
              </time>

              <p>
                {booking.tickets} {booking.tickets === 1 ? "ticket" : "tickets"}{" "}
                · {money(booking.unit_price)} each
              </p>
              <p className="text-lg font-semibold">
                Total: {money(booking.total_price)}
              </p>

              <p className="text-sm text-muted">{booking.event_code}</p>
              <p className="break-all text-sm text-muted">
                Reference: {booking.id}
              </p>

              {booking.status === "confirmed" && (
                <>
                  <button
                    className="button-secondary w-full"
                    disabled={!!busy || started}
                    onClick={() => cancel(booking)}
                  >
                    {busy === booking.id ? "Cancelling…" : "Cancel booking"}
                  </button>

                  {started && (
                    <p className="text-sm text-muted">Event has started.</p>
                  )}
                </>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
