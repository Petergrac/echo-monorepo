import { PostStatusService } from './post-status.service';

describe('PostStatusService anonymous-viewer defaults', () => {
  // The repos are never touched on the anonymous-viewer path (guard returns before any
  // query), so undefined stand-ins are enough — hitting a real repo call would throw.
  const service = new PostStatusService(
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
  );

  it('getPostStatus defaults every flag to false for an undefined viewer', async () => {
    const status = await service.getPostStatus('post-1', undefined, 'author-1');
    expect(status).toEqual({
      hasLiked: false,
      hasBookmarked: false,
      hasReposted: false,
      hasReplied: false,
      repostContent: null,
      isFollowingAuthor: false,
    });
  });

  it('getPostsStatus defaults every post to false for an undefined viewer (FEED-10)', async () => {
    const statusMap = await service.getPostsStatus(
      [
        { postId: 'post-1', authorId: 'author-1' },
        { postId: 'post-2', authorId: 'author-2' },
      ],
      undefined,
    );
    expect(statusMap['post-1']).toEqual({
      hasLiked: false,
      hasBookmarked: false,
      hasReposted: false,
      hasReplied: false,
      repostContent: null,
      isFollowingAuthor: false,
    });
    expect(statusMap['post-2']).toEqual(statusMap['post-1']);
  });

  it('getPostsStatus does not throw or query when the post list is empty', async () => {
    await expect(service.getPostsStatus([], undefined)).resolves.toEqual({});
  });
});
