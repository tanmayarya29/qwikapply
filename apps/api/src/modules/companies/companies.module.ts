import { Module } from '@nestjs/common';
import { CompaniesService } from './companies.service';
import { AtsModule } from '../ats/ats.module';
import { CompaniesController } from './companies.controller';

@Module({
  imports: [AtsModule],
  controllers: [CompaniesController],
  providers: [CompaniesService],
  exports: [CompaniesService],
})
export class CompaniesModule {}
