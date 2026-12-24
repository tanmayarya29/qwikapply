import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PlanService } from './plan.service';
import { stripeClientProvider } from './stripe.provider';

/** Global so autopilot/discovery can inject PlanService without importing this module. */
@Global()
@Module({
  imports: [PrismaModule],
  controllers: [BillingController],
  providers: [stripeClientProvider, PlanService, BillingService],
  exports: [PlanService, BillingService],
})
export class BillingModule {}
