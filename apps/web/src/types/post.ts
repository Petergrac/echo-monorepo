import type { MediaDto, PostDto } from "@echo/shared";

export type Media = MediaDto;

// Client-computed fields (mute state, follow-of-author state) layered on top of the
// shared wire contract — not part of PostResponseDto.
export interface Post extends PostDto {
  isMuted: boolean;
  isFollowingAuthor: boolean;
}
