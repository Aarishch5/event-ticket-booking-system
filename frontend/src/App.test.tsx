import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { Auth, useAuth } from "./components/Auth";

function session(role = "user", seconds = 3600) {
  const claims = {
    user_id: "user-id",
    role,
    exp: Math.floor(Date.now() / 1000) + seconds,
  };

  return {
    token: `header.${btoa(JSON.stringify(claims))}.signature`,
    user: { id: "user-id", name: "Sam", email: "sam@example.com", role },
  };
}

function open(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );
}

function send(name = "Log in") {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: "sam@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Password"), {
    target: { value: "Password1!" },
  });

  fireEvent.click(screen.getByRole("button", { name }));
}

function reply(data: unknown, status = 200) {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data, { status }))
    .mockImplementation(async () =>
      Response.json({ events: [], bookings: [] })
    );

  vi.stubGlobal("fetch", mock);

  return mock;
}

function Check() {
  const { user, message, request } = useAuth();

  return (
    <>
      <p>{user ? user.name : "Signed out"}</p>
      <p>{message}</p>
      <button onClick={() => request("/events").catch(() => {})}>
        Load events
      </button>
    </>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ events: [], bookings: [] })
      )
  );
});

afterEach(() => vi.useRealTimers());

it("books tickets, cancels them and refreshes availability across pages", async () => {
  const data = session();
  const event = {
    id: "event-id",
    event_code: "MUSIC",
    name: "Live music",
    venue: "Town Hall",
    category: "concert",
    starts_at: "2099-06-15T18:00:00Z",
    ticket_price: "250.50",
    total_seats: 12,
    seats_available: 12,
  };
  const booking = {
    ...event,
    id: "booking-id",
    event_name: event.name,
    tickets: 2,
    unit_price: event.ticket_price,
    total_price: "501.00",
    status: "confirmed",
  };

  vi.spyOn(window, "confirm").mockReturnValue(true);
  const mock =
    vi.fn<(url: string, options: RequestInit) => Promise<Response>>();

  for (const body of [
    data,
    { events: [event] },
    { events: [event] },
    booking,
    { events: [{ ...event, seats_available: 10 }] },
    { bookings: [booking] },
    { ...booking, status: "cancelled" },
    { events: [event] },
  ])
    mock.mockResolvedValueOnce(Response.json(body));

  vi.stubGlobal("fetch", mock);
  open("/events?category=concert");
  send();

  await screen.findByText("12 seats available");
  expect(document.title).toBe("Upcoming events | Evently");
  expect(screen.getByRole("main")).toHaveFocus();

  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("12 seats available");
  expect(mock).toHaveBeenLastCalledWith(
    "/api/events/search?category=concert&page=1&limit=6",
    expect.anything()
  );

  fireEvent.change(screen.getByLabelText("Tickets for Live music"), {
    target: { value: "2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Book" }));
  await screen.findByText("10 seats available");
  expect(screen.getByRole("status")).toHaveTextContent("Booked 2 tickets");

  fireEvent.click(screen.getByRole("link", { name: "My bookings" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Cancel booking" })
  );
  await screen.findByText("Cancelled");
  expect(document.title).toBe("My bookings | Evently");

  fireEvent.click(screen.getByRole("link", { name: "Events" }));
  await screen.findByText("12 seats available");
  expect(
    mock.mock.calls
      .filter(([, options]) => options.method === "POST")
      .map(([url]) => url)
  ).toEqual([
    "/api/auth/login",
    "/api/events/event-id/book",
    "/api/bookings/booking-id/cancel",
  ]);
});

describe("authentication", () => {
  it("asks visitors to log in before viewing events", async () => {
    const user = userEvent.setup();
    open();

    await user.click(screen.getByRole("link", { name: "Explore events" }));

    expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
  });

  it.each([
    ["Log in", "/bookings", "/api/auth/login", "My bookings"],
    ["Create account", "/register", "/api/auth/register", "Upcoming events"],
  ])(
    "%s saves the session and supports logout",
    async (action, path, url, title) => {
      const data = session();
      const mock = reply(data);
      const register = action === "Create account";
      open(path);

      if (register)
        fireEvent.change(screen.getByLabelText("Name"), {
          target: { value: " Sam " },
        });
      send(action);

      expect(
        await screen.findByRole("heading", { name: title })
      ).toBeInTheDocument();
      expect(mock.mock.calls[0][0]).toBe(url);
      expect(JSON.parse(mock.mock.calls[0][1].body)).toEqual({
        ...(register ? { name: " Sam " } : {}),
        email: "sam@example.com",
        password: "Password1!",
      });
      expect(JSON.parse(sessionStorage.getItem("session")!).token).toBe(
        data.token
      );

      fireEvent.click(screen.getByRole("button", { name: "Log out" }));

      expect(
        screen.getByRole("heading", { name: "Log in" })
      ).toBeInTheDocument();
      expect(sessionStorage.getItem("session")).toBeNull();
    }
  );

  it.each([
    [false, "Invalid email or password"],
    [true, "Cannot reach the server. Please try again."],
  ])(
    "shows sign-in errors and allows retrying (network: %s)",
    async (network, message) => {
      if (network)
        vi.stubGlobal(
          "fetch",
          vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
        );
      else reply({ message }, 401);

      open("/login");
      send();

      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(sessionStorage.getItem("session")).toBeNull();
      expect(screen.getByRole("button", { name: "Log in" })).toBeEnabled();
    }
  );

  it("shows field errors returned by the backend", async () => {
    reply(
      {
        message: "Validation failed",
        errors: [
          {
            field: "password",
            message: "Password must contain an uppercase letter",
          },
        ],
      },
      400
    );
    open("/register");

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Sam" },
    });
    send("Create account");

    expect(
      await screen.findByText("Password must contain an uppercase letter")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "aria-invalid",
      "true"
    );
  });

  it.each(["   "])("blocks an empty or blank name: %j", (name) => {
    const mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    open("/register");

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: name },
    });
    send("Create account");

    expect(screen.getByLabelText("Name")).toBeInvalid();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("keeps the user signed in after a reload", async () => {
    sessionStorage.setItem("session", JSON.stringify(session()));
    open("/events");

    expect(
      screen.getByRole("heading", { name: "Upcoming events" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Log out" })).toBeInTheDocument();
    await screen.findByText("No events found.");
  });

  it("sends the token and signs out when the server rejects it", async () => {
    const data = session();
    sessionStorage.setItem("session", JSON.stringify(data));
    const mockFetch = reply({ message: "Invalid or expired token" }, 401);
    render(
      <Auth>
        <Check />
      </Auth>
    );

    fireEvent.click(screen.getByRole("button", { name: "Load events" }));

    expect(await screen.findByText("Signed out")).toBeInTheDocument();
    expect(mockFetch.mock.calls[0][1].headers.get("Authorization")).toBe(
      `Bearer ${data.token}`
    );
    expect(
      screen.getByText("Your session has expired. Please log in again.")
    ).toBeInTheDocument();
    expect(sessionStorage.getItem("session")).toBeNull();
  });

  it("prevents repeated submits and cancels sign-in when leaving the form", async () => {
    let finish!: (response: Response) => void;
    const mockFetch = vi.fn().mockReturnValue(
      new Promise<Response>((resolve) => {
        finish = resolve;
      })
    );
    vi.stubGlobal("fetch", mockFetch);
    open("/login");

    send();
    const button = screen.getByRole("button", { name: "Please wait…" });
    expect(button).toBeDisabled();

    fireEvent.click(button);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("link", { name: "Evently" }));
    expect(mockFetch.mock.calls[0][1].signal.aborted).toBe(true);

    await act(async () => {
      finish(Response.json(session()));
    });

    expect(
      screen.getByRole("heading", { name: "Find your next event" })
    ).toBeInTheDocument();
    expect(sessionStorage.getItem("session")).toBeNull();
  });

  it.each(["broken json", JSON.stringify(session("user", -1))])(
    "ignores an invalid or expired saved session",
    (value) => {
      sessionStorage.setItem("session", value);
      open("/events");

      expect(
        screen.getByRole("heading", { name: "Log in" })
      ).toBeInTheDocument();
      expect(sessionStorage.getItem("session")).toBeNull();
    }
  );

  it("logs out when the token expires", () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));
    sessionStorage.setItem("session", JSON.stringify(session("user", 2)));
    open("/events");

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.getByRole("heading", { name: "Log in" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your session has expired. Please log in again."
    );
    expect(sessionStorage.getItem("session")).toBeNull();
  });

  it.each([
    ["user", "Access denied"],
    ["admin", "Manage events"],
  ])("checks admin access for %s", async (role, title) => {
    sessionStorage.setItem("session", JSON.stringify(session(role)));
    open("/admin");

    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(Boolean(screen.queryByRole("link", { name: "Admin" }))).toBe(
      role === "admin"
    );

    if (role === "admin") {
      await screen.findByText("No events found.");
      expect(
        screen.getByRole("button", { name: "Create event" })
      ).toBeInTheDocument();
    } else expect(fetch).not.toHaveBeenCalled();
  });
});
