import Link from "next/link";
import { getServerRole } from "@/lib/server/role";

/**
 * Role-aware nav shell for the admin surface. `proxy.ts` already redirects a non-admin/
 * non-moderator away from `/admin/*` (UX gate); this layout additionally hides admin-only
 * links from moderators. Both are convenience only — `AdminPermissionGuard` on the backend
 * is the actual authority (CLAUDE.md §10).
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isAdmin } = await getServerRole();

  return (
    <div className="flex flex-col w-full max-w-6xl mx-auto pt-4">
      <div className="px-4 pb-4">
        <h1 className="text-xl font-bold">Admin</h1>
        <nav className="flex gap-4 mt-3 border-b pb-3 text-sm">
          <Link className="hover:underline" href="/admin">
            Dashboard
          </Link>
          <Link className="hover:underline" href="/admin/users">
            Users
          </Link>
          <Link className="hover:underline" href="/admin/posts">
            Posts
          </Link>
          <Link className="hover:underline" href="/admin/audit">
            Audit log
          </Link>
          {!isAdmin && (
            <span className="ml-auto text-xs text-muted-foreground self-center">
              Moderator view — ban/role-change/purge are admin-only
            </span>
          )}
        </nav>
      </div>
      <div className="px-4 pb-8">{children}</div>
    </div>
  );
}
