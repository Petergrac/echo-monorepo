import PostDetailLoader from "@/components/post/post-detail/PostDetailLoader";

export default function Loading() {
  return (
    <div className="space-y-4">
      {[1, 2, 3].map((i) => (
        <PostDetailLoader key={i} />
      ))}
    </div>
  );
}
