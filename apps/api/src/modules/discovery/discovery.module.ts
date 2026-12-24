import { Module } from '@nestjs/common';
import { AtsModule } from '../ats/ats.module';
import { MatchingModule } from '../matching/matching.module';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';

@Module({
  imports: [AtsModule, MatchingModule],
  controllers: [DiscoveryController],
  providers: [DiscoveryService],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
