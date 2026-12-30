import { ApiCreatedResponse, ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';
import { AiProviderModelsDto, AiRoutingDto, AiTestOkDto, AiTestFailedDto } from './dto/llm-response.dto';
import { BadRequestException, Body, Controller, Get, Post, Put, Query } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { LlmConfigService } from './llm-config.service';
import { LlmService } from './llm.service';
import { LLM_PROVIDERS, LlmProvider } from './llm.types';
import { TestModelDto, UpdateRoutingDto } from './llm.dto';

@Controller('ai')
@Roles('admin')
export class LlmController {
  constructor(
    @Inject(LLM_PROVIDERS) private readonly providers: LlmProvider[],
    private readonly llm: LlmService,
    private readonly config: LlmConfigService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('models')
  @ApiOkResponse({ type: AiProviderModelsDto, isArray: true })
  async models() {
    const out: any[] = [];
    for (const p of this.providers) {
      const configured = p.isConfigured();
      if (!configured) {
        out.push({ provider: p.id, isConfigured: false, models: [] });
        continue;
      }
      let models: Awaited<ReturnType<LlmProvider['listModels']>> = [];
      try {
        models = await p.listModels();
      } catch {
        out.push({ provider: p.id, isConfigured: true, models: [] });
        continue;
      }
      out.push({
        provider: p.id,
        isConfigured: true,
        models: await Promise.all(
          models.map(async (m) => ({
            ...m,
            isConfigured: true,
            inCooldown: await this.llm.isInCooldown(p.id, m.id),
            cooldownRemainingMs: await this.llm.cooldownRemainingMs(p.id, m.id),
          })),
        ),
      });
    }
    return out;
  }

  @Get('routing')
  @ApiOkResponse({ type: AiRoutingDto })
  routing() {
    return this.config.get();
  }

  @Put('routing')
  @ApiOkResponse({ type: AiRoutingDto })
  async updateRouting(@CurrentUser('sub') userId: string, @Body() body: UpdateRoutingDto) {
    return this.config.save(body as any, userId);
  }

  @Post('test')
  @ApiExtraModels(AiTestOkDto, AiTestFailedDto)
  @ApiCreatedResponse({ schema: { oneOf: [{ $ref: getSchemaPath(AiTestOkDto) }, { $ref: getSchemaPath(AiTestFailedDto) }] } })
  async test(@Body() body: TestModelDto) {
    const started = Date.now();
    try {
      const text = await this.llm.generateText(
        'supervisor',
        'You are a connectivity probe. Reply with the single word: pong.',
        'ping',
        { maxTokens: 64, route: [{ provider: body.provider, model: body.model }] },
      );
      return { ok: true, latencyMs: Date.now() - started, text: text.slice(0, 200) };
    } catch (err: any) {
      if (err?.kind === 'auth' && /No LLM provider configured/.test(err.message)) {
        throw new BadRequestException(err.message);
      }
      return { ok: false, latencyMs: Date.now() - started, error: err?.message ?? String(err) };
    }
  }

  @Get('usage')
  async usage(@Query('days') daysRaw?: string) {
    const days = Math.min(90, Math.max(1, parseInt(daysRaw ?? '7', 10) || 7));
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);
    const [byProviderModel, byTask] = await Promise.all([
      this.prisma.llmUsage.groupBy({
        by: ['provider', 'model'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true, latencyMs: true },
      }),
      this.prisma.llmUsage.groupBy({
        by: ['task', 'provider', 'model', 'success'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true },
      }),
    ]);
    return { days, byProviderModel, byTask };
  }
}
