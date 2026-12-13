import { useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";

import { useAuth } from "../components/Auth";
import { Book } from "../components/Book";
import { Manage } from "../components/Manage";
import { ApiError } from "../lib/api";
import { money } from "../lib/money";
import type { Event } from "../lib/event";

const fields = [
  ["name", "Event name", "text"],
  ["venue", "Venue", "text"],
  ["category", "Category", "text"],
  ["date_from", "From date (UTC)", "date"],
  ["date_to", "To date (UTC)", "date"],
  ["min_price", "Min price (₹)", "number"],
  ["max_price", "Max price (₹)", "number"],
];

export function Events({ admin = false }: { admin?: boolean }) {
  const { request } = useAuth();
  const [params, setParams] = useSearchParams();

  const [events, setEvents] = useState<Event[] | null>(null);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [retry, setRetry] = useState(0);
  const [note, setNote] = useState({ message: "", error: false });

  const number = Number(params.get("page") || 1);
  const page =
    Number.isInteger(number) && number > 0 && number <= 2147483647 ? number : 1;
  const query = new URLSearchParams();

  for (const [name] of fields) {
    const value = params.get(name)?.trim();
    if (value) query.set(name, value);
  }

  const path = query.size ? "/events/search" : "/events";
  query.set("page", String(page));
  query.set("limit", "6");
  const url = `${path}?${query}`;

  useEffect(() => {
    const controller = new AbortController();

    setEvents(null);
    setError("");

    request<{ events: Event[] }>(url, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setEvents(data.events);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setError(
            error instanceof ApiError
              ? error.message
              : "Could not load events. Please try again."
          );
        }
      });

    return () => controller.abort();
  }, [url, retry, request]);

  function update(query = new URLSearchParams()) {
    setFormError("");

    if (query.toString() === params.toString()) setRetry(retry + 1);
    else setParams(query);
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();

    for (const [name, value] of new FormData(event.currentTarget)) {
      if (String(value).trim()) query.set(name, String(value).trim());
    }

    const from = query.get("date_from");
    const to = query.get("date_to");
    const min = query.get("min_price");
    const max = query.get("max_price");

    if (from && to && from > to)
      return setFormError("End date must be on or after start date.");
    if (min && max && Number(min) > Number(max))
      return setFormError("Maximum price must be at least the minimum price.");

    update(query);
  }

  function move(page: number) {
    const query = new URLSearchParams(params);
    query.set("page", String(page));
    update(query);
  }

  function refresh(message: string, error = false) {
    setNote({ message, error });
    setRetry((retry) => retry + 1);
  }

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">
          {admin ? "Manage events" : "Upcoming events"}
        </h1>

        <button
          className="button-secondary"
          disabled={!events && !error}
          onClick={() => setRetry(retry + 1)}
        >
          {error ? "Retry" : "Refresh"}
        </button>
      </div>

      {admin && (
        <div className="mb-6">
          <Manage refresh={refresh} />
        </div>
      )}

      <form
        key={params.toString()}
        onSubmit={search}
        className="mb-8 space-y-4 rounded-xl border border-line bg-white p-5"
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {fields.map(([name, label, type]) => (
            <label key={name} className="space-y-2 text-sm font-medium">
              <span className="block">{label}</span>
              <input
                name={name}
                type={type}
                defaultValue={params.get(name) || ""}
                min={type === "number" ? 0 : undefined}
                max={type === "number" ? 9999999999.99 : undefined}
                step={type === "number" ? "0.01" : undefined}
                list={name === "category" ? "categories" : undefined}
                className="w-full rounded-lg border border-line px-3 py-2 text-base"
              />
            </label>
          ))}
        </div>

        <datalist id="categories">
          {["concert", "conference", "sports", "theatre"].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>

        {formError && (
          <p role="alert" className="text-red-700">
            {formError}
          </p>
        )}

        <div className="flex gap-3">
          <button className="button-primary">Search</button>
          <button
            type="button"
            className="button-secondary"
            onClick={(event) => {
              event.currentTarget.form?.reset();
              update();
            }}
          >
            Clear
          </button>
        </div>
      </form>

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

      {!events && !error && <p role="status">Loading events…</p>}

      {events?.length === 0 && <p role="status">No events found.</p>}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {events?.map((event) => (
          <article
            key={event.id}
            className="space-y-3 rounded-xl border border-line bg-white p-5"
          >
            <p className="text-sm text-muted">{event.category}</p>
            <h2 className="text-xl font-semibold">{event.name}</h2>
            <p>{event.venue}</p>
            <time dateTime={event.starts_at} className="block text-muted">
              {new Date(event.starts_at).toLocaleString()}
            </time>
            <p className="text-lg font-semibold">{money(event.ticket_price)}</p>
            <p>
              {event.seats_available
                ? `${event.seats_available} seats available`
                : "Sold out"}
            </p>
            <p className="text-sm text-muted">{event.event_code}</p>
            {admin ? (
              <Manage event={event} refresh={refresh} />
            ) : (
              <Book event={event} refresh={refresh} />
            )}
          </article>
        ))}
      </div>

      <nav
        aria-label="Event pages"
        className="mt-8 flex items-center justify-between gap-3"
      >
        <button
          className="button-secondary"
          disabled={page === 1 || !events}
          onClick={() => move(page - 1)}
        >
          Previous
        </button>
        <span aria-live="polite">Page {page}</span>
        <button
          className="button-secondary"
          disabled={events?.length !== 6 || page === 2147483647}
          onClick={() => move(page + 1)}
        >
          Next
        </button>
      </nav>
    </>
  );
}
