"use client";

import { useState } from "react";
import { ConversationListItem } from "@/components/chat/ConversationListItem";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, MessageSquarePlus } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useUniversalInfiniteQuery } from "@/lib/hooks/useUniversalInfiniteQuery";
import useDebounce from "@/lib/hooks/useDebounce";
import { ScrollArea } from "@/components/ui/scroll-area";
import { UserType } from "@/types/user-type";
import { useChat } from "@/lib/hooks/useChat";
import { useCreateConversation } from "@/lib/hooks/api/chat";
import Link from "next/link";
import { Conversation } from "@/types/chat";
import BackBar from "@/components/post/post-detail/Back-Bar";

const USER_PAGE_SIZE = 20;

function UserRow({
  user,
  selected,
  onSelect,
}: {
  user: UserType;
  selected: boolean;
  onSelect: (userId: string) => void;
}) {
  return (
    <div
      className={`flex items-center p-2 rounded-lg cursor-pointer hover:bg-accent ${
        selected ? "bg-accent" : ""
      }`}
      onClick={() => onSelect(user.id)}
    >
      <Avatar className="h-8 w-8">
        <AvatarImage src={user.avatar} />
        <AvatarFallback>{user.username.charAt(0)}</AvatarFallback>
      </Avatar>
      <div className="ml-3">
        <p className="font-medium">{user.username}</p>
        <p className="text-sm text-muted-foreground">
          {user.firstName} {user.lastName}
        </p>
      </div>
    </div>
  );
}

