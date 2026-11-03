import { NextRequest, NextResponse } from "next/server";
import { getServerApiBaseUrl } from "@/lib/api/base-url";

const publicRoutes = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
];

//* These pages POST to the backend while logged out (no refresh_token cookie
//* yet), so without listing the backend paths here, step 2 below redirects
//* the POST itself to /login instead of letting it reach the backend.
const publicApiRoutes = [
  "/api/backend/auth/login",
  "/api/backend/auth/signup",
  "/api/backend/auth/refresh",
  //* Logout must always reach the backend so it can clear both cookies, even
  //* when the refresh token is already gone.
  "/api/backend/auth/logout",
  "/api/backend/auth/request-password-reset",
  "/api/backend/auth/reset-password",
  "/api/backend/auth/verify-email",
];

function isTokenExpired(token: string): boolean {
  try {
    const payload = JSON.parse(atob(token.split(".")[1])) as { exp: number };
    return payload.exp * 1000 < Date.now() + 30_000;
  } catch {
    return true;
  }
}

interface DecodedRolePayload {
  role?: string;
  isModerator?: boolean;
}

/**
 * Decodes (never verifies — CLAUDE.md §10) the role/isModerator claims off the access
 * token for the `/admin/*` UX gate. This is a convenience redirect only; the backend's
 * `AdminPermissionGuard` (NestJS, which owns the secret) is the real authority.
 */
function getRole(token: string): DecodedRolePayload {
  try {
    return JSON.parse(atob(token.split(".")[1])) as DecodedRolePayload;
  } catch {
    return {};
  }
}

function canAccessAdmin(token: string | undefined): boolean {
  if (!token) return false;
  const { role, isModerator } = getRole(token);
  return role === "admin" || isModerator === true;
}

export async function proxy(req: NextRequest) {
  const refreshToken = req.cookies.get("refresh_token")?.value;
  const accessToken = req.cookies.get("access_token")?.value;
  const pathname = req.nextUrl.pathname;
  const isApiRequest = pathname.startsWith("/api");

  const isPublicRoute =
    publicRoutes.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`),
    ) ||
    publicApiRoutes.some(
      (route) => pathname === route || pathname.startsWith(`${route}/`),
    );

  //* A live access token is a complete session for its remaining 15 minutes; the
  //* refresh token only matters once it expires. Every redirect below reads this
  //* one flag, because gating /feed on `refresh_token` while bouncing /login on
  //* `access_token` lets a browser holding one but not the other ping-pong
  //* between them forever (307 loop).
  const hasSession = !!refreshToken || (!!accessToken && !isTokenExpired(accessToken));

  //* 1. Public route: only bounce away from /login and /register.
  if (isPublicRoute) {
    if ((pathname === "/login" || pathname === "/register") && hasSession) {
      return NextResponse.redirect(new URL("/feed", req.url));
    }
    return NextResponse.next();
  }

  //* 2. No landing page exists at "/" — send signed-in users to the feed,
  //*    everyone else to login.
  if (pathname === "/") {
    return NextResponse.redirect(new URL(hasSession ? "/feed" : "/login", req.url));
  }

  //* 3. Protected route, no session at all => straight to login (or a bare 401
  //*    for an API call, so a fetch doesn't silently receive the login page's
  //*    HTML as its "response").
  if (!hasSession) {
    if (isApiRequest) {
      return new NextResponse(null, { status: 401 });
    }
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("redirect", pathname);
    return NextResponse.redirect(loginUrl);
  }

  //* 4. Access token missing/expiring => single-flight refresh against the backend.
  let currentAccessToken = accessToken;
  let refreshResponse: Response | null = null;
  if (!currentAccessToken || isTokenExpired(currentAccessToken)) {
    try {
      const res = await fetch(`${getServerApiBaseUrl()}/auth/refresh`, {
        method: "GET",
        headers: { Cookie: `refresh_token=${refreshToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { access_token: string };
        currentAccessToken = data.access_token;
        refreshResponse = res;
      } else {
        const response = isApiRequest
          ? new NextResponse(null, { status: 401 })
          : NextResponse.redirect(new URL("/login", req.url));
        response.cookies.set("access_token", "", { path: "/", maxAge: 0 });
        response.cookies.set("refresh_token", "", { path: "/", maxAge: 0 });
        return response;
      }
    } catch {
      //* Backend unreachable — let the request through with whatever token it
      //* has; the backend guard is the real authority and will reject it if invalid.
    }
  }

  //* 6. `/admin/*` UX gate — decoded-claims only, never treated as verified (CLAUDE.md
  //*    §10). The backend's AdminPermissionGuard is the real authority; this just avoids
  //*    flashing the admin shell at a user who will get a 403 from every fetch anyway.
  if (pathname.startsWith("/admin") && !canAccessAdmin(currentAccessToken)) {
    if (isApiRequest) {
      return new NextResponse(null, { status: 403 });
    }
    return NextResponse.redirect(new URL("/feed", req.url));
  }

  //* 5. If we refreshed, forward the fresh token to this render (Server
  //*    Components read `x-internal-access-token`) and sync rotated cookies
  //*    to the browser.
  if (refreshResponse) {
    const requestHeaders = new Headers(req.headers);
    if (currentAccessToken) {
      requestHeaders.set("x-internal-access-token", currentAccessToken);
    }
    const response = NextResponse.next({ request: { headers: requestHeaders } });
    refreshResponse.headers.getSetCookie().forEach((cookie) => {
      response.headers.append("Set-Cookie", cookie);
    });
    return response;
  }

  return NextResponse.next();
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico|public/).*)",
};
