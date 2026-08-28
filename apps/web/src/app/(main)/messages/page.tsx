import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { serverApi } from "@/lib/server/api";
import MessagesClient from "./MessagesClient";

export default async function MessagesPage() {
  const queryClient = new QueryClient();

  try {
    await queryClient.prefetchQuery({
      queryKey: ["conversations", 1, 50],
      queryFn: () => serverApi.get("/chat/conversations?page=1&limit=50"),
    });
  } catch {
    // best-effort — client hook fetches on its own if this fails
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <MessagesClient />
    </HydrationBoundary>
  );
}
