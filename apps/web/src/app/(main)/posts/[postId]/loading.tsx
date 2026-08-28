import PostDetailLoader from "@/components/post/post-detail/PostDetailLoader";
import ReplyLoader from "@/components/post/post-detail/ReplyLoader";

export default function Loading() {
  return (
    <>
      <PostDetailLoader />
      {[1, 2, 3, 4].map((i) => (
        <ReplyLoader key={i} />
      ))}
    </>
  );
}
