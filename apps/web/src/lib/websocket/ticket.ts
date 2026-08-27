import api from "@/lib/api/axios";

/**
 * Mints a short-lived, single-use ticket for the Socket.IO handshake — the
 * httpOnly access_token cookie authenticates this call, so the raw JWT never
 * needs to reach client JS. Called before every connect/reconnect attempt.
 */
export async function fetchWsTicket(): Promise<string> {
  const { data } = await api.get<{ ticket: string }>("/auth/ws-ticket");
  return data.ticket;
}
