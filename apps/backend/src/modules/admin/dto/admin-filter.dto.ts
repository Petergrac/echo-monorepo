import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

/**
 * Kills the SQL-injection-style arbitrary-column sort (ADMIN-1): `sortBy`/`sortOrder` are
 * validated against a per-resource allow-list via `@IsIn`, never interpolated raw into
 * `orderBy()`. Also carries the cursor-pagination fields (mirrors
 * `common/pagination/cursor-pagination.dto.ts`'s validation style) — admin lists paginate
 * by the same (createdAt, id) keyset as the rest of the app (ADMIN-2), so `sortBy` here only
 * controls a *secondary* filter concern (kept validated for defense in depth / future
 * non-cursor views), not the keyset's actual ordering key.
 */
abstract class BaseAdminFilterDto {
  @ApiPropertyOptional({
    description: "Opaque cursor from a previous page's nextCursor.",
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ description: 'Page size (default 20, max 100)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ description: 'Free-text search' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'ISO date, inclusive lower bound' })
  @IsOptional()
  @IsString()
  dateFrom?: string;

  @ApiPropertyOptional({ description: 'ISO date, inclusive upper bound' })
  @IsOptional()
  @IsString()
  dateTo?: string;

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'] })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC' = 'DESC';
}

const USER_SORTABLE_COLUMNS = [
  'createdAt',
  'username',
  'email',
  'firstName',
  'lastName',
] as const;

export class AdminUserFilterDto extends BaseAdminFilterDto {
  @ApiPropertyOptional({ enum: ['user', 'admin', 'moderator', 'banned'] })
  @IsOptional()
  @IsIn(['user', 'admin', 'moderator', 'banned'])
  role?: 'user' | 'admin' | 'moderator' | 'banned';

  @ApiPropertyOptional({ enum: USER_SORTABLE_COLUMNS })
  @IsOptional()
  @IsIn(USER_SORTABLE_COLUMNS)
  sortBy?: (typeof USER_SORTABLE_COLUMNS)[number] = 'createdAt';
}

const POST_SORTABLE_COLUMNS = [
  'createdAt',
  'likeCount',
  'replyCount',
  'repostCount',
  'viewCount',
] as const;

export class AdminPostFilterDto extends BaseAdminFilterDto {
  @ApiPropertyOptional({ enum: POST_SORTABLE_COLUMNS })
  @IsOptional()
  @IsIn(POST_SORTABLE_COLUMNS)
  sortBy?: (typeof POST_SORTABLE_COLUMNS)[number] = 'createdAt';
}

const AUDIT_SORTABLE_COLUMNS = [
  'createdAt',
  'action',
  'resource',
  'severity',
  'outcome',
] as const;

export class AdminAuditFilterDto extends BaseAdminFilterDto {
  @ApiPropertyOptional({ enum: AUDIT_SORTABLE_COLUMNS })
  @IsOptional()
  @IsIn(AUDIT_SORTABLE_COLUMNS)
  sortBy?: (typeof AUDIT_SORTABLE_COLUMNS)[number] = 'createdAt';

  @ApiPropertyOptional({ description: 'Filter by acting user id' })
  @IsOptional()
  @IsString()
  actorId?: string;

  @ApiPropertyOptional({ description: 'Filter by AuditAction' })
  @IsOptional()
  @IsString()
  action?: string;

  @ApiPropertyOptional({ description: 'Filter by AuditResource' })
  @IsOptional()
  @IsString()
  resource?: string;

  @ApiPropertyOptional({ enum: ['INFO', 'WARN', 'CRITICAL'] })
  @IsOptional()
  @IsIn(['INFO', 'WARN', 'CRITICAL'])
  severity?: 'INFO' | 'WARN' | 'CRITICAL';

  @ApiPropertyOptional({ enum: ['SUCCESS', 'FAILURE'] })
  @IsOptional()
  @IsIn(['SUCCESS', 'FAILURE'])
  outcome?: 'SUCCESS' | 'FAILURE';
}
