import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { prefetchUniversalInfiniteQuery } from "@/lib/server/prefetch";
import { Notification } from "@/types/notification";
import NotificationsClient from "./NotificationsClient";

export default async function NotificationsPage() {
  const queryClient = new QueryClient();

  try {
    await prefetchUniversalInfiniteQuery<Notification>(
      queryClient,
      ["notifications"],
      "/notifications",
      20,
    );
  } catch {
    // best-effort — client hook fetches on its own if this fails
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <NotificationsClient />
    </HydrationBoundary>
  );
}
