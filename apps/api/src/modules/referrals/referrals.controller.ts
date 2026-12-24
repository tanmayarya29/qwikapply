import { ApiOkResponse } from '@nestjs/swagger';
import { ReferralsDto } from './dto/referral-response.dto';
import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ReferralsService } from './referrals.service';

@Controller('referrals')
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get()
  @ApiOkResponse({ type: ReferralsDto })
  get(@CurrentUser('sub') userId: string) {
    return this.referrals.get(userId);
  }
}
