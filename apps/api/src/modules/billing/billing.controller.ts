import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { BillingOverviewDto, PlanLimitsDto, UrlResultDto } from './dto/billing-response.dto';
import { Body, Controller, Get, Headers, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { BillingService } from './billing.service';
import { CheckoutDto } from './billing.dto';
import { PlanService } from './plan.service';

@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly plans: PlanService,
  ) {}

  @Get()
  @ApiOkResponse({ type: BillingOverviewDto })
  overview(@CurrentUser('sub') userId: string) {
    return this.billing.overview(userId);
  }

  @Get('limits')
  @ApiOkResponse({ type: PlanLimitsDto })
  limits(@CurrentUser('sub') userId: string) {
    return this.plans.limits(userId);
  }

  @Post('checkout')
  @ApiCreatedResponse({ type: UrlResultDto })
  checkout(@CurrentUser('sub') userId: string, @Body() dto: CheckoutDto) {
    return this.billing.createCheckout(userId, dto.plan);
  }

  @Post('portal')
  @ApiCreatedResponse({ type: UrlResultDto })
  portal(@CurrentUser('sub') userId: string) {
    return this.billing.createPortal(userId);
  }

  /** Stripe calls this; authenticity comes from the signature over the raw body, not a JWT. */
  @Public()
  @Post('webhook')
  webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    return this.billing.handleWebhook(req.rawBody, signature);
  }
}
