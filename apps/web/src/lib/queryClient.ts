import { QueryClient } from "@tanstack/react-query";

//* Module-level singleton (one per browser tab, created once on import) rather than
//* one created inside <QueryProvider>'s component state — the chat socket layer
//* (a plain Zustand store, not a React component) needs to reach the same cache
//* directly via setQueryData so server data stays in exactly one place.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,
      retry: 1,
    },
  },
});
