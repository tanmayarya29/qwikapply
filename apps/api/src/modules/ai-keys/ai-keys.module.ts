import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AiKeysController } from './ai-keys.controller';
import { AiKeysService } from './ai-keys.service';
import { KeyVerifier } from './key-verifier';

// ProviderCredentialResolver comes from the global LlmModule; PlanService/AuditService are global too.
@Module({
  imports: [PrismaModule],
  controllers: [AiKeysController],
  providers: [AiKeysService, KeyVerifier],
})
export class AiKeysModule {}
