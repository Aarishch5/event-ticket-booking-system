export type FieldError = {
  field: string;
  message: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly errors: FieldError[] = []
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type Options = Omit<RequestInit, "body"> & {
  body?: unknown;
  token?: string;
};

export function createApi(baseUrl: string) {
  return async <Data = unknown>(
    path: string,
    options: Options = {}
  ): Promise<Data> => {
    const { body, token, ...settings } = options;
    const headers = new Headers(settings.headers);

    headers.set("Accept", "application/json");

    if (body !== undefined) headers.set("Content-Type", "application/json");

    if (token) headers.set("Authorization", `Bearer ${token}`);

    const response = await fetch(
      `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`,
      {
        ...settings,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      }
    );

    if (response.status === 204) return undefined as Data;

    const text = await response.text();
    let data: unknown;

    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      if (response.ok)
        throw new ApiError(
          "The server returned an invalid response.",
          response.status
        );
    }

    if (!response.ok) {
      const errorData =
        data && typeof data === "object"
          ? (data as Record<string, unknown>)
          : {};

      const errors = Array.isArray(errorData.errors)
        ? errorData.errors.filter(
            (error): error is FieldError =>
              error !== null &&
              typeof error === "object" &&
              typeof error.field === "string" &&
              typeof error.message === "string"
          )
        : [];

      throw new ApiError(
        typeof errorData.message === "string"
          ? errorData.message
          : `Request failed (${response.status}). Please try again.`,
        response.status,
        errors
      );
    }

    return data as Data;
  };
}

export const api = createApi(import.meta.env.VITE_API_BASE_URL || "/api");
