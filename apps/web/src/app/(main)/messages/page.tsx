import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { serverApi } from "@/lib/server/api";
import { mapConversationsPage } from "@/lib/mapper";
import { ApiConversation, ConversationsPage } from "@/types/chat";
import MessagesClient from "./MessagesClient";

export default async function MessagesPage() {
  const queryClient = new QueryClient();

  try {
    //* Same mapping as the client hook, or hydration would hand React Query a
    //* differently shaped entry than an in-browser refetch would.
    await queryClient.prefetchQuery<ConversationsPage>({
      queryKey: ["conversations", 1, 50],
      queryFn: async () =>
        mapConversationsPage(
          await serverApi.get<{
            conversations: ApiConversation[];
            pagination: ConversationsPage["pagination"];
          }>("/chat/conversations?page=1&limit=50"),
        ),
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
