import { Module } from '@nestjs/common';
import { SponsorsService } from './sponsors.service';

@Module({ providers: [SponsorsService] })
export class SponsorsModule {}
