import { Module } from '@nestjs/common';
import { BrowserService } from './browser.service';
import { RateLimiterService } from './rate-limiter.service';

@Module({
  providers: [BrowserService, RateLimiterService],
  exports: [BrowserService, RateLimiterService],
})
export class BrowserModule {}
