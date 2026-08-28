import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import type { AdminUser } from "@/types/admin";
import AdminUsersClient from "./AdminUsersClient";

export default async function AdminUsersPage() {
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<AdminUser>(
      queryClient,
      ["admin", "users"],
      "/admin/users",
      20,
      "cursor",
    );
  } catch {
    // best-effort SSR prefetch — the client hook refetches on mount if this failed
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AdminUsersClient />
    </HydrationBoundary>
  );
}
