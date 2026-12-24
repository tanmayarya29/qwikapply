import { Module } from '@nestjs/common';
import { ScraperService } from './scraper.service';
import { ScraperController } from './scraper.controller';
import { SearchModule } from '../search/search.module';
import { BrowserModule } from '../browser/browser.module';
import { MatchingModule } from '../matching/matching.module';
import { ApplicationsModule } from '../applications/applications.module';

@Module({
  imports: [SearchModule, BrowserModule, ApplicationsModule, MatchingModule],
  providers: [ScraperService],
  controllers: [ScraperController],
  exports: [ScraperService],
})
export class ScraperModule {}
