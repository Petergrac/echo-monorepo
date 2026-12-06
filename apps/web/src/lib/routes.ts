/** Profile URLs use `/@username` so usernames never collide with app routes like `/admin`. */
export const profilePath = (username: string) =>
  `/@${username.replace(/^@/, "")}`;

/** Route params arrive percent-encoded (`%40name`), so decode before stripping the `@`. */
export const normalizeUsername = (segment: string) => {
  let name = segment;
  try {
    name = decodeURIComponent(segment);
  } catch {
    // keep malformed escapes as-is
  }
  return name.replace(/^@/, "");
};
