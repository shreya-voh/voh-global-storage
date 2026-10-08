/**
 * The one way the browser talks to the API. It calls our own server at /api/gs/..., which adds the secret
 * session token. The browser never holds that token.
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface Options {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

function leaveToLogin(): never {
  if (typeof window !== "undefined") window.location.href = "/login?error=expired";
  throw new ApiError(401, "Please sign in again", "UNAUTHORIZED");
}

/** Calls the API and returns the `data` part of the answer. Throws ApiError with a readable message. */
export async function gs<T>(path: string, opts: Options = {}): Promise<T> {
  const res = await fetch(`/api/gs${path}`, {
    method: opts.method ?? "GET",
    headers: opts.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
    cache: "no-store",
  });
  if (res.status === 401) leaveToLogin();
  const json = (await res.json().catch(() => ({}))) as { data?: T; error?: { message?: string; code?: string } };
  if (!res.ok) throw new ApiError(res.status, json.error?.message ?? `The request failed (${res.status})`, json.error?.code);
  return json.data as T;
}

/** For plain-text answers such as the CSV report. */
export async function gsText(path: string): Promise<string> {
  const res = await fetch(`/api/gs${path}`, { cache: "no-store" });
  if (res.status === 401) leaveToLogin();
  if (!res.ok) {
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new ApiError(res.status, json.error?.message ?? `The request failed (${res.status})`);
  }
  return res.text();
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : "Something went wrong");

/** Builds "?a=1&b=2" and skips empty values. */
export function query(params: Record<string, string | number | undefined | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}
