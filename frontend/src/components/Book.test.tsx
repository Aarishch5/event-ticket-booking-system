import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Book } from "./Book";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("./Auth", () => ({ useAuth: () => ({ request }) }));

const event = {
  id: "event-id",
  name: "Live music",
  starts_at: "2099-06-15T18:00:00Z",
  ticket_price: "250.50",
  seats_available: 12,
};
const refresh = vi.fn();

beforeEach(() => {
  request.mockReset();
  refresh.mockReset();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => vi.useRealTimers());

describe("booking", () => {
  it("confirms the quantity, prevents duplicate submits and shows the saved total", async () => {
    let finish!: (data: unknown) => void;
    request.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    render(<Book event={event} refresh={refresh} />);
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "2" },
    });

    vi.mocked(window.confirm).mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    expect(request).not.toHaveBeenCalled();
    expect(window.confirm).toHaveBeenCalledWith(
      "Book 2 tickets for Live music?\nEstimated total: ₹501.00"
    );

    fireEvent.click(screen.getByRole("button", { name: "Book" }));
    const button = screen.getByRole("button", { name: "Booking…" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("/events/event-id/book", {
      method: "POST",
      body: { tickets: 2 },
    });

    await act(async () => {
      finish({ id: "booking-id", tickets: 2, total_price: "520.00" });
    });

    expect(refresh).toHaveBeenCalledWith(
      "Booked 2 tickets for Live music. Total: ₹520.00. Reference: booking-id."
    );
  });

  it.each(["1.5", "13"])("rejects invalid quantity %s", (value) => {
    render(<Book event={event} refresh={refresh} />);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Book" }));

    expect(screen.getByRole("spinbutton")).toBeInvalid();
    expect(request).not.toHaveBeenCalled();
  });

  it("disables sold-out events", () => {
    render(<Book event={{ ...event, seats_available: 0 }} refresh={refresh} />);

    expect(screen.getByRole("button", { name: "Book" })).toBeDisabled();
  });

  it("disables booking when the event starts", () => {
    vi.useFakeTimers();
    render(
      <Book
        event={{
          ...event,
          starts_at: new Date(Date.now() + 1000).toISOString(),
        }}
        refresh={refresh}
      />
    );

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.getByRole("button", { name: "Book" })).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });

  it("shows a network error without retrying the booking", async () => {
    request.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<Book event={event} refresh={refresh} />);
    fireEvent.click(screen.getByRole("button", { name: "Book" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm booking."
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
});
