import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ProviderCredentialResolver } from './credential-resolver';
import { LlmConfigService } from './llm-config.service';
import { LlmController } from './llm.controller';
import { LlmService } from './llm.service';
import { LLM_PROVIDERS } from './llm.types';
import { AnthropicProvider } from './providers/anthropic.provider';
import { BedrockProvider } from './providers/bedrock.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { OpenAiProvider } from './providers/openai.provider';
import { ClaudeCodeProvider } from './providers/claude-code.provider';
import { GroqProvider, OpenRouterProvider } from './providers/free.providers';
import { OllamaProvider } from './providers/ollama.provider';

/** To add a provider: write a class implementing LlmProvider and append it here. */
const PROVIDER_CLASSES = [AnthropicProvider, GeminiProvider, OpenAiProvider, BedrockProvider, OllamaProvider, ClaudeCodeProvider, GroqProvider, OpenRouterProvider];

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [LlmController],
  providers: [
    ProviderCredentialResolver,
    LlmConfigService,
    ...PROVIDER_CLASSES,
    {
      provide: LLM_PROVIDERS,
      useFactory: (...providers: unknown[]) => providers,
      inject: PROVIDER_CLASSES,
    },
    LlmService,
  ],
  exports: [LLM_PROVIDERS, LlmService, LlmConfigService, ProviderCredentialResolver],
})
export class LlmModule {}
