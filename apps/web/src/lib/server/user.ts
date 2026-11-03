import "server-only";
import { cache } from "react";
import { serverApi } from "./api";
import type { UserType } from "@/types/user-type";

/** Request-scoped so every caller shares one `/users/me` call. Returns null instead of
 *  throwing — a signed-out visitor or a backend hiccup must not fail the whole layout. */
export const getServerUser = cache(async (): Promise<UserType | null> => {
  try {
    return await serverApi.get<UserType>("/users/me");
  } catch {
    return null;
  }
});
