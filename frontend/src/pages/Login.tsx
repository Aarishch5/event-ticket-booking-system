import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router";

import { useAuth, type Session } from "../components/Auth";
import { api, ApiError } from "../lib/api";

export function Login({ register = false }: { register?: boolean }) {
  const { user, login, message } = useAuth();
  const location = useLocation();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  const title = register ? "Create account" : "Log in";
  const from = location.state?.from;
  const next =
    typeof from === "string" && /^\/(events|bookings|admin)(\?|$)/.test(from)
      ? from
      : "/events";
  const fields = register
    ? ["name", "email", "password"]
    : ["email", "password"];
  const error = errors.form || message;

  useEffect(() => () => request.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (busy) return;

    const body = Object.fromEntries(new FormData(event.currentTarget));

    setErrors({});
    setBusy(true);

    const controller = new AbortController();
    request.current = controller;

    try {
      const data = await api<Session>(
        register ? "/auth/register" : "/auth/login",
        {
          method: "POST",
          body,
          signal: controller.signal,
        }
      );

      if (!controller.signal.aborted) login(data);
    } catch (error) {
      if (controller.signal.aborted) return;

      setErrors(
        error instanceof ApiError
          ? {
              ...Object.fromEntries(
                error.errors.map(({ field, message }) => [field, message])
              ),
              form: error.message,
            }
          : { form: "Cannot reach the server. Please try again." }
      );
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (user) return <Navigate to={next} replace />;

  return (
    <section className="mx-auto max-w-md rounded-2xl border border-line bg-white p-6 sm:p-8">
      <h1 className="mb-6 text-3xl font-bold">{title}</h1>

      {error && (
        <p role="alert" className="mb-5 text-red-700">
          {error}
        </p>
      )}

      <form onSubmit={submit}>
        <fieldset disabled={busy} className="space-y-5">
          {fields.map((field) => (
            <div key={field}>
              <label htmlFor={field} className="mb-2 block font-medium">
                {field[0].toUpperCase() + field.slice(1)}
              </label>

              <input
                id={field}
                name={field}
                type={field === "name" ? "text" : field}
                required
                pattern={field === "name" ? ".*\\S.*" : undefined}
                autoComplete={
                  field === "password"
                    ? register
                      ? "new-password"
                      : "current-password"
                    : field
                }
                minLength={field === "password" && register ? 8 : undefined}
                maxLength={
                  field === "name" ? 100 : field === "email" ? 255 : undefined
                }
                aria-invalid={Boolean(errors[field])}
                aria-describedby={
                  errors[field]
                    ? `${field}-error`
                    : field === "password" && register
                    ? "password-help"
                    : undefined
                }
                className="w-full rounded-lg border border-line px-3 py-3"
              />

              {errors[field] && (
                <p id={`${field}-error`} className="mt-2 text-sm text-red-700">
                  {errors[field]}
                </p>
              )}
            </div>
          ))}

          {register && (
            <p id="password-help" className="text-sm text-muted">
              Use 8+ characters with uppercase, lowercase, a number and a
              symbol.
            </p>
          )}

          <button type="submit" className="button-primary w-full">
            {busy ? "Please wait…" : title}
          </button>
        </fieldset>
      </form>

      <p className="mt-6 text-sm text-muted">
        {register ? "Already registered? " : "New here? "}
        <Link
          to={register ? "/login" : "/register"}
          state={location.state}
          className="font-semibold text-ink underline"
        >
          {register ? "Log in" : "Create account"}
        </Link>
      </p>
    </section>
  );
}
