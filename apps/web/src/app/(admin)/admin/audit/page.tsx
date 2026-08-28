import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import type { AdminAuditLog } from "@/types/admin";
import AdminAuditClient from "./AdminAuditClient";

export default async function AdminAuditPage() {
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<AdminAuditLog>(
      queryClient,
      ["admin", "audit-logs"],
      "/admin/audit-logs",
      20,
      "cursor",
    );
  } catch {
    // best-effort SSR prefetch
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <AdminAuditClient />
    </HydrationBoundary>
  );
}
