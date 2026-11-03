/**
 * Stand-ins for the TypeORM plumbing Nest injects into services.
 *
 * These exist so a unit spec can build a service through the DI container without a
 * database: every repository method is a `jest.fn()` a spec can program per test, and
 * the query runner's transaction calls are no-ops. Real query behavior belongs in an
 * integration test, not a unit spec.
 */

export function createRepositoryMock() {
  return {
    find: jest.fn(),
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    findOneOrFail: jest.fn(),
    findAndCount: jest.fn(),
    findAndCountBy: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    softDelete: jest.fn(),
    restore: jest.fn(),
    increment: jest.fn(),
    decrement: jest.fn(),
    count: jest.fn(),
    countBy: jest.fn(),
    exists: jest.fn(),
    existsBy: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: {
      transaction: jest.fn(),
      getRepository: jest.fn(),
    },
  };
}

export type RepositoryMock = ReturnType<typeof createRepositoryMock>;

function createQueryRunnerMock() {
  return {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
      create: jest.fn(),
      save: jest.fn(),
      insert: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      softDelete: jest.fn(),
      restore: jest.fn(),
      increment: jest.fn(),
      decrement: jest.fn(),
      createQueryBuilder: jest.fn(),
    },
  };
}

export function createDataSourceMock() {
  const queryRunner = createQueryRunnerMock();

  return {
    createQueryRunner: jest.fn(() => queryRunner),
    transaction: jest.fn(),
    getRepository: jest.fn(),
    manager: queryRunner.manager,
    /** Exposed so a spec can assert what happened inside the transaction. */
    __queryRunner: queryRunner,
  };
}

export type DataSourceMock = ReturnType<typeof createDataSourceMock>;
