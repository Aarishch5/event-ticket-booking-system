import { useEffect, useState, type FormEvent } from "react";

import { useAuth } from "./Auth";
import { ApiError } from "../lib/api";
import { money } from "../lib/money";

type Props = {
  event: {
    id: string;
    name: string;
    starts_at: string;
    ticket_price: string;
    seats_available: number;
  };
  refresh: (message: string, error?: boolean) => void;
};

export function Book({ event, refresh }: Props) {
  const { request } = useAuth();
  const [tickets, setTickets] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [started, setStarted] = useState(
    Date.parse(event.starts_at) <= Date.now()
  );
  const closed = started || event.seats_available === 0;

  useEffect(() => {
    const timer = window.setInterval(
      () => setStarted(Date.parse(event.starts_at) <= Date.now()),
      1000
    );
    return () => window.clearInterval(timer);
  }, [event.starts_at]);

  async function book(form: FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const count = Number(tickets);

    if (
      busy ||
      closed ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > event.seats_available
    )
      return;
    if (
      !window.confirm(
        `Book ${count} ${count === 1 ? "ticket" : "tickets"} for ${
          event.name
        }?\nEstimated total: ${money(Number(event.ticket_price) * count)}`
      )
    )
      return;
    if (Date.parse(event.starts_at) <= Date.now()) return setStarted(true);

    setBusy(true);
    setError("");

    try {
      const data = await request<{
        id: string;
        tickets: number;
        total_price: string;
      }>(`/events/${event.id}/book`, {
        method: "POST",
        body: { tickets: count },
      });

      refresh(
        `Booked ${data.tickets} ${
          data.tickets === 1 ? "ticket" : "tickets"
        } for ${event.name}. Total: ${money(data.total_price)}. Reference: ${
          data.id
        }.`
      );
    } catch (error) {
      if (error instanceof ApiError && [404, 409].includes(error.status))
        refresh(error.message, true);
      else
        setError(
          error instanceof ApiError
            ? error.message
            : "Could not confirm booking. Check your bookings before trying again."
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={book} className="space-y-3 border-t border-line pt-4">
      <fieldset disabled={busy || closed} className="space-y-3">
        <label className="block text-sm font-medium">
          Tickets
          <input
            aria-label={`Tickets for ${event.name}`}
            type="number"
            min="1"
            max={event.seats_available}
            step="1"
            required
            value={tickets}
            onChange={(event) => setTickets(event.target.value)}
            className="mt-2 w-full rounded-lg border border-line px-3 py-2 text-base"
          />
        </label>

        <button className="button-primary w-full">
          {busy ? "Booking…" : "Book"}
        </button>
      </fieldset>

      {started && <p className="text-sm text-muted">Event has started.</p>}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}
