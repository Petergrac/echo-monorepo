import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Query,
  Body,
  Param,
  Req,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  HealthCheck,
  HealthCheckService,
  TypeOrmHealthIndicator,
} from '@nestjs/terminus';
import { AdminService } from '../services/admin.service';
import { AdminPermissionGuard } from '../../../common/guards/admin-permission.guard';
import {
  RequireAdmin,
  RequireModerator,
} from '../../../common/decorators/admin-action.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import type { Request } from 'express';
import {
  AdminAuditFilterDto,
  AdminPostFilterDto,
  AdminUserFilterDto,
} from '../dto/admin-filter.dto';

/** Every mutation the acting admin/moderator id is derived from, never trusted client input. */
function actorId(req: Request): string {
  return (req.user as { userId: string }).userId;
}

@Controller('admin')
@UseGuards(JwtAuthGuard, AdminPermissionGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly health: HealthCheckService,
    private readonly db: TypeOrmHealthIndicator,
  ) {}

  //* ==================== SYSTEM DASHBOARD ====================
  @RequireModerator()
  @Get('dashboard')
  async getDashboard() {
    return this.adminService.getSystemMetrics();
  }

  @RequireModerator()
  @Get('stats/daily')
  async getDailyStats(@Query('days') days: number = 7) {
    return this.adminService.getDailyStats(days);
  }

  //* ==================== USER MANAGEMENT ====================
  @RequireModerator()
  @Get('users')
  async getAllUsers(@Query() filters: AdminUserFilterDto) {
    return this.adminService.getAllUsers(filters);
  }

  @RequireModerator()
  @Get('users/:id')
  async getUserDetails(@Param('id', new ParseUUIDPipe()) userId: string) {
    return this.adminService.getUserDetails(userId);
  }

  @RequireAdmin()
  @Throttle({ default: { ttl: 10000, limit: 10 } })
  @Post('users/:id/ban')
  async banUser(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) userId: string,
    @Body('reason') reason?: string,
  ) {
    return this.adminService.banUser(userId, actorId(req), reason);
  }

  @RequireAdmin()
  @Throttle({ default: { ttl: 10000, limit: 10 } })
  @Post('users/:id/unban')
  async unbanUser(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) userId: string,
  ) {
    return this.adminService.unbanUser(userId, actorId(req));
  }

  @RequireAdmin()
  @Throttle({ default: { ttl: 10000, limit: 10 } })
  @Patch('users/:id/role')
  async updateUserRole(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) userId: string,
    @Body('role') role: 'admin' | 'moderator' | 'user',
  ) {
    return this.adminService.updateUserRole(userId, role, actorId(req));
  }

  //* ==================== POST MANAGEMENT ====================
  @RequireModerator()
  @Get('posts')
  async getAllPosts(@Query() filters: AdminPostFilterDto) {
    return this.adminService.getAllPosts(filters);
  }

  @RequireModerator()
  @Get('posts/:id')
  async getPostDetails(@Param('id', new ParseUUIDPipe()) postId: string) {
    return this.adminService.getPostDetails(postId);
  }

  //* Default admin/moderator action: SOFT hide (restorable). Hard-purge is separate
  //* and admin-only (ADMIN-3).
  @RequireModerator()
  @Throttle({ default: { ttl: 10000, limit: 20 } })
  @Delete('posts/:id')
  async hidePost(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) postId: string,
    @Body('reason') reason?: string,
  ) {
    return this.adminService.hidePostAsAdmin(postId, actorId(req), reason);
  }

  @RequireAdmin()
  @Throttle({ default: { ttl: 10000, limit: 10 } })
  @Delete('posts/:id/purge')
  async purgePost(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) postId: string,
    @Body('reason') reason?: string,
  ) {
    return this.adminService.hardPurgePost(postId, actorId(req), reason);
  }

  @RequireModerator()
  @Throttle({ default: { ttl: 10000, limit: 20 } })
  @Post('posts/:id/restore')
  async restorePost(
    @Req() req: Request,
    @Param('id', new ParseUUIDPipe()) postId: string,
  ) {
    return this.adminService.restorePost(postId, actorId(req));
  }

  //* ==================== AUDIT LOGS ====================
  @RequireModerator()
  @Get('audit-logs')
  async getAuditLogs(@Query() filters: AdminAuditFilterDto) {
    return this.adminService.getAuditLogs(filters);
  }

  //* ==================== SYSTEM HEALTH ====================
  @RequireModerator()
  @Get('health')
  @HealthCheck()
  getSystemHealth() {
    return this.health.check([() => this.db.pingCheck('database')]);
  }
}
