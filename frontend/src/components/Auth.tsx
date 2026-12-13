import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { api, ApiError, type Options } from "../lib/api";

export type Session = {
  token: string;
  user: { id: string; name: string; email: string; role: "user" | "admin" };
};

function expires(token: string) {
  try {
    const data = JSON.parse(
      atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))
    );

    return typeof data.exp === "number" && Number.isFinite(data.exp)
      ? data.exp * 1000
      : 0;
  } catch {
    return 0;
  }
}

function load(): Session | null {
  try {
    const data = JSON.parse(sessionStorage.getItem("session") || "null");

    if (
      data &&
      expires(data.token) > Date.now() &&
      typeof data.user?.id === "string" &&
      typeof data.user.name === "string" &&
      typeof data.user.email === "string" &&
      ["user", "admin"].includes(data.user.role)
    ) {
      return data;
    }
  } catch {
    // Ignore unreadable saved sessions.
  }

  return null;
}

function useSession() {
  const [session, setSession] = useState(load);
  const [message, setMessage] = useState("");

  const save = useCallback((data: Session | null, message = "") => {
    if (data && expires(data.token) <= Date.now())
      throw new Error("Invalid session");

    setSession(data);
    setMessage(message);
  }, []);

  useEffect(() => {
    try {
      if (session) sessionStorage.setItem("session", JSON.stringify(session));
      else sessionStorage.removeItem("session");
    } catch {
      // Sign-in still works if browser storage is unavailable.
    }

    if (!session) return;

    const check = () => {
      if (expires(session.token) <= Date.now())
        save(null, "Your session has expired. Please log in again.");
    };

    const timer = window.setTimeout(
      check,
      Math.max(0, expires(session.token) - Date.now())
    );
    window.addEventListener("focus", check);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", check);
    };
  }, [session, save]);

  const request = useCallback(
    async <Data,>(path: string, options: Options = {}) => {
      try {
        return await api<Data>(path, { ...options, token: session?.token });
      } catch (error) {
        if (session && error instanceof ApiError && error.status === 401) {
          save(null, "Your session has expired. Please log in again.");
        }

        throw error;
      }
    },
    [session, save]
  );

  return {
    user: session?.user ?? null,
    message,
    login: save,
    logout: () => save(null),
    request,
  };
}

const Context = createContext<ReturnType<typeof useSession> | null>(null);

export function Auth({ children }: { children: ReactNode }) {
  return <Context.Provider value={useSession()}>{children}</Context.Provider>;
}

export function useAuth() {
  const auth = useContext(Context);

  if (!auth) throw new Error("useAuth must be used inside Auth");

  return auth;
}
