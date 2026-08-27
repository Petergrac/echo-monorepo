import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { FeedService } from '../../modules/posts/services/feed.service';

//* Flushes Redis-buffered post view-count increments (FEED-5/FEED-6) into Postgres as one
//* bulk UPDATE, on a much shorter interval than the other cleanup tasks since views should
//* reflect reasonably promptly.
@Injectable()
export class FlushViewCountsTask {
  private readonly logger = new Logger(FlushViewCountsTask.name);
  constructor(private readonly feedService: FeedService) {}

  @Cron('*/1 * * * *')
  async handleCron() {
    try {
      await this.feedService.flushViewCounts();
    } catch (error) {
      this.logger.error('Error flushing buffered view counts', error);
    }
  }
}
