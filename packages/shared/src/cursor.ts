/**
 * Opaque cursor encoding shared by backend and web so a cursor minted by one
 * is decodable by the other without either re-deriving the format. Uses
 * btoa/atob (not Buffer) so this stays usable from browser bundles too.
 */
export function encodeCursor<T extends object>(payload: T): string {
  const base64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeCursor<T extends object>(cursor: string): T {
  const padded = cursor.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(cursor.length / 4) * 4, '=');
  return JSON.parse(decodeURIComponent(escape(atob(padded)))) as T;
}
