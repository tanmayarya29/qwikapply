import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JobSitesDto, LeadApplicationDto } from './dto/job-sites.dto';
import { JobSitesService } from './job-sites.service';

@Controller('job-sites')
export class JobSitesController {
  constructor(private readonly sites: JobSitesService) {}

  /** Jobs from Instahyre, Naukri and Foundit alert emails. */
  @Get()
  @ApiOkResponse({ type: JobSitesDto })
  get(@CurrentUser('sub') userId: string) {
    return this.sites.get(userId);
  }

  /** Takes the same role on the company's own board as one of the user's jobs. Applying follows the usual rules. */
  @Post('leads/:id/company-posting')
  @HttpCode(200)
  @ApiOkResponse({ type: LeadApplicationDto })
  companyPosting(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.sites.takeCompanyPosting(userId, id);
  }

  /** The user applied on the job site: track it like any other application. */
  @Post('leads/:id/applied')
  @HttpCode(200)
  @ApiOkResponse({ type: LeadApplicationDto })
  applied(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.sites.applied(userId, id);
  }
}
