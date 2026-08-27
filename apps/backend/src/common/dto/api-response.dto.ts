import { ApiProperty } from '@nestjs/swagger';

export class ApiResponseDto<T> {
  @ApiProperty({ description: 'Whether the request was successful' })
  success: boolean;

  @ApiProperty({ description: 'Response message' })
  message: string;

  @ApiProperty({ description: 'Response data', required: false })
  data?: T;

  @ApiProperty({ description: 'Error details if any', required: false })
  error?: string;

  @ApiProperty({ description: 'Timestamp of response' })
  timestamp: Date;
}

/**
 * Swagger shape for `ApiPaginatedResponse`. The array key name varies per endpoint
 * (`posts`, `notifications`, `replies`, ...) and is overridden by that decorator; this
 * documents the pagination metadata, matching the real `PageMeta` shape every paginated
 * endpoint returns under its `pagination` field.
 */
export class PaginatedResponseDto<T> {
  @ApiProperty({ description: 'Array of items' })
  items: T[];

  @ApiProperty({ description: 'Current page number' })
  currentPage: number;

  @ApiProperty({ description: 'Total number of pages' })
  totalPages: number;

  @ApiProperty({ description: 'Total number of items' })
  totalItems: number;

  @ApiProperty({ description: 'Whether there is a next page' })
  hasNextPage: boolean;

  @ApiProperty({ description: 'Whether there is a previous page' })
  hasPrevPage: boolean;

  @ApiProperty({ description: 'Number of items per page' })
  limit: number;
}
