import { useState, type FormEvent } from "react";

import { useAuth } from "./Auth";
import { ApiError } from "../lib/api";
import type { Event } from "../lib/event";

const fields = [
  ["event_code", "Event code", "text", 50],
  ["name", "Name", "text", 200],
  ["venue", "Venue", "text", 255],
  ["category", "Category", "text", 100],
  ["starts_at", "Start time (local)", "datetime-local", 0],
  ["ticket_price", "Price (₹)", "number", 9999999999.99],
  ["total_seats", "Total seats", "number", 2147483647],
] as const;

type Props = {
  event?: Event;
  refresh: (message: string, error?: boolean) => void;
};

function localDate(value: string) {
  const date = new Date(value);

  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}

export function Manage({ event, refresh }: Props) {
  const { request } = useAuth();

  const [form, setForm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const path = event ? `/events/${event.id}` : "/events";
  const values = {
    ...event,
    starts_at: event ? localDate(event.starts_at) : "",
    seats: "",
  };
  const inputs =
    form === "seats"
      ? [
          [
            "seats",
            "Seats to add",
            "number",
            2147483647 - (event?.total_seats ?? 0),
          ] as const,
        ]
      : fields.filter(([name]) => !event || name !== "total_seats");

  async function send(
    path: string,
    method: string,
    body: unknown,
    message: string
  ) {
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      await request(path, { method, body });

      setForm("");
      refresh(message);
    } catch (error) {
      setError(
        error instanceof ApiError
          ? [error.message, ...error.errors.map((item) => item.message)].join(
              " "
            )
          : "Could not confirm the change. Refresh events before trying again."
      );
    } finally {
      setBusy(false);
    }
  }

  function save(submit: FormEvent<HTMLFormElement>) {
    submit.preventDefault();
    if (busy || !submit.currentTarget.reportValidity()) return;

    const data = Object.fromEntries(
      [...new FormData(submit.currentTarget)].map(([name, value]) => [
        name,
        String(value).trim(),
      ])
    );

    if (form === "seats")
      return send(
        `${path}/add-seats`,
        "POST",
        { seats: Number(data.seats) },
        "Seats added."
      );

    const date = new Date(String(data.starts_at));

    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
      return setError("Event must start in the future.");
    }

    const body = {
      ...data,
      starts_at: date.toISOString(),
      ticket_price: Number(data.ticket_price),
      ...(!event && { total_seats: Number(data.total_seats) }),
    };

    send(
      path,
      event ? "PUT" : "POST",
      body,
      event ? "Event updated." : "Event created."
    );
  }

  function remove() {
    if (event && !busy && window.confirm(`Delete ${event.name}?`)) {
      send(path, "DELETE", undefined, "Event deleted.");
    }
  }

  return (
    <section className="space-y-4">
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          className="button-secondary"
          disabled={busy}
          onClick={() => {
            setForm(form ? "" : "event");
            setError("");
          }}
        >
          {form ? "Close form" : event ? "Edit event" : "Create event"}
        </button>

        {event && !form && (
          <button
            className="button-secondary"
            disabled={busy || event.total_seats === 2147483647}
            onClick={() => {
              setForm("seats");
              setError("");
            }}
          >
            Add seats
          </button>
        )}
        {event && (
          <button className="button-secondary" disabled={busy} onClick={remove}>
            Delete event
          </button>
        )}
      </div>

      {form && (
        <form onSubmit={save}>
          <fieldset
            disabled={busy}
            className="space-y-4 rounded-xl border border-line bg-white p-4"
          >
            {inputs.map(([name, label, type, max]) => (
              <label key={name} className="block text-sm font-medium">
                {label}

                <input
                  name={name}
                  type={type}
                  required
                  pattern={type === "text" ? ".*\\S.*" : undefined}
                  defaultValue={values[name] ?? ""}
                  min={
                    type === "number" ? (name === "seats" ? 1 : 0) : undefined
                  }
                  max={type === "number" ? max : undefined}
                  maxLength={type === "text" ? max : undefined}
                  step={name === "ticket_price" ? "0.01" : 1}
                  className="mt-2 w-full rounded-lg border border-line px-3 py-2 text-base"
                />
              </label>
            ))}

            <button className="button-primary">
              {busy ? "Saving…" : form === "seats" ? "Add seats" : "Save event"}
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
