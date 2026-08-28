"use client";

import { useState } from "react";
import { useUniversalInfiniteQuery } from "@/lib/hooks/useUniversalInfiniteQuery";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AdminAuditLog } from "@/types/admin";

const QUERY_KEY = ["admin", "audit-logs"];

const SEVERITY_VARIANT: Record<string, "default" | "secondary" | "destructive"> = {
  INFO: "secondary",
  WARN: "default",
  CRITICAL: "destructive",
};

function LogRow({ log }: { log: AdminAuditLog }) {
  return (
    <div className="border-b py-3 text-sm">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-medium">{log.action}</span>
        {log.resource && <Badge variant="outline">{log.resource}</Badge>}
        {log.severity && (
          <Badge variant={SEVERITY_VARIANT[log.severity] ?? "outline"}>{log.severity}</Badge>
        )}
        {log.outcome && (
          <Badge variant={log.outcome === "FAILURE" ? "destructive" : "outline"}>
            {log.outcome}
          </Badge>
        )}
        <span className="text-xs text-muted-foreground ml-auto">
          {new Date(log.createdAt).toLocaleString()}
        </span>
      </div>
      <p className="text-xs text-muted-foreground mt-1">
        {log.userId ? `actor: ${log.userId}` : "actor: system"} · {log.httpMethod} {log.path}
        {typeof log.statusCode === "number" ? ` · ${log.statusCode}` : ""}
        {typeof log.durationMs === "number" ? ` · ${log.durationMs}ms` : ""}
      </p>
    </div>
  );
}

export default function AdminAuditClient() {
  const [actorId, setActorId] = useState("");
  const [action, setAction] = useState("");
  const [resource, setResource] = useState("");
  const [severity, setSeverity] = useState<string | undefined>(undefined);
  const [outcome, setOutcome] = useState<string | undefined>(undefined);

  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
    useUniversalInfiniteQuery<AdminAuditLog>(
      QUERY_KEY,
      "admin/audit-logs",
      20,
      {},
      "cursor",
      { actorId, action, resource, severity, outcome },
    );

  const logs = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Input
          placeholder="Actor user id"
          value={actorId}
          onChange={(e) => setActorId(e.target.value)}
          className="max-w-[180px]"
        />
        <Input
          placeholder="Action (e.g. USER_BANNED)"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="max-w-[220px]"
        />
        <Input
          placeholder="Resource (e.g. ADMIN)"
          value={resource}
          onChange={(e) => setResource(e.target.value)}
          className="max-w-[180px]"
        />
        <Select value={severity} onValueChange={setSeverity}>
          <SelectTrigger size="sm" className="w-32">
            <SelectValue placeholder="Severity" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="INFO">INFO</SelectItem>
            <SelectItem value="WARN">WARN</SelectItem>
            <SelectItem value="CRITICAL">CRITICAL</SelectItem>
          </SelectContent>
        </Select>
        <Select value={outcome} onValueChange={setOutcome}>
          <SelectTrigger size="sm" className="w-32">
            <SelectValue placeholder="Outcome" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="SUCCESS">SUCCESS</SelectItem>
            <SelectItem value="FAILURE">FAILURE</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Loading audit log…</p>}

      <div>
        {logs.map((log) => (
          <LogRow key={log.id} log={log} />
        ))}
        {!isLoading && logs.length === 0 && (
          <p className="text-sm text-muted-foreground">No matching audit events.</p>
        )}
      </div>

      {hasNextPage && (
        <Button
          variant="outline"
          onClick={() => fetchNextPage()}
          disabled={isFetchingNextPage}
        >
          {isFetchingNextPage ? "Loading…" : "Load more"}
        </Button>
      )}
    </div>
  );
}
