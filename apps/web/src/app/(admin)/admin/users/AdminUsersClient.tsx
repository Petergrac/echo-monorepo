"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import api from "@/lib/api/axios";
import { useUniversalInfiniteQuery } from "@/lib/hooks/useUniversalInfiniteQuery";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { AdminUser } from "@/types/admin";

const QUERY_KEY = ["admin", "users"];

function useUserMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });

  const ban = useMutation({
    mutationFn: (vars: { id: string; reason?: string }) =>
      api.post(`admin/users/${vars.id}/ban`, { reason: vars.reason }),
    onSuccess: () => {
      toast.success("User banned");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorMessage(e, "Could not ban user")),
  });

  const unban = useMutation({
    mutationFn: (id: string) => api.post(`admin/users/${id}/unban`),
    onSuccess: () => {
      toast.success("User unbanned");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorMessage(e, "Could not unban user")),
  });

  const changeRole = useMutation({
    mutationFn: (vars: { id: string; role: "admin" | "moderator" | "user" }) =>
      api.patch(`admin/users/${vars.id}/role`, { role: vars.role }),
    onSuccess: () => {
      toast.success("Role updated");
      invalidate();
    },
    onError: (e: unknown) => toast.error(errorMessage(e, "Could not update role")),
  });

  return { ban, unban, changeRole };
}

function errorMessage(e: unknown, fallback: string): string {
  if (e && typeof e === "object" && "response" in e) {
    const response = (e as { response?: { data?: { message?: string } } }).response;
    if (response?.data?.message) return response.data.message;
  }
  return fallback;
}

function UserRow({ user }: { user: AdminUser }) {
  const { ban, unban, changeRole } = useUserMutations();
  const [banReason, setBanReason] = useState("");

  return (
    <div className="flex items-center gap-3 border-b py-3">
      <div className="flex-1 min-w-0">
        <p className="font-medium truncate">
          {user.firstName} {user.lastName}{" "}
          <span className="text-muted-foreground">@{user.username}</span>
        </p>
        <p className="text-xs text-muted-foreground truncate">{user.email}</p>
        <div className="flex gap-1 mt-1">
          {user.role === "admin" && <Badge>Admin</Badge>}
          {user.isModerator && <Badge variant="secondary">Moderator</Badge>}
          {user.isBanned && <Badge variant="destructive">Banned</Badge>}
          <Badge variant="outline">{user.postCount} posts</Badge>
        </div>
      </div>

      <Select
        defaultValue={user.role === "admin" ? "admin" : user.isModerator ? "moderator" : "user"}
        onValueChange={(role) =>
          changeRole.mutate({ id: user.id, role: role as "admin" | "moderator" | "user" })
        }
      >
        <SelectTrigger size="sm" className="w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="user">User</SelectItem>
          <SelectItem value="moderator">Moderator</SelectItem>
          <SelectItem value="admin">Admin</SelectItem>
        </SelectContent>
      </Select>

      {user.isBanned ? (
        <Button size="sm" variant="outline" onClick={() => unban.mutate(user.id)}>
          Unban
        </Button>
      ) : (
        <Dialog>
          <DialogTrigger asChild>
            <Button size="sm" variant="destructive">
              Ban
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Ban @{user.username}?</DialogTitle>
              <DialogDescription>
                This immediately blocks the user from logging in. Admins cannot be banned.
              </DialogDescription>
            </DialogHeader>
            <Input
              placeholder="Reason (optional)"
              value={banReason}
              onChange={(e) => setBanReason(e.target.value)}
            />
            <DialogFooter>
              <Button
                variant="destructive"
                onClick={() => ban.mutate({ id: user.id, reason: banReason || undefined })}
              >
                Confirm ban
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export default function AdminUsersClient() {
  const [search, setSearch] = useState("");
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } =
    useUniversalInfiniteQuery<AdminUser>(QUERY_KEY, "admin/users", 20, {}, "cursor");

  const users = (data?.pages.flatMap((p) => p.items) ?? []).filter((u) =>
    search
      ? `${u.username} ${u.firstName} ${u.lastName} ${u.email}`
          .toLowerCase()
          .includes(search.toLowerCase())
      : true,
  );

  return (
    <div className="flex flex-col gap-3">
      <Input
        placeholder="Filter loaded users by name/email/username…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="max-w-sm"
      />

      {isLoading && <p className="text-sm text-muted-foreground">Loading users…</p>}

      <div>
        {users.map((user) => (
          <UserRow key={user.id} user={user} />
        ))}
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
