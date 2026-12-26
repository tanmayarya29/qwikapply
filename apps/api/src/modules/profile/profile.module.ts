import { Module } from '@nestjs/common';
import { ApplicationProfileService } from './application-profile.service';
import { SiteProfileService } from './site-profile.service';
import { ProfileController } from './profile.controller';

@Module({
  controllers: [ProfileController],
  providers: [ApplicationProfileService, SiteProfileService],
  exports: [ApplicationProfileService, SiteProfileService],
})
export class ProfileModule {}
