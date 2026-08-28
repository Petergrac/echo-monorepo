export function getServerApiBaseUrl(): string {
  const isDev = process.env.NODE_ENV === "development";
  const url = isDev
    ? process.env.NEXT_PUBLIC_API_URL_DEVELOPMENT
    : process.env.NEXT_PUBLIC_API_URL_PRODUCTION;
  return (url ?? "http://localhost:3000").replace(/\/$/, "");
}
