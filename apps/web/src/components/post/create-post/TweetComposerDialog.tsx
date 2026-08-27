import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import TweetComposer from "./TweetComposer";
import type { Post } from "@/types/post";

interface TweetComposerDialogProps {
  trigger?: React.ReactNode;
  editingPost?: Post;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const TweetComposerDialog = ({
  trigger,
  editingPost,
  open,
  onOpenChange,
}: TweetComposerDialogProps) => {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="">
        {/* Custom Header: Close on left, Title center-ish, Save on right */}
        <DialogHeader className="flex flex-row items-center justify-between px-4 py-2 sticky top-0 bg-background/80 backdrop-blur-md z-10">
          <div className="flex items-center gap-6">
            <DialogTitle className="text-xl font-bold">
              {editingPost ? "Edit Post" : "Create a Post"}
            </DialogTitle>
          </div>
        </DialogHeader>
        <Separator />
        <TweetComposer
          key={editingPost?.id ?? "create"}
          feedType="forYou"
          editingPost={editingPost}
          onEditDone={() => onOpenChange?.(false)}
        />
      </DialogContent>
    </Dialog>
  );
};
export default TweetComposerDialog;
