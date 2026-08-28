import "server-only";
import { cookies, headers } from "next/headers";
import { getServerApiBaseUrl } from "@/lib/api/base-url";

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headerStore = await headers();
  const cookieStore = await cookies();

  //* Middleware injects the just-refreshed access token here when the cookie
  //* the browser holds is stale — see proxy.ts. The browser won't see the
  //* rotated cookie until this response reaches it, so this render must use
  //* the fresh token explicitly rather than the (now-old) cookie jar.
  const freshToken = headerStore.get("x-internal-access-token");

  const finalHeaders = new Headers(init?.headers);
  finalHeaders.set("x-client-source", "web");

  let cookieString: string;
  if (freshToken) {
    const filtered = cookieStore
      .getAll()
      .filter((c) => c.name !== "access_token")
      .map((c) => `${c.name}=${c.value}`);
    filtered.push(`access_token=${freshToken}`);
    cookieString = filtered.join("; ");
  } else {
    cookieString = cookieStore.toString();
  }
  if (cookieString) {
    finalHeaders.set("Cookie", cookieString);
  }

  //* Bound every SSR prefetch — a hung backend must not hang the whole route
  //* render forever. Callers treat a rejected fetch as "skip hydration, let
  //* the client hook fetch instead" (see prefetch.ts's try/catch usage).
  const res = await fetch(`${getServerApiBaseUrl()}${path}`, {
    ...init,
    headers: finalHeaders,
    cache: "no-store",
    credentials: "include",
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    let message = "Request failed";
    try {
      const body = await res.json();
      message = body.message ?? message;
    } catch {
      // response had no JSON body — keep the generic message
    }
    throw new ApiError(message, res.status);
  }

  return res.json() as Promise<T>;
}

export const serverApi = {
  get: <T>(path: string, init?: RequestInit) => request<T>(path, { ...init, method: "GET" }),
};
