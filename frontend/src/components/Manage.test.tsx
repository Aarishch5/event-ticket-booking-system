import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { Manage } from "./Manage";
import { ApiError } from "../lib/api";
import type { Event } from "../lib/event";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./Auth", () => ({ useAuth: () => ({ request }) }));

const event: Event = {
  id: "event-id",
  event_code: "MUSIC",
  name: "Live music",
  venue: "Town Hall",
  category: "concert",
  starts_at: "2099-06-15T18:00:00Z",
  ticket_price: "250.50",
  total_seats: 12,
  seats_available: 10,
};
const refresh = vi.fn();

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  request.mockReset().mockResolvedValue(event);
  refresh.mockReset();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

it("creates an event and prevents duplicate submits", async () => {
  let finish!: (data: Event) => void;
  request.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  render(<Manage refresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Create event" }));

  for (const [label, value] of Object.entries({
    "Event code": " MUSIC ",
    Name: " Live music ",
    Venue: "Town Hall",
    Category: "concert",
    "Start time (local)": "2099-06-15T18:00",
    "Price (₹)": "250.50",
    "Total seats": "12",
  }))
    change(label, value);

  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  const button = screen.getByRole("button", { name: "Saving…" });
  expect(button).toBeDisabled();
  fireEvent.click(button);

  expect(request).toHaveBeenCalledExactlyOnceWith("/events", {
    method: "POST",
    body: {
      event_code: "MUSIC",
      name: "Live music",
      venue: "Town Hall",
      category: "concert",
      starts_at: new Date("2099-06-15T18:00").toISOString(),
      ticket_price: 250.5,
      total_seats: 12,
    },
  });

  await act(async () => {
    finish(event);
  });
  expect(refresh).toHaveBeenCalledWith("Event created.");
  expect(
    screen.queryByRole("button", { name: "Save event" })
  ).not.toBeInTheDocument();
});

it("edits event details without changing capacity or the start time", async () => {
  render(<Manage event={event} refresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit event" }));

  expect(screen.getByLabelText("Name")).toHaveValue("Live music");
  expect(screen.queryByLabelText("Total seats")).not.toBeInTheDocument();
  change("Name", "Music night");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));

  await screen.findByRole("button", { name: "Edit event" });
  expect(request).toHaveBeenCalledWith("/events/event-id", {
    method: "PUT",
    body: {
      event_code: "MUSIC",
      name: "Music night",
      venue: "Town Hall",
      category: "concert",
      starts_at: event.starts_at.replace("Z", ".000Z"),
      ticket_price: 250.5,
    },
  });
  expect(refresh).toHaveBeenCalledWith("Event updated.");
});

it("rejects invalid seat counts and adds seats", async () => {
  render(<Manage event={event} refresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Add seats" }));
  const input = screen.getByLabelText("Seats to add");

  for (const value of ["0", "1.5", "2147483647"]) {
    change("Seats to add", value);
    fireEvent.click(screen.getByRole("button", { name: "Add seats" }));
    expect(input).toBeInvalid();
  }
  expect(request).not.toHaveBeenCalled();

  change("Seats to add", "5");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Add seats" }));
  });

  expect(request).toHaveBeenCalledWith("/events/event-id/add-seats", {
    method: "POST",
    body: { seats: 5 },
  });
  expect(refresh).toHaveBeenCalledWith("Seats added.");
});

it("confirms deletion and shows the server reason when deletion is blocked", async () => {
  request.mockRejectedValueOnce(
    new ApiError("Cannot delete an event with confirmed bookings", 409)
  );
  render(<Manage event={event} refresh={refresh} />);
  const button = screen.getByRole("button", { name: "Delete event" });

  vi.mocked(window.confirm).mockReturnValueOnce(false);
  fireEvent.click(button);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(button);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Cannot delete an event with confirmed bookings"
  );
  expect(refresh).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(button);
  });

  expect(window.confirm).toHaveBeenCalledWith("Delete Live music?");
  expect(request).toHaveBeenLastCalledWith("/events/event-id", {
    method: "DELETE",
    body: undefined,
  });
  expect(refresh).toHaveBeenCalledWith("Event deleted.");
});

it("blocks past dates and shows backend validation errors without clearing the form", async () => {
  request.mockRejectedValue(
    new ApiError("Validation failed", 400, [
      { field: "event_code", message: "Event code is already in use" },
    ])
  );
  render(<Manage event={event} refresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit event" }));

  change("Start time (local)", "2020-01-01T12:00");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Event must start in the future."
  );
  expect(request).not.toHaveBeenCalled();

  change("Start time (local)", "2099-06-15T18:00");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  });

  expect(screen.getByRole("alert")).toHaveTextContent(
    "Event code is already in use"
  );
  expect(screen.getByLabelText("Name")).toHaveValue("Live music");
  expect(screen.getByRole("button", { name: "Save event" })).toBeEnabled();
});

it("handles a network error without retrying the change automatically", async () => {
  request.mockRejectedValue(new Error("Offline"));
  render(<Manage event={event} refresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete event" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not confirm the change. Refresh events before trying again."
  );
  expect(request).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
});
