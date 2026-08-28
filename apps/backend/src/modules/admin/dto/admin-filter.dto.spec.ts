import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import {
  AdminAuditFilterDto,
  AdminPostFilterDto,
  AdminUserFilterDto,
} from './admin-filter.dto';

describe('Admin filter DTOs — sortBy/sortOrder allow-lists (ADMIN-1)', () => {
  it('accepts an allow-listed sortBy/sortOrder for users', async () => {
    const dto = plainToInstance(AdminUserFilterDto, {
      sortBy: 'username',
      sortOrder: 'ASC',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects a sortBy outside the allow-list (SQL-injection sink)', async () => {
    const dto = plainToInstance(AdminUserFilterDto, {
      sortBy: 'passwordHash); DROP TABLE users;--',
    });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'sortBy')).toBe(true);
  });

  it('rejects a sortOrder outside ASC|DESC', async () => {
    const dto = plainToInstance(AdminUserFilterDto, { sortOrder: 'asc; DROP' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'sortOrder')).toBe(true);
  });

  it('rejects a post sortBy column not in the post allow-list', async () => {
    const dto = plainToInstance(AdminPostFilterDto, { sortBy: 'authorId' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'sortBy')).toBe(true);
  });

  it('accepts an allow-listed post sortBy column', async () => {
    const dto = plainToInstance(AdminPostFilterDto, { sortBy: 'likeCount' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects an audit-log sortBy column not in the allow-list', async () => {
    const dto = plainToInstance(AdminAuditFilterDto, { sortBy: 'userId' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'sortBy')).toBe(true);
  });

  it('rejects an invalid severity value', async () => {
    const dto = plainToInstance(AdminAuditFilterDto, { severity: 'DEBUG' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'severity')).toBe(true);
  });
});
