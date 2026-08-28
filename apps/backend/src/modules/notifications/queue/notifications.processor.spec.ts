import { Job } from 'bullmq';
import { NotificationsProcessor } from './notifications.processor';

interface FollowerRow {
  followerId: string;
  id: string;
}

function createFollowRepoMock(batches: FollowerRow[][]) {
  let call = 0;
  const queryBuilder = {
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    getRawMany: jest.fn(() => Promise.resolve(batches[call++] ?? [])),
  };
  return { createQueryBuilder: jest.fn(() => queryBuilder), queryBuilder };
}

function createNotificationRepoMock() {
  const execute = jest.fn().mockResolvedValue({});
  const queryBuilder = {
    insert: jest.fn().mockReturnThis(),
    into: jest.fn().mockReturnThis(),
    values: jest.fn().mockReturnThis(),
    orIgnore: jest.fn().mockReturnThis(),
    execute,
  };
  return { createQueryBuilder: jest.fn(() => queryBuilder), execute };
}

function buildProcessor(followerBatches: FollowerRow[][]) {
  const author = { id: 'author-1' };
  const post = { id: 'post-1', content: 'hello world' };

  const notificationRepoMock = createNotificationRepoMock();
  const followRepoMock = createFollowRepoMock(followerBatches);
  const userRepo = { findOneBy: jest.fn().mockResolvedValue(author) };
  const postRepo = { findOneBy: jest.fn().mockResolvedValue(post) };
  const notificationsService = {
    bumpNotificationsCache: jest.fn().mockResolvedValue(undefined),
  };
  const preferenceService = {
    filterAllowedRecipients: jest.fn((ids: string[]) => Promise.resolve(ids)),
  };
  const notificationGateway = {
    sendNotificationToUser: jest.fn().mockResolvedValue(undefined),
  };
  const cacheService = { bumpVersion: jest.fn().mockResolvedValue(undefined) };

  const processor = new NotificationsProcessor(
    notificationRepoMock as never,
    followRepoMock as never,
    userRepo as never,
    postRepo as never,
    notificationsService as never,
    preferenceService as never,
    notificationGateway as never,
    cacheService as never,
  );

  return { processor, notificationRepoMock, followRepoMock, author, post };
}

function fanOutJob(postId: string, authorId: string): Job {
  return { name: 'fan-out', data: { postId, authorId } } as unknown as Job;
}

describe('NotificationsProcessor fan-out (OPT-1/OPT-2/OPT-7 query-count guard)', () => {
  it('bulk-inserts once for a batch of followers, not once per follower', async () => {
    const followers: FollowerRow[] = Array.from({ length: 5 }, (_, i) => ({
      followerId: `user-${i}`,
      id: `follow-${i}`,
    }));
    const { processor, notificationRepoMock, author, post } = buildProcessor([
      followers,
    ]);

    await processor.process(fanOutJob(post.id, author.id));

    expect(notificationRepoMock.execute).toHaveBeenCalledTimes(1);
  });

  it('paginates by batch, not by follower count — insert/select calls stay O(number of batches)', async () => {
    const batch1: FollowerRow[] = Array.from({ length: 500 }, (_, i) => ({
      followerId: `u${i}`,
      id: `f${i}`,
    }));
    const batch2: FollowerRow[] = Array.from({ length: 100 }, (_, i) => ({
      followerId: `u${500 + i}`,
      id: `f${500 + i}`,
    }));
    const { processor, notificationRepoMock, followRepoMock, author, post } =
      buildProcessor([batch1, batch2]);

    await processor.process(fanOutJob(post.id, author.id));

    //* 600 followers across 2 batches (FOLLOWER_BATCH_SIZE=500) — exactly one select
    //* and one bulk insert per batch, never one query per follower.
    expect(followRepoMock.createQueryBuilder).toHaveBeenCalledTimes(2);
    expect(notificationRepoMock.execute).toHaveBeenCalledTimes(2);
  });

  it('does nothing when the author has no followers', async () => {
    const { processor, notificationRepoMock, author, post } = buildProcessor([
      [],
    ]);

    await processor.process(fanOutJob(post.id, author.id));

    expect(notificationRepoMock.execute).not.toHaveBeenCalled();
  });
});