function MessagesClient() {
  const { conversations, loadingConversations } = useChat();
  const [searchQuery, setSearchQuery] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [conversationName, setConversationName] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [directUserId, setDirectUserId] = useState<string | null>(null);
  const [groupUserIds, setGroupUserIds] = useState<string[]>([]);
  const debouncedUserSearch = useDebounce(userSearch, 300);

  const { mutate: createConversation, isPending } = useCreateConversation();

  //* Server-side people search + pagination. The dialog used to fetch a single
  //* page of 100 users, so anyone past that was unreachable and any filtering
  //* could only ever see that first page.
  const {
    data: usersData,
    isLoading: loadingUsers,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useUniversalInfiniteQuery<UserType>(
    ["users", "all-users"],
    "/users/active/all-users",
    USER_PAGE_SIZE,
    { enabled: isDialogOpen },
    "offset",
    { search: debouncedUserSearch.trim() },
  );

  const users = usersData?.pages.flatMap((page) => page.items) ?? [];

  const filteredConversations = conversations.filter((conv: Conversation) => {
    if (!searchQuery) return true;

    const searchLower = searchQuery.toLowerCase();
    const name =
      conv.name || conv.participants.map((p) => p.user.username).join(", ");

    return (
      name.toLowerCase().includes(searchLower) ||
      conv.lastMessage?.content.toLowerCase().includes(searchLower)
    );
  });

  const resetDialogState = () => {
    setUserSearch("");
    setDirectUserId(null);
    setGroupUserIds([]);
    setConversationName("");
  };

  const handleCreateConversation = (type: "direct" | "group") => {
    if (type === "direct" && directUserId) {
      createConversation(
        {
          type: "direct",
          participantIds: [directUserId],
        },
        {
          onSuccess: () => {
            setIsDialogOpen(false);
            resetDialogState();
          },
        },
      );
    } else if (type === "group" && groupUserIds.length > 0) {
      createConversation(
        {
          type: "group",
          participantIds: groupUserIds,
          name: conversationName || undefined,
        },
        {
          onSuccess: () => {
            setIsDialogOpen(false);
            resetDialogState();
          },
        },
      );
    }
  };

  const toggleDirectUser = (userId: string) =>
    setDirectUserId((prev) => (prev === userId ? null : userId));

  const toggleGroupUser = (userId: string) =>
    setGroupUserIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId],
    );

  const renderUserList = (
    selectedIds: string[],
    onSelect: (userId: string) => void,
  ) => (
    <>
      {loadingUsers ? (
        <p className="p-2 text-sm text-muted-foreground">Loading people…</p>
      ) : users.length === 0 ? (
        <p className="p-2 text-sm text-muted-foreground">No people found.</p>
      ) : (
        users.map((user) => (
          <UserRow
            key={user.id}
            user={user}
            selected={selectedIds.includes(user.id)}
            onSelect={onSelect}
          />
        ))
      )}
      {hasNextPage && (
        <Button
          variant="ghost"
          size="sm"
          className="w-full"
          onClick={() => fetchNextPage()}
          disabled={isFetchingNextPage}
        >
          {isFetchingNextPage ? "Loading…" : "Load more"}
        </Button>
      )}
    </>
  );

  return (
    <div className="h-screen flex flex-col">
      <BackBar type="Messages" push={true} />
      <div className="border-b p-4 pt-19">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Messages</h1>
          <Dialog
            open={isDialogOpen}
            onOpenChange={(open) => {
              setIsDialogOpen(open);
              if (!open) resetDialogState();
            }}
          >
            <DialogTrigger asChild>
              <Button>
                <MessageSquarePlus className="h-4 w-4 mr-2" />
                New Chat
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[500px]">
              <DialogHeader>
                <DialogTitle>Create New Chat</DialogTitle>
              </DialogHeader>

              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search people..."
                  className="pl-10"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
              </div>

              <Tabs defaultValue="direct" className="w-full">
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="direct">Direct Message</TabsTrigger>
                  <TabsTrigger value="group">Group Chat</TabsTrigger>
                </TabsList>

                <TabsContent value="direct" className="space-y-4">
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">
                      Select a user to start a direct message
                    </p>
                    <ScrollArea className="h-[300px]">
                      <div className="space-y-2">
                        {renderUserList(
                          directUserId ? [directUserId] : [],
                          toggleDirectUser,
                        )}
                      </div>
                    </ScrollArea>
                  </div>

                  <Button
                    onClick={() => handleCreateConversation("direct")}
                    disabled={!directUserId || isPending}
                    className="w-full"
                  >
                    Start Chat
                  </Button>
                </TabsContent>

                <TabsContent value="group" className="space-y-4">
                  <div className="space-y-2">
                    <Input
                      placeholder="Group name (optional)"
                      value={conversationName}
                      onChange={(e) => setConversationName(e.target.value)}
                    />
                    <p className="text-sm text-muted-foreground">
                      Select users to add to the group
                      {groupUserIds.length > 0
                        ? ` (${groupUserIds.length} selected)`
                        : ""}
                    </p>
                    <ScrollArea className="h-[250px]">
                      <div className="space-y-2">
                        {renderUserList(groupUserIds, toggleGroupUser)}
                      </div>
                    </ScrollArea>
                  </div>

                  <Button
                    onClick={() => handleCreateConversation("group")}
                    disabled={groupUserIds.length === 0 || isPending}
                    className="w-full"
                  >
                    Create Group
                  </Button>
                </TabsContent>
              </Tabs>
            </DialogContent>
          </Dialog>
        </div>

        <div className="relative mt-4">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search conversations..."
            className="pl-10"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      <ScrollArea className="flex-1">
        {loadingConversations ? (
          <div className="p-8 text-center">
            <p>Loading conversations...</p>
          </div>
        ) : filteredConversations.length === 0 ? (
          <div className="p-8 text-center">
            <MessageSquarePlus className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
            <h3 className="text-lg font-semibold">No conversations yet</h3>
            <p className="text-muted-foreground">
              Start a conversation by clicking &quot;New Chat&quot;
            </p>
          </div>
        ) : (
          <div>
            {filteredConversations.map((conversation: Conversation) => (
              <Link href={`/messages/${conversation.id}`} key={conversation.id}>
                <ConversationListItem conversation={conversation} />
              </Link>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

export default MessagesClient;
