import { Module } from '@nestjs/common';
import { ApplicationProfileService } from './application-profile.service';
import { ProfileController } from './profile.controller';

@Module({
  controllers: [ProfileController],
  providers: [ApplicationProfileService],
  exports: [ApplicationProfileService],
})
export class ProfileModule {}
