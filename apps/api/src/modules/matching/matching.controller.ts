import { ApiAcceptedResponse } from '@nestjs/swagger';
import { MatchingStartedDto } from './dto/matching-response.dto';
import { Controller, HttpCode, HttpException, HttpStatus, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { MatchingService } from './matching.service';

@Controller('matching')
export class MatchingController {
  constructor(private readonly matching: MatchingService) {}

  /** Re-run matching for the current user (at most once per 10 minutes). Runs in the background. */
  @Post('run')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: MatchingStartedDto })
  async run(@CurrentUser('sub') userId: string) {
    const started = await this.matching.requestRun(userId);
    if (!started) {
      throw new HttpException('Matching was run recently; try again in a few minutes', HttpStatus.TOO_MANY_REQUESTS);
    }
    return { started: true };
  }
}
