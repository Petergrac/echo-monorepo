/**
 * Explicit origin allow-list for both HTTP CORS and Socket.IO gateway CORS.
 * `origin: '*'` combined with `credentials: true` is invalid and rejected by browsers —
 * every credentialed surface (HTTP and WS) must share this same list.
 */
export function getCorsOrigins(): string[] {
  return (process.env.CORS_ORIGINS ?? process.env.FRONTEND_URL ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
