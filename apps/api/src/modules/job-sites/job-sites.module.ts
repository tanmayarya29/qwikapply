import { Module } from '@nestjs/common';
import { AtsModule } from '../ats/ats.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { CompanyBoardsService } from './company-boards.service';
import { JobSitesController } from './job-sites.controller';
import { JobSitesService } from './job-sites.service';

@Module({ imports: [AtsModule, DiscoveryModule], controllers: [JobSitesController], providers: [JobSitesService, CompanyBoardsService], exports: [JobSitesService] })
export class JobSitesModule {}
