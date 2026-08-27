import type { UserProfile } from "@echo/shared";

export type UserType = UserProfile & { isAdmin?: boolean };

// Matches the shape follow.service.ts's getUserFollowers/getUserFollowing return:
// a UserProfile enriched with the viewer's relationship to that user.
export interface FollowType extends UserType {
  viewerFollows: boolean;
  followsViewer: boolean;
  isMutual: boolean;
}
