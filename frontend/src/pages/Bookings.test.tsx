import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Bookings } from "./Bookings";
import { ApiError } from "../lib/api";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../components/Auth", () => ({ useAuth: () => ({ request }) }));

const booking = {
  id: "booking-id",
  event_name: "Live music",
  event_code: "MUSIC",
  venue: "Town Hall",
  starts_at: "2099-06-15T18:00:00Z",
  tickets: 2,
  unit_price: "250.50",
  total_price: "501.00",
  status: "confirmed",
};

function open() {
  render(
    <MemoryRouter>
      <Bookings />
    </MemoryRouter>
  );
}

beforeEach(() => {
  request.mockReset().mockResolvedValue({ bookings: [booking] });
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => vi.useRealTimers());

it("shows booking details and prevents cancellation of past or cancelled bookings", async () => {
  request.mockResolvedValue({
    bookings: [
      booking,
      { ...booking, id: "past", starts_at: "2020-01-01T12:00:00Z" },
      { ...booking, id: "cancelled", status: "cancelled" },
    ],
  });
  open();

  expect(screen.getByRole("status")).toHaveTextContent("Loading bookings");
  await screen.findAllByText("Live music");
  expect(screen.getAllByText("Town Hall")).toHaveLength(3);
  expect(screen.getAllByText("2 tickets · ₹250.50 each")).toHaveLength(3);
  expect(screen.getAllByText("Total: ₹501.00")).toHaveLength(3);
  expect(screen.getByText("Reference: booking-id")).toBeInTheDocument();
  expect(screen.getByText("Cancelled")).toBeInTheDocument();
  expect(
    screen.getAllByRole("button", { name: "Cancel booking" })[1]
  ).toBeDisabled();
  expect(document.querySelector("time")).toHaveAttribute(
    "datetime",
    booking.starts_at
  );
  expect(request.mock.calls[0][0]).toBe("/bookings/me");
});

it("confirms cancellation, blocks duplicate requests and updates the booking", async () => {
  let finish!: (data: { status: string }) => void;
  request
    .mockReturnValueOnce(Promise.resolve({ bookings: [booking] }))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
  open();
  const button = await screen.findByRole("button", { name: "Cancel booking" });

  vi.mocked(window.confirm).mockReturnValueOnce(false);
  fireEvent.click(button);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  fireEvent.click(button);

  expect(window.confirm).toHaveBeenCalledWith(
    "Cancel your booking for Live music?"
  );
  expect(button).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith("/bookings/booking-id/cancel", {
    method: "POST",
  });
  await act(async () => {
    finish({ status: "cancelled" });
  });

  expect(screen.getByText("Cancelled")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Booking cancelled for Live music."
  );
  expect(
    screen.queryByRole("button", { name: "Cancel booking" })
  ).not.toBeInTheDocument();
  expect(screen.getByText("Total: ₹501.00")).toBeInTheDocument();
});

it("retries a failed load and shows an empty state", async () => {
  request
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue({ bookings: [] });
  open();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load bookings."
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No bookings yet.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Browse events" })).toHaveAttribute(
    "href",
    "/events"
  );
});

it.each([
  [
    new ApiError("Booking is already cancelled", 409),
    "Booking is already cancelled",
    3,
  ],
  [
    new Error("Offline"),
    "Could not confirm cancellation. Refresh bookings before trying again.",
    2,
  ],
])(
  "handles cancellation failure without repeating the cancellation: %s",
  async (error, message, calls) => {
    request
      .mockResolvedValueOnce({ bookings: [booking] })
      .mockRejectedValueOnce(error)
      .mockResolvedValue({ bookings: [{ ...booking, status: "cancelled" }] });
    open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel booking" })
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(calls));
    if (calls === 2)
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(
      request.mock.calls.filter(([, options]) => options?.method === "POST")
    ).toHaveLength(1);
  }
);

it("disables cancellation when the event starts while the page is open", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(booking.starts_at).getTime() - 1000);
  open();
  await act(async () => {});
  const button = screen.getByRole("button", { name: "Cancel booking" });
  expect(button).toBeEnabled();

  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(button).toBeDisabled();
  expect(screen.getByText("Event has started.")).toBeInTheDocument();
});
