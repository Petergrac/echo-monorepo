import "server-only";
import { cookies, headers } from "next/headers";

export interface DecodedRole {
  role?: string;
  isModerator?: boolean;
  isAdmin: boolean;
}

/**
 * Server Component-side counterpart to proxy.ts's `getRole` — decodes (never verifies)
 * the access token's role/isModerator claims so `admin/layout.tsx` can hide admin-only nav
 * items from moderators. UX only; every mutation is still enforced server-side by
 * `AdminPermissionGuard`.
 */
export async function getServerRole(): Promise<DecodedRole> {
  const headerStore = await headers();
  const cookieStore = await cookies();
  const token =
    headerStore.get("x-internal-access-token") ??
    cookieStore.get("access_token")?.value;

  if (!token) return { isAdmin: false };

  try {
    const payload = JSON.parse(atob(token.split(".")[1])) as {
      role?: string;
      isModerator?: boolean;
    };
    return { ...payload, isAdmin: payload.role === "admin" };
  } catch {
    return { isAdmin: false };
  }
}
