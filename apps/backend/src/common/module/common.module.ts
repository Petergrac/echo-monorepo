import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AuditLogService } from '../services/audit.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLog } from '../../modules/auth/entities/audit-log.entity';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from '../controllers/healthcare.controller';
import { HttpModule } from '@nestjs/axios';
import { AuditProcessor } from '../queue/audit.processor';
import { MediaCleanupProcessor } from '../queue/media-cleanup.processor';
import { AuditTrailInterceptor } from '../interceptors/audit-trail.interceptor';
import { CacheService } from '../services/cache.service';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([AuditLog]),
    TerminusModule,
    HttpModule,
    CloudinaryModule,
  ],
  controllers: [HealthController],
  providers: [
    AuditLogService,
    AuditProcessor,
    MediaCleanupProcessor,
    CacheService,
    { provide: APP_INTERCEPTOR, useClass: AuditTrailInterceptor },
  ],
  exports: [AuditLogService, CacheService, TerminusModule],
})
export class CommonModule {}
