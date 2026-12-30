import { BadRequestException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { ProviderCredentialResolver } from '../llm/credential-resolver';
import { LlmConfigService } from '../llm/llm-config.service';
import { LlmService } from '../llm/llm.service';
import { LLM_PROVIDERS, LlmError, LlmProvider, ModelInfo } from '../llm/llm.types';
import {
  AUTO, CLAUDE, CONNECTIONS, ConnectionId, DEFAULT_CLAUDE_CAP, FIRST_MODEL, KINDS, MAX_CHAIN, OwnModels, chainOf, isModelName, readOwnModels,
} from '../llm/own-models';
import { findClaude } from '../llm/providers/claude-code.provider';
import { isFree } from '../llm/providers/free.providers';
import { MatchingService } from '../matching/matching.service';
import { PrismaService } from '../prisma/prisma.service';
import type { OwnAiConnectionDto, OwnAiDto, SaveOwnAiDto, ScoreComparisonDto } from './own-ai.dto';

const NEEDS_KEY: ConnectionId[] = ['groq', 'openrouter'];
const LISTS_TTL_MS = 5 * 60_000;
const COMPARISON_TTL_S = 30 * 24 * 3600;
/** After this a comparison that says it is running was cut off by a restart. */
const COMPARING_TTL_S = 30 * 60;

@Injectable()
export class OwnAiService {
  private readonly logger = new Logger(OwnAiService.name);
  private readonly lists = new Map<string, { at: number; models: ModelInfo[] }>();

  /** Overridable in tests. */
  findClaude = findClaude;

  constructor(
    @Inject(LLM_PROVIDERS) private readonly providers: LlmProvider[],
    private readonly prisma: PrismaService,
    private readonly creds: ProviderCredentialResolver,
    private readonly config: LlmConfigService,
    private readonly llm: LlmService,
    private readonly matching: MatchingService,
    private readonly store: EphemeralStoreService,
    private readonly audit: AuditService,
  ) {}

  async get(userId: string): Promise<OwnAiDto> {
    if (!(await this.creds.isOwner(userId))) return { available: false, connections: [], work: [], claudeDailyCap: DEFAULT_CLAUDE_CAP, claudeUsedToday: 0, comparison: null };
    const own = await this.stored(userId);
    const [connections, claudeUsedToday, comparison] = await Promise.all([
      Promise.all(CONNECTIONS.map((id) => this.connection(userId, id, own))),
      this.llm.planUsedToday(userId),
      this.store.get(comparisonKey(userId)),
    ]);
    return {
      available: true, connections, claudeUsedToday, claudeDailyCap: own.claudeDailyCap,
      work: KINDS.map((kind) => ({ kind, chain: chainOf(own, kind), custom: !!own.chains[kind] })),
      comparison: comparison ? (JSON.parse(comparison) as ScoreComparisonDto) : null,
    };
  }

  async save(userId: string, dto: SaveOwnAiDto, ip?: string): Promise<OwnAiDto> {
    await this.ownerOnly(userId);
    const before = await this.stored(userId);
    const own: OwnModels = { ...before, on: { ...before.on }, chains: { ...before.chains } };
    for (const [id, on] of Object.entries(dto.on ?? {})) {
      if (!(CONNECTIONS as readonly string[]).includes(id) || typeof on !== 'boolean') throw new BadRequestException(`Unknown connection "${id}"`);
      own.on[id as ConnectionId] = on;
    }
    if (!CONNECTIONS.some((id) => own.on[id])) throw new BadRequestException('Keep at least one connection on.');
    if (dto.kind && dto.chain) {
      if (dto.chain.length > MAX_CHAIN) throw new BadRequestException(`At most ${MAX_CHAIN} models.`);
      for (const e of dto.chain) checkEntry(e.provider, e.model);
      if (dto.chain.length) own.chains[dto.kind] = dto.chain.map(({ provider, model }) => ({ provider, model }));
      else delete own.chains[dto.kind];
    }
    if (dto.claudeDailyCap !== undefined) own.claudeDailyCap = dto.claudeDailyCap;

    const config = own as unknown as Prisma.InputJsonValue;
    await this.prisma.aiModelSettings.upsert({ where: { userId }, create: { userId, config }, update: { config } });
    this.creds.invalidate(userId);
    if (dto.on) await this.audit.record({ userId, actor: userId, action: AuditAction.AiModelsChanged, target: userId, meta: { on: own.on }, ip });
    return this.get(userId);
  }

  async test(userId: string, provider: ConnectionId, model: string): Promise<{ working: boolean; message: string }> {
    await this.ownerOnly(userId);
    checkEntry(provider, model);
    const [first] = model === AUTO ? (await this.config.getRoute('supervisor')) : [{ provider, model }];
    if (!first) return { working: false, message: 'No key is saved.' };
    const started = Date.now();
    try {
      await this.creds.runWithUser(userId, () => this.llm.generateText('supervisor', 'This is a connection test. Reply with the single word: pong.', 'ping', { userId, maxTokens: 200, route: [first] }), provider);
      return { working: true, message: `It answered in ${((Date.now() - started) / 1000).toFixed(1)} seconds.` };
    } catch (err) {
      return { working: false, message: this.inWords(err) };
    }
  }

  /** The model on this computer can be compared before it is switched on, as nothing leaves the computer. Others get the resume, so they must be on. */
  async compare(userId: string, provider: ConnectionId, model: string): Promise<OwnAiDto> {
    await this.ownerOnly(userId);
    checkEntry(provider, model);
    if (model === AUTO) throw new BadRequestException('Pick one model.');
    if (provider !== 'ollama' && !(await this.stored(userId)).on[provider]) throw new BadRequestException('Switch this connection on first: comparing sends it your resume.');
    const lock = `ai-compare:${userId}`;
    if (!(await this.store.acquireLock(lock, COMPARING_TTL_S))) throw new BadRequestException('A comparison is already running.');
    const base = { provider, model };
    await this.store.set(comparisonKey(userId), JSON.stringify({ ...base, state: 'running' }), COMPARING_TTL_S);
    void this.creds
      .runWithUser(userId, () => this.matching.compareScores(userId, { provider, model }), provider === 'ollama' ? 'ollama' : undefined)
      .then((r): ScoreComparisonDto => (r ? { ...base, state: 'done', ...r } : { ...base, state: 'failed', problem: 'There are not enough scored jobs yet.' }))
      .catch((err): ScoreComparisonDto => ({ ...base, state: 'failed', problem: this.inWords(err) }))
      .then((result) => this.store.set(comparisonKey(userId), JSON.stringify(result), COMPARISON_TTL_S))
      .catch((err) => this.logger.warn(`Could not keep a comparison: ${(err as Error).message}`))
      .finally(() => void this.store.releaseLock(lock).catch(() => undefined));
    return this.get(userId);
  }

  private async connection(userId: string, id: ConnectionId, own: OwnModels): Promise<OwnAiConnectionDto> {
    const needsKey = NEEDS_KEY.includes(id);
    const key = needsKey ? await this.prisma.userProviderKey.findUnique({ where: { userId_provider: { userId, provider: id } }, select: { hint: true } }) : null;
    let problem: string | null = null;
    let models: ModelInfo[] = [];
    if (needsKey && !key) problem = 'Add your key first.';
    else if (id === CLAUDE && !this.findClaude()) problem = 'Claude Code is not installed on this computer.';
    else {
      try {
        models = await this.modelsOf(userId, id);
        if (id === 'ollama' && !models.length) problem = `No model is downloaded. In Terminal, run: ollama pull ${FIRST_MODEL.ollama}`;
        else if (id !== 'ollama' && id !== 'gemini' && !models.length) problem = 'No models are available for this connection right now.';
        if (id === 'gemini' && !(await this.creds.runWithUser(userId, async () => this.provider(id).isConfigured()))) problem = 'No key is saved.';
      } catch (err) {
        this.logger.debug(`No list of models from ${id}: ${(err as Error).message}`);
        if (id === 'ollama') problem = 'Ollama is not running. Open the Ollama app.';
        else models = [{ id: FIRST_MODEL[id], name: FIRST_MODEL[id], provider: id }];
      }
    }
    if (id === 'gemini') models = [{ id: AUTO, name: 'Gemini, the usual models', provider: id }, ...models];
    return {
      id, on: own.on[id], ready: !problem, problem, needsKey, keyHint: key?.hint ?? null,
      models: await this.creds.runWithUser(userId, () => Promise.all(models.map(async (m) => {
        const ms = m.id === AUTO ? 0 : await this.llm.cooldownRemainingMs(id, m.id);
        return { id: m.id, name: m.name, restingUntil: ms > 0 ? new Date(Date.now() + ms).toISOString() : null };
      }))),
    };
  }

  private async modelsOf(userId: string, id: ConnectionId): Promise<ModelInfo[]> {
    const key = `${userId}:${id}`;
    const known = this.lists.get(key);
    if (known && id !== 'ollama' && Date.now() - known.at < LISTS_TTL_MS) return known.models;
    const all = await this.creds.runWithUser(userId, () => this.provider(id).listModels(), id);
    const models = all.filter((m) => !m.embedding && isModelName(m.id)).sort((a, b) => Number(b.id === FIRST_MODEL[id]) - Number(a.id === FIRST_MODEL[id]));
    this.lists.set(key, { at: Date.now(), models });
    return models;
  }

  private provider(id: string): LlmProvider {
    return this.providers.find((p) => p.id === id)!;
  }

  private async stored(userId: string): Promise<OwnModels> {
    return readOwnModels((await this.prisma.aiModelSettings.findUnique({ where: { userId }, select: { config: true } }))?.config);
  }

  private async ownerOnly(userId: string) {
    if (!(await this.creds.isOwner(userId))) throw new ForbiddenException('Only the owner of the computer QwikApply runs on can choose its AI models.');
  }

  private inWords(err: unknown): string {
    const e = err instanceof LlmError ? err : null;
    if (e?.kind === 'rate_limit') return e.retryAfterMs ? `Its limit is used up. It is back in about ${wait(e.retryAfterMs)}.` : 'Its limit is used up for now.';
    if (e?.kind === 'timeout') return 'It took too long to answer.';
    const cause = e?.cause instanceof LlmError ? e.cause : e;
    if (/No LLM provider configured/.test(cause?.message ?? '')) return 'It is not ready: a key is missing.';
    return `It did not work: ${(cause?.message ?? String((err as Error)?.message ?? err)).slice(0, 200)}`;
  }
}

const comparisonKey = (userId: string) => `ai-comparison:${userId}`;
const wait = (ms: number) => (ms < 90_000 ? 'a minute' : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 3_600_000)} hours`);

function checkEntry(provider: string, model: string) {
  if (!(CONNECTIONS as readonly string[]).includes(provider)) throw new BadRequestException(`Unknown connection "${provider}"`);
  if (!isModelName(model) || (model === AUTO && provider !== 'gemini')) throw new BadRequestException('Pick a model.');
  if (provider === 'openrouter' && !isFree(model)) throw new BadRequestException('Only free OpenRouter models can be used.');
}
