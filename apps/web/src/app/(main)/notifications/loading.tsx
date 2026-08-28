import { Bell } from "lucide-react";

export default function Loading() {
  return (
    <div className="container mx-auto max-w-2xl pt-18 px-4">
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <Bell className="h-12 w-12 animate-pulse mx-auto mb-4 text-muted-foreground" />
          <p className="text-muted-foreground">Loading notifications...</p>
        </div>
      </div>
    </div>
  );
}
