import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { LLM_PROVIDERS, LLM_TASKS, LlmProvider, LlmTask, RouteEntry } from './llm.types';

export type AnthropicEffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AiRoutingSettings {
  default: RouteEntry[];
  tasks: Partial<Record<LlmTask, RouteEntry[]>>;
  anthropic: {
    serverFallback: boolean;
    effort?: Partial<Record<LlmTask, AnthropicEffortLevel>>;
  };
  timeoutMs: number;
}

const CACHE_TTL_MS = 30_000;
const PROVIDER_PREFERENCE = ['anthropic', 'gemini', 'openai', 'bedrock'];
const DEFAULT_MODELS: Record<string, string> = {
  anthropic: 'claude-opus-5-5',
  gemini: 'gemini-3.6-flash',
  openai: 'gpt-5-mini',
  bedrock: 'anthropic.claude-opus-5-5',
};
/**
 * Google counts its limits per model, so work moves to the next one when a model is used up for the day. Scoring jobs has
 * a first model of its own: autopilot cannot apply without scores, and tailoring resumes must not use that quota up.
 */
const GEMINI_SCORING = ['gemini-helium', 'gemini-3.5-flash-lite'];
const GEMINI_GENERAL = ['gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
const DEFAULT_EMBED_ROUTE = 'gemini:gemini-embedding-001,openai:text-embedding-3-small';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

@Injectable()
export class LlmConfigService {
  private readonly logger = new Logger(LlmConfigService.name);
  /** Only what is stored: the default route also depends on whose keys are in use, so it is worked out on every call. */
  private cache: { value: Partial<AiRoutingSettings>; at: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly env: ConfigService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Providers are resolved lazily because providers themselves depend on this service. */
  private providers(): LlmProvider[] {
    try {
      return this.moduleRef.get<LlmProvider[]>(LLM_PROVIDERS, { strict: false }) ?? [];
    } catch {
      return [];
    }
  }

  async get(): Promise<AiRoutingSettings> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) return this.withDefaults(this.cache.value);
    let stored: Partial<AiRoutingSettings> = {};
    try {
      const row = await this.prisma.aiRoutingConfig.findUnique({ where: { id: 'default' } });
      if (row?.config && typeof row.config === 'object' && !Array.isArray(row.config)) stored = row.config as Partial<AiRoutingSettings>;
    } catch (err: any) {
      this.logger.warn(`Could not load AiRoutingConfig, using defaults: ${err?.message}`);
    }
    this.cache = { value: stored, at: Date.now() };
    return this.withDefaults(stored);
  }

  async getRoute(task: LlmTask): Promise<RouteEntry[]> {
    const cfg = await this.get();
    const taskRoute = cfg.tasks?.[task];
    if (taskRoute?.length) return taskRoute;
    return this.cache?.value.default?.length ? cfg.default : this.envDefaultRoute(task);
  }

  /** Embedding route: stored `tasks.embedding`, else AI_EMBED_ROUTE, else the built-in default. */
  async getEmbedRoute(): Promise<RouteEntry[]> {
    const cfg = await this.get();
    const stored = cfg.tasks?.embedding;
    if (stored?.length) return stored;
    return parseRoute(this.env.get<string>('AI_EMBED_ROUTE')) ?? parseRoute(DEFAULT_EMBED_ROUTE)!;
  }

  async save(config: Partial<AiRoutingSettings>, userId?: string): Promise<AiRoutingSettings> {
    const ids = new Set(this.providers().map((p) => p.id));
    const check = (entries: RouteEntry[] | undefined, where: string) => {
      for (const e of entries ?? []) {
        if (!e?.provider || !e?.model) throw new BadRequestException(`${where}: provider and model are required`);
        if (!ids.has(e.provider)) throw new BadRequestException(`${where}: unknown provider "${e.provider}"`);
      }
    };
    check(config.default, 'default');
    for (const [task, entries] of Object.entries(config.tasks ?? {})) {
      if (!LLM_TASKS.includes(task as LlmTask)) throw new BadRequestException(`Unknown task "${task}"`);
      check(entries, `tasks.${task}`);
    }
    for (const [task, effort] of Object.entries(config.anthropic?.effort ?? {})) {
      if (!LLM_TASKS.includes(task as LlmTask)) throw new BadRequestException(`Unknown task "${task}" in effort`);
      if (!EFFORTS.includes(effort as string)) throw new BadRequestException(`Invalid effort "${effort}"`);
    }
    if (config.timeoutMs !== undefined && !(config.timeoutMs >= 1000 && config.timeoutMs <= 600_000)) {
      throw new BadRequestException('timeoutMs must be between 1000 and 600000');
    }

    const value = this.withDefaults(config);
    const json = JSON.parse(
      JSON.stringify({
        default: config.default ?? [],
        tasks: config.tasks ?? {},
        anthropic: config.anthropic ?? {},
        ...(config.timeoutMs ? { timeoutMs: config.timeoutMs } : {}),
      }),
    ) as Prisma.InputJsonValue;
    await this.prisma.aiRoutingConfig.upsert({
      where: { id: 'default' },
      create: { id: 'default', config: json, updatedBy: userId },
      update: { config: json, updatedBy: userId },
    });
    this.cache = { value: config, at: Date.now() };
    return value;
  }

  invalidate() {
    this.cache = null;
  }

  private withDefaults(stored: Partial<AiRoutingSettings>): AiRoutingSettings {
    const envTimeout = Number(this.env.get('AI_TIMEOUT_MS'));
    return {
      default: stored.default?.length ? stored.default : this.envDefaultRoute(),
      tasks: stored.tasks ?? {},
      anthropic: {
        serverFallback: stored.anthropic?.serverFallback ?? true,
        effort: stored.anthropic?.effort,
      },
      timeoutMs: stored.timeoutMs ?? (envTimeout > 0 ? envTimeout : 60_000),
    };
  }

  private envDefaultRoute(task?: LlmTask): RouteEntry[] {
    const parsed = parseRoute(this.env.get<string>('AI_DEFAULT_ROUTE'));
    if (parsed) return parsed;
    const configured = this.providers().filter((p) => p.isConfigured()).map((p) => p.id);
    return PROVIDER_PREFERENCE
      .filter((id) => configured.includes(id))
      .concat(configured.filter((id) => !PROVIDER_PREFERENCE.includes(id)))
      .filter((id) => DEFAULT_MODELS[id])
      .flatMap((id) => {
        const models = id !== 'gemini' ? [DEFAULT_MODELS[id]] : task === 'job_match' ? GEMINI_SCORING : GEMINI_GENERAL;
        return models.map((model) => ({ provider: id, model }));
      });
  }
}

/** Parses "provider:model,provider:model"; null when empty/invalid. */
function parseRoute(raw: string | undefined): RouteEntry[] | null {
  if (!raw) return null;
  const entries = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf(':');
      return i > 0 ? { provider: s.slice(0, i), model: s.slice(i + 1) } : null;
    })
    .filter((e): e is RouteEntry => !!e && !!e.model);
  return entries.length ? entries : null;
}
