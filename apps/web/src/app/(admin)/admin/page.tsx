import { serverApi } from "@/lib/server/api";
import type { DailyStat, SystemMetrics } from "@/types/admin";
import AdminDashboardCharts from "./AdminDashboardCharts";

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );
}

export default async function AdminDashboardPage() {
  //* Best-effort: the dashboard degrades to an empty state rather than a 500 if the
  //* backend hiccups mid-render, same convention as feed/page.tsx's prefetch try/catch.
  let metrics: SystemMetrics | null = null;
  let dailyStats: DailyStat[] = [];
  try {
    [metrics, dailyStats] = await Promise.all([
      serverApi.get<SystemMetrics>("/admin/dashboard"),
      serverApi.get<DailyStat[]>("/admin/stats/daily?days=14"),
    ]);
  } catch {
    // handled by the null/[] fallbacks below
  }

  if (!metrics) {
    return <p className="text-sm text-muted-foreground">Could not load dashboard metrics.</p>;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Total users" value={metrics.users.total} />
        <StatCard label="Banned users" value={metrics.users.banned} />
        <StatCard label="Admins / Moderators" value={`${metrics.users.admins} / ${metrics.users.moderators}`} />
        <StatCard label="New this week" value={metrics.users.newThisWeek} />
        <StatCard label="Total posts" value={metrics.content.posts.total} />
        <StatCard label="Posts today" value={metrics.content.posts.today} />
        <StatCard label="Total likes" value={metrics.content.likes.total} />
        <StatCard label="Conversations" value={metrics.chat.conversations} />
      </div>

      {dailyStats.length > 0 && <AdminDashboardCharts data={dailyStats} />}

      <p className="text-xs text-muted-foreground">
        Uptime: {Math.floor(metrics.system.uptime / 60)}m — metrics are cached for ~60s.
      </p>
    </div>
  );
}
