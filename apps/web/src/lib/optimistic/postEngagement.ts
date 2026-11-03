import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Optimistic like / repost / bookmark updates applied to the React Query cache.
 *
 * The engagement bar and the "you liked this" badges on a post both read from the
 * cached post object, so flipping the cached copy is what makes the icon colour and
 * the count change in the same paint — before the request resolves. The server
 * response (or the rollback below) is what makes it stick.
 */

export type EngagementAction = "like" | "repost" | "bookmark";

type EngagementCountKey = "likeCount" | "repostCount" | "bookmarkCount";

//* `hasLiked`-style flags come from PostDto (feeds, bookmarks, hashtags, detail);
//* the bare `liked`/`bookmarked` variants are what /search returns. Both are patched
//* so a post reacts instantly wherever it is rendered from.
const ACTION_FIELDS: Record<
  EngagementAction,
  { stateKeys: readonly string[]; countKey: EngagementCountKey }
> = {
  like: { stateKeys: ["hasLiked", "liked"], countKey: "likeCount" },
  repost: { stateKeys: ["hasReposted", "reposted"], countKey: "repostCount" },
  bookmark: {
    stateKeys: ["hasBookmarked", "bookmarked"],
    countKey: "bookmarkCount",
  },
};

/** The flags a post object exposes, used to recognise a post inside cached data. */
const POST_MARKERS = ["hasLiked", "liked", "likeCount"];

//* Query key roots whose cached data can hold post DTOs. Anything else (replies,
//* notifications, admin tables, ...) is left untouched.
const POST_QUERY_ROOTS = new Set([
  "posts",
  "bookmarks",
  "hashtags",
  "search",
  "trending-posts",
]);

type PlainRecord = Record<string, unknown>;

/** Every cached query that can contain a post: feeds, bookmarks, hashtags, search, detail. */
export function isPostQuery(query: Query): boolean {
  const root = query.queryKey[0];
  return typeof root === "string" && POST_QUERY_ROOTS.has(root);
}

function isPlainRecord(value: unknown): value is PlainRecord {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function applyEngagement(
  post: PlainRecord,
  action: EngagementAction,
  active: boolean
): PlainRecord {
  const { stateKeys, countKey } = ACTION_FIELDS[action];
  const present = stateKeys.filter((key) => key in post);
  const wasActive = present.some((key) => post[key] === true);

  //* Already in the requested state — hand the same object back so the cache (and
  //* everything subscribed to it) is left completely untouched.
  const alreadySet = present.length > 0 && present.every((key) => post[key] === active);
  if (alreadySet) return post;

  const next: PlainRecord = { ...post };
  for (const key of present) next[key] = active;

  //* Only move the counter when the flag actually flips, so a duplicated patch
  //* cannot increment twice. `bookmarkCount` is not part of PostDto — adjust it
  //* only when a response shape happens to carry it.
  if (wasActive !== active && typeof post[countKey] === "number") {
    next[countKey] = Math.max(0, (post[countKey] as number) + (active ? 1 : -1));
  }

  return next;
}

/**
 * Walks cached data (single post, `{ pages: [...] }` infinite results, arrays,
 * search result buckets) and returns a new tree with the target post patched.
 * Untouched nodes keep their identity so unrelated components do not re-render.
 */
function patchNode(
  node: unknown,
  postId: string,
  apply: (post: PlainRecord) => PlainRecord,
  seen: WeakSet<object>
): unknown {
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((entry) => {
      const patched = patchNode(entry, postId, apply, seen);
      if (patched !== entry) changed = true;
      return patched;
    });
    return changed ? next : node;
  }

  if (!isPlainRecord(node)) return node;

  //* Post DTOs are the only objects carrying the engagement flags — an author or
  //* hashtag object with the same id would never match here.
  if (node.id === postId && POST_MARKERS.some((key) => key in node)) {
    return apply(node);
  }

  if (seen.has(node)) return node;
  seen.add(node);

  let next: PlainRecord | undefined;
  for (const [key, value] of Object.entries(node)) {
    const patched = patchNode(value, postId, apply, seen);
    if (patched !== value) {
      next ??= { ...node };
      next[key] = patched;
    }
  }

  return next ?? node;
}

/** Previous data for every cache entry the optimistic patch touched. */
export type EngagementCacheSnapshot = Array<[QueryKey, unknown]>;

/**
 * Applies `action` optimistically to every cached copy of `postId` and returns the
 * data that was replaced, so it can be put back if the request fails.
 */
export function patchCachedPost(
  queryClient: QueryClient,
  postId: string,
  action: EngagementAction,
  active: boolean
): EngagementCacheSnapshot {
  const snapshot: EngagementCacheSnapshot = [];
  const apply = (post: PlainRecord) => applyEngagement(post, action, active);

  for (const query of queryClient.getQueryCache().findAll({ predicate: isPostQuery })) {
    const previous = query.state.data;
    if (previous === undefined) continue;

    const next = patchNode(previous, postId, apply, new WeakSet());
    if (next === previous) continue;

    snapshot.push([query.queryKey, previous]);
    queryClient.setQueryData(query.queryKey, next);
  }

  return snapshot;
}

export function restoreCachedPosts(
  queryClient: QueryClient,
  snapshot: EngagementCacheSnapshot
) {
  for (const [queryKey, previous] of snapshot) {
    queryClient.setQueryData(queryKey, previous);
  }
}
