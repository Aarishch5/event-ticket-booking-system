import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Events } from "./Events";
import { ApiError } from "../lib/api";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../components/Auth", () => ({ useAuth: () => ({ request }) }));

const event = {
  id: "event-id",
  event_code: "MUSIC",
  name: "Live music",
  venue: "Town Hall",
  category: "concert",
  starts_at: "2099-06-15T18:00:00Z",
  ticket_price: "250.50",
  seats_available: 12,
};

function open(path = "/events") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Events />
    </MemoryRouter>
  );
}

function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  request.mockReset().mockResolvedValue({ events: [] });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("events", () => {
  it("shows loading, event details and sold-out status", async () => {
    request.mockResolvedValue({
      events: [
        event,
        { ...event, id: "sold", name: "Theatre night", seats_available: 0 },
      ],
    });
    open();

    expect(screen.getByRole("status")).toHaveTextContent("Loading events…");
    expect(
      await screen.findByRole("heading", { name: "Live music" })
    ).toBeInTheDocument();
    expect(screen.getAllByText("Town Hall")).toHaveLength(2);
    expect(screen.getAllByText("concert")).toHaveLength(2);
    expect(screen.getAllByText("₹250.50")).toHaveLength(2);
    expect(screen.getByText("12 seats available")).toBeInTheDocument();
    expect(screen.getByText("Sold out")).toBeInTheDocument();
    expect(document.querySelector("time")).toHaveAttribute(
      "datetime",
      event.starts_at
    );
    expect(request.mock.calls[0][0]).toBe("/events?page=1&limit=6");
  });

  it("sends every filter and clears them on reset", async () => {
    open();
    await screen.findByText("No events found.");

    change("Event name", " Music ");
    change("Venue", "Town Hall");
    change("Category", "concert");
    change("From date (UTC)", "2099-06-01");
    change("To date (UTC)", "2099-06-30");
    change("Min price (₹)", "0");
    change("Max price (₹)", "500");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    const query = new URL(request.mock.calls[1][0], "http://localhost");
    expect(query.pathname).toBe("/events/search");
    expect(Object.fromEntries(query.searchParams)).toEqual({
      name: "Music",
      venue: "Town Hall",
      category: "concert",
      date_from: "2099-06-01",
      date_to: "2099-06-30",
      min_price: "0",
      max_price: "500",
      page: "1",
      limit: "6",
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(request.mock.calls[2][0]).toBe("/events?page=1&limit=6");
    expect(screen.getByLabelText("Event name")).toHaveValue("");
  });

  it.each([
    [
      "From date (UTC)",
      "2099-06-30",
      "To date (UTC)",
      "2099-06-01",
      "End date must be on or after start date.",
    ],
    [
      "Min price (₹)",
      "100",
      "Max price (₹)",
      "50",
      "Maximum price must be at least the minimum price.",
    ],
  ])(
    "rejects an invalid range for %s",
    async (first, low, last, high, message) => {
      open();
      await screen.findByText("No events found.");

      change(first, low);
      change(last, high);
      fireEvent.click(screen.getByRole("button", { name: "Search" }));

      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(request).toHaveBeenCalledTimes(1);
    }
  );

  it("restores URL filters and keeps them when changing pages", async () => {
    request.mockResolvedValueOnce({
      events: Array.from({ length: 6 }, (_, id) => ({
        ...event,
        id: String(id),
      })),
    });
    open("/events?category=concert");
    await screen.findAllByText("Live music");

    expect(screen.getByLabelText("Category")).toHaveValue("concert");
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await screen.findByText("No events found.");
    expect(request.mock.calls[1][0]).toBe(
      "/events/search?category=concert&page=2&limit=6"
    );
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
  });

  it("ignores an older request after the filters change", async () => {
    let finish!: (data: { events: (typeof event)[] }) => void;
    request.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    open();

    change("Event name", "No match");
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("No events found.");

    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => {
      finish({ events: [event] });
    });

    expect(screen.queryByText("Live music")).not.toBeInTheDocument();
  });

  it.each(["success", "conflict", "refresh error"])(
    "refreshes seats after booking: %s",
    async (result) => {
      request.mockResolvedValueOnce({ events: [event] });

      if (result === "conflict")
        request.mockRejectedValueOnce(
          new ApiError("Not enough seats available", 409)
        );
      else
        request.mockResolvedValueOnce({
          id: "booking-id",
          tickets: 2,
          total_price: "501.00",
        });

      if (result === "refresh error")
        request.mockRejectedValueOnce(new Error("Offline"));
      else
        request.mockResolvedValueOnce({
          events: [
            { ...event, seats_available: result === "conflict" ? 0 : 10 },
          ],
        });

      open("/events?category=concert");
      await screen.findByText("Live music");
      change("Tickets for Live music", "2");
      fireEvent.click(screen.getByRole("button", { name: "Book" }));

      const message =
        result === "conflict"
          ? "Not enough seats available"
          : "Booked 2 tickets for Live music. Total: ₹501.00. Reference: booking-id.";
      expect(await screen.findByText(message)).toBeInTheDocument();
      await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
      expect(request.mock.calls[2][0]).toBe(
        "/events/search?category=concert&page=1&limit=6"
      );

      if (result === "refresh error") {
        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Could not load events."
        );
        fireEvent.click(screen.getByRole("button", { name: "Retry" }));
        expect(await screen.findByText("No events found.")).toBeInTheDocument();
      } else {
        expect(
          await screen.findByText(
            result === "conflict" ? "Sold out" : "10 seats available"
          )
        ).toBeInTheDocument();
      }
    }
  );
});
