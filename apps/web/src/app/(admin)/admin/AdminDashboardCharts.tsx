"use client";

import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import type { DailyStat } from "@/types/admin";

export default function AdminDashboardCharts({ data }: { data: DailyStat[] }) {
  return (
    <div className="w-full h-72 rounded-lg border p-4">
      <h3 className="text-sm font-semibold mb-2">Daily activity</h3>
      <ResponsiveContainer width="100%" height="90%">
        <LineChart data={data} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
          <XAxis dataKey="date" fontSize={12} tickMargin={8} />
          <YAxis fontSize={12} allowDecimals={false} />
          <Tooltip />
          <Legend />
          <Line type="monotone" dataKey="newUsers" name="New users" stroke="#6366f1" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="newPosts" name="New posts" stroke="#22c55e" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="newLikes" name="New likes" stroke="#f59e0b" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
