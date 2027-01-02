import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import Ajv, { ValidateFunction } from 'ajv';
import { PrismaService } from '../prisma/prisma.service';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { LlmConfigService } from './llm-config.service';
import { ProviderCredentialResolver } from './credential-resolver';
import { CLAUDE, dayOf, nextMidnight, ownRoute } from './own-models';
import {
  EmbedResult, JsonSchema, LLM_PROVIDERS, LlmError, LlmProvider, LlmRequest, LlmResponse, LlmTask, RouteEntry,
} from './llm.types';

export interface LlmCallOpts {
  userId?: string;
  maxTokens?: number;
  route?: RouteEntry[];
  /** Told which model gave the answer. */
  onAnswer?: (by: RouteEntry) => void;
  /** For background work that may take longer than the configured time limit. */
  minTimeoutMs?: number;
}

export interface GenerateOptions {
  /** Restrict to this entry (with retries, no failover). Used by agent loops. */
  pin?: RouteEntry;
}

const EMBED_BATCH_SIZE = 100;
const MAX_RETRIES = 2;
const BACKOFF_BASE_MS = 500;
const MAX_INLINE_RATE_LIMIT_WAIT_MS = 10_000;
const DEFAULT_COOLDOWN_MS = 60_000;

/** Strips markdown fences and surrounding prose from a model's JSON output. */
export function parseJsonLoose(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?\s*\n?/gi, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const starts = [cleaned.indexOf('{'), cleaned.indexOf('[')].filter((i) => i >= 0);
    if (starts.length) {
      const start = Math.min(...starts);
      const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
      if (end > start) return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw e;
  }
}

/**
 * Provider-agnostic LLM router. The only thing callers inject.
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private readonly ajv = new Ajv({ allErrors: true, strict: false });
  private readonly validators = new WeakMap<object, ValidateFunction>();

  /** Questions to the Claude plan today, per user: counted here, as usage rows are written after the answer. */
  private readonly planUse = new Map<string, { day: string; used: number }>();

  /** Replaceable in tests. */
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

  constructor(
    @Inject(LLM_PROVIDERS) private readonly providers: LlmProvider[],
    private readonly config: LlmConfigService,
    private readonly store: EphemeralStoreService,
    private readonly prisma: PrismaService,
    @Optional() private readonly creds?: ProviderCredentialResolver,
  ) {}

  // ---- public API ----------------------------------------------------

  async generate(req: LlmRequest, opts: GenerateOptions = {}): Promise<LlmResponse> {
    const { resp } = await this.execute<void>(req, opts.pin);
    return resp;
  }

  async generateText(task: LlmTask, system: string, user: string, opts: LlmCallOpts = {}): Promise<string> {
    const resp = await this.generate({
      task, system, messages: [{ role: 'user', parts: [{ type: 'text', text: user }] }], ...opts,
    });
    return resp.text;
  }

  async generateJSON<T>(
    task: LlmTask,
    system: string,
    user: string,
    schema: JsonSchema,
    opts: LlmCallOpts = {},
  ): Promise<T> {
    const req: LlmRequest = {
      task, system, jsonSchema: schema, messages: [{ role: 'user', parts: [{ type: 'text', text: user }] }], ...opts,
    };
    const validate = this.validatorFor(schema);
    const { value, resp: answer } = await this.execute<T>(req, undefined, (resp) => {
      let parsed: unknown;
      try {
        parsed = parseJsonLoose(resp.text);
      } catch (e: any) {
        return { errors: `Output was not valid JSON (${e.message})` };
      }
      if (!validate(parsed)) {
        return { errors: this.ajv.errorsText(validate.errors, { separator: '; ' }) };
      }
      return { value: parsed as T };
    });
    opts.onAnswer?.({ provider: answer.provider, model: answer.model });
    return value as T;
  }

  /**
   * Embeds texts via the 'embedding' route (providers without embed() are skipped), batching 100 per call.
   * All batches use the same route entry so the vectors are mutually comparable; if that entry fails
   * mid-way the whole call restarts on the next entry. Callers MUST store the returned `model`.
   */
  async embed(
    texts: string[],
    opts: { userId?: string; route?: RouteEntry[] } = {},
  ): Promise<{ vectors: number[][]; provider: string; model: string }> {
    return this.withUserKeys(opts.userId, () => this.embedInner(texts, opts));
  }

  /** Runs fn so provider key lookups (generate AND embed) see the user's BYOK keys; platform keys otherwise. */
  private withUserKeys<T>(userId: string | undefined, fn: () => Promise<T>): Promise<T> {
    return this.creds ? this.creds.runWithUser(userId, fn) : fn();
  }

  private async embedInner(
    texts: string[],
    opts: { userId?: string; route?: RouteEntry[] },
  ): Promise<{ vectors: number[][]; provider: string; model: string }> {
    if (!texts.length) return { vectors: [], provider: '', model: '' };
    const route = opts.route?.length ? opts.route : await this.config.getEmbedRoute();
    const entries: RouteEntry[] = [];
    let soonestCooldownMs: number | undefined;
    for (const e of route) {
      const p = this.provider(e.provider);
      if (!p?.embed || !p.isConfigured()) continue;
      const remaining = await this.cooldownRemainingMs(e.provider, e.model);
      if (remaining > 0) {
        soonestCooldownMs = Math.min(soonestCooldownMs ?? Infinity, remaining);
        continue;
      }
      entries.push(e);
    }
    if (!entries.length) {
      if (soonestCooldownMs !== undefined) {
        throw new LlmError('rate_limit', 'All embedding providers are cooling down', soonestCooldownMs);
      }
      throw new LlmError('auth', 'No embedding provider configured');
    }

    const cfg = await this.config.get();
    const failures: LlmError[] = [];
    const labels: string[] = [];
    for (const entry of entries) {
      const provider = this.provider(entry.provider)!;
      try {
        const vectors: number[][] = [];
        for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
          const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
          const res = await this.withRetries(entry, () => this.embedOnce(provider, entry, batch, opts.userId, cfg.timeoutMs));
          if (res.vectors.length !== batch.length) {
            throw new LlmError('invalid_output', `${entry.provider} returned ${res.vectors.length} vectors for ${batch.length} texts`);
          }
          vectors.push(...res.vectors);
        }
        return { vectors, provider: entry.provider, model: entry.model };
      } catch (e) {
        const err = e instanceof LlmError ? e : new LlmError('server', (e as any)?.message ?? String(e), undefined, e);
        failures.push(err);
        labels.push(`${entry.provider}:${entry.model} [${err.kind}] ${err.message.slice(0, 200)}`);
        this.logger.warn(`Embedding route ${entry.provider}:${entry.model} failed: ${err.kind} — ${err.message.slice(0, 200)}`);
      }
    }
    const last = failures[failures.length - 1];
    throw new LlmError(last.kind, `All embedding routes failed: ${labels.join(' | ')}`, last.retryAfterMs, last);
  }

  /** Whether this user's work can reach any AI at all, with their own key or the platform's. */
  isAvailableFor(userId: string): Promise<boolean> {
    return this.withUserKeys(userId, async () => this.providers.some((p) => p.isConfigured()));
  }

  /** When this user's work of one kind can use AI: null is now, a date is when the first used-up model is back. */
  async availability(userId: string, task: LlmTask): Promise<{ configured: boolean; availableAt: Date | null }> {
    return this.withUserKeys(userId, async () => {
      const waits: number[] = [];
      for (const e of await this.routeFor(task)) {
        if (this.provider(e.provider)?.isConfigured()) waits.push(await this.restingMs(e, userId));
      }
      const soonest = waits.length ? Math.min(...waits) : 0;
      return { configured: waits.length > 0, availableAt: soonest > 0 ? new Date(Date.now() + soonest) : null };
    });
  }

  /** Which model this user's next piece of work of one kind goes to, or null when none can take it now. */
  next(userId: string, task: LlmTask): Promise<RouteEntry | null> {
    return this.withUserKeys(userId, async () => {
      for (const e of await this.routeFor(task)) {
        if (this.provider(e.provider)?.isConfigured() && !(await this.restingMs(e, userId))) return e;
      }
      return null;
    });
  }

  /** Whether this user has any other connection for a kind of work than the one given, ready or resting. */
  hasOther(userId: string, task: LlmTask, provider: string): Promise<boolean> {
    return this.withUserKeys(userId, async () =>
      (await this.routeFor(task)).some((e) => e.provider !== provider && !!this.provider(e.provider)?.isConfigured()));
  }

  /** How many questions the Claude plan got today. */
  async planUsedToday(userId: string): Promise<number> {
    const day = dayOf(new Date());
    const known = this.planUse.get(userId);
    if (known?.day === day) return known.used;
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    // Refused because the plan itself was used up: that took nothing from it.
    const rows = await this.prisma.llmUsage.count({ where: { userId, provider: CLAUDE, createdAt: { gte: since } } });
    const refused = await this.prisma.llmUsage.count({ where: { userId, provider: CLAUDE, createdAt: { gte: since }, error: { startsWith: 'rate_limit' } } });
    const now = this.planUse.get(userId);
    if (now?.day === day) return now.used;
    this.planUse.set(userId, { day, used: rows - refused });
    return rows - refused;
  }

  async isInCooldown(provider: string, model: string): Promise<boolean> {
    return (await this.cooldownRemainingMs(provider, model)) > 0;
  }

  async cooldownRemainingMs(provider: string, model: string): Promise<number> {
    try {
      const raw = await this.store.get(this.cooldownKey(provider, model));
      if (!raw) return 0;
      return Math.max(0, Number(raw) - Date.now());
    } catch {
      return 0;
    }
  }

  // ---- routing -------------------------------------------------------

  /** The owner's own order when there is one, else the standard one. Call inside withUserKeys. */
  private async routeFor(task: LlmTask): Promise<RouteEntry[]> {
    const standard = await this.config.getRoute(task);
    const own = this.creds?.ownModels?.();
    return own ? ownRoute(own, task, standard) : standard;
  }

  /** How long a model rests: its own limit, or the owner's daily cap on the Claude plan. 0 = ready. */
  private async restingMs(e: RouteEntry, userId?: string): Promise<number> {
    const cooling = await this.cooldownRemainingMs(e.provider, e.model);
    const cap = e.provider === CLAUDE ? this.creds?.ownModels?.()?.claudeDailyCap : undefined;
    if (cap === undefined || !userId || (await this.planUsedToday(userId)) < cap) return cooling;
    return Math.max(cooling, nextMidnight().getTime() - Date.now());
  }

  /** Limits belong to a key, so a user's own key resting does not stop anyone else. */
  private cooldownKey(provider: string, model: string) {
    const owner = this.creds?.ownKeyUser(provider);
    return `llm-cooldown:${provider}:${model}${owner ? `:${owner}` : ''}`;
  }

  private provider(id: string): LlmProvider | undefined {
    return this.providers.find((p) => p.id === id);
  }

  private validatorFor(schema: JsonSchema): ValidateFunction {
    let v = this.validators.get(schema);
    if (!v) {
      v = this.ajv.compile(schema);
      this.validators.set(schema, v);
    }
    return v;
  }

  private async resolveEntries(req: LlmRequest, pin?: RouteEntry): Promise<RouteEntry[]> {
    if (pin) {
      const p = this.provider(pin.provider);
      if (!p?.isConfigured()) throw new LlmError('auth', `Pinned provider ${pin.provider} is not configured`);
      const remaining = await this.restingMs(pin, req.userId);
      if (remaining > 0) {
        throw new LlmError('rate_limit', `${pin.provider}:${pin.model} is cooling down`, remaining);
      }
      return [pin];
    }
    const route = req.route?.length ? req.route : await this.routeFor(req.task);
    const out: RouteEntry[] = [];
    let soonestCooldownMs: number | undefined;
    for (const e of route) {
      const p = this.provider(e.provider);
      if (!p || !this.canTake(p, e, req)) continue;
      const remaining = await this.restingMs(e, req.userId);
      if (remaining > 0) {
        soonestCooldownMs = Math.min(soonestCooldownMs ?? Infinity, remaining);
        continue;
      }
      out.push(e);
    }
    if (!out.length) {
      // Cooling down is temporary: report it as a rate limit so callers schedule a retry
      // for when the first provider frees up, instead of treating it as misconfiguration.
      if (soonestCooldownMs !== undefined) {
        throw new LlmError(
          'rate_limit',
          `All LLM providers for task "${req.task}" are cooling down`,
          soonestCooldownMs,
        );
      }
      throw new LlmError('auth', `No LLM provider configured for task "${req.task}"`);
    }
    return out;
  }

  /** Whether a model could do this work at all, resting or not. */
  private canTake(p: LlmProvider, e: RouteEntry, req: LlmRequest): boolean {
    return p.isConfigured() && !(p.noTools && req.tools?.length) && p.fits?.(req, e.model) !== false;
  }

  private execute<T>(
    req: LlmRequest,
    pin?: RouteEntry,
    post?: (resp: LlmResponse) => { value: T } | { errors: string },
  ): Promise<{ resp: LlmResponse; value?: T }> {
    return this.withUserKeys(req.userId, () => this.executeInner(req, pin, post));
  }

  private async executeInner<T>(
    req: LlmRequest,
    pin?: RouteEntry,
    post?: (resp: LlmResponse) => { value: T } | { errors: string },
  ): Promise<{ resp: LlmResponse; value?: T }> {
    const entries = await this.resolveEntries(req, pin);
    const cfg = await this.config.get();
    const failures: LlmError[] = [];
    const labels: string[] = [];

    for (const [i, entry] of entries.entries()) {
      const label = `${entry.provider}:${entry.model}`;
      const hasNext = i < entries.length - 1;
      try {
        let resp = await this.callWithRetries(entry, req, cfg.timeoutMs, !!pin, hasNext);
        if (!post) return { resp };

        let result = post(resp);
        if ('errors' in result) {
          this.logger.warn(`${label} output failed validation for ${req.task}; attempting one repair`);
          const repairReq: LlmRequest = {
            ...req,
            messages: [
              ...req.messages,
              { role: 'assistant', parts: [{ type: 'text', text: resp.text || '(empty)' }] },
              {
                role: 'user',
                parts: [{
                  type: 'text',
                  text: `Your previous response was invalid: ${result.errors}\nReturn corrected JSON only, matching the required schema.`,
                }],
              },
            ],
          };
          resp = await this.callWithRetries(entry, repairReq, cfg.timeoutMs, !!pin, hasNext);
          result = post(resp);
          if ('errors' in result) throw new LlmError('invalid_output', `Invalid output after repair: ${result.errors}`);
        }
        return { resp, value: result.value };
      } catch (e) {
        const err = e instanceof LlmError ? e : new LlmError('server', (e as any)?.message ?? String(e), undefined, e);
        failures.push(err);
        labels.push(`${label} [${err.kind}] ${err.message.slice(0, 200)}`);
        this.logger.warn(`Route ${label} failed for ${req.task}: ${err.kind} — ${err.message.slice(0, 200)}`);
        if (pin) throw err; // pinned: no failover
      }
    }

    const last = failures[failures.length - 1];
    // A better model that is only resting will be back: the work waits for it instead of failing on what was left to try.
    const back = pin ? undefined : await this.earlierBackIn(req, entries[0]);
    if (back !== undefined) {
      throw new LlmError('rate_limit', `Waiting for a used-up model for "${req.task}": ${labels.join(' | ')}`, back, last);
    }
    throw new LlmError(last.kind, `All LLM routes failed for "${req.task}": ${labels.join(' | ')}`, last.retryAfterMs, last);
  }

  /** When the soonest of the models before `tried` in the order is ready again; undefined when none of them rests. */
  private async earlierBackIn(req: LlmRequest, tried: RouteEntry): Promise<number | undefined> {
    let soonest: number | undefined;
    for (const e of req.route?.length ? req.route : await this.routeFor(req.task)) {
      if (e.provider === tried.provider && e.model === tried.model) break;
      const p = this.provider(e.provider);
      if (!p || !this.canTake(p, e, req)) continue;
      const rest = await this.restingMs(e, req.userId);
      if (rest > 0) soonest = Math.min(soonest ?? Infinity, rest);
    }
    return soonest;
  }

  private callWithRetries(
    entry: RouteEntry,
    req: LlmRequest,
    timeoutMs: number,
    pinned: boolean,
    hasNext = false,
  ): Promise<LlmResponse> {
    const provider = this.provider(entry.provider)!;
    return this.withRetries(entry, () => this.callOnce(provider, entry, req, Math.max(timeoutMs, req.minTimeoutMs ?? 0, provider.minTimeoutMs ?? 0)), req.task, pinned, hasNext);
  }

  /** Retry/backoff/cooldown policy shared by generation and embedding. */
  private async withRetries<R>(entry: RouteEntry, fn: () => Promise<R>, task = 'embedding', pinned = false, hasNext = false): Promise<R> {
    let attempt = 0;
    for (;;) {
      try {
        return await fn();
      } catch (e) {
        const err = e as LlmError;
        if (err.kind === 'rate_limit') {
          await this.setCooldown(entry, err.retryAfterMs);
        }
        if (!err.retryable || attempt >= MAX_RETRIES) throw err;
        // A model that just used up the whole time limit is likely to do it again: try the next one instead.
        if (err.kind === 'timeout' && hasNext) throw err;
        if (err.kind === 'rate_limit' && (err.retryAfterMs ?? Infinity) > MAX_INLINE_RATE_LIMIT_WAIT_MS) throw err;

        const wait = err.kind === 'rate_limit' && err.retryAfterMs != null
          ? err.retryAfterMs + Math.random() * 250
          : BACKOFF_BASE_MS * 2 ** attempt * (0.5 + Math.random() * 0.5);
        attempt++;
        this.logger.debug(`Retry ${attempt}/${MAX_RETRIES} for ${entry.provider}:${entry.model} (${task}) in ${Math.round(wait)}ms (${err.kind}${pinned ? ', pinned' : ''})`);
        await this.sleep(wait);
      }
    }
  }

  private async embedOnce(
    provider: LlmProvider,
    entry: RouteEntry,
    texts: string[],
    userId: string | undefined,
    timeoutMs: number,
  ): Promise<EmbedResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    const req = { task: 'embedding' as const, userId };
    try {
      const res = await provider.embed!(texts, entry.model, controller.signal);
      this.logUsage(req, entry, started, true, res.usage?.inputTokens ?? 0, 0);
      return res;
    } catch (e: any) {
      const err = e instanceof LlmError
        ? e
        : new LlmError(controller.signal.aborted ? 'timeout' : 'network', e?.message ?? String(e), undefined, e);
      this.logUsage(req, entry, started, false, 0, 0, `${err.kind}: ${err.message}`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private async callOnce(
    provider: LlmProvider,
    entry: RouteEntry,
    req: LlmRequest,
    timeoutMs: number,
  ): Promise<LlmResponse> {
    const plan = entry.provider === CLAUDE ? await this.takeFromPlan(req.userId) : undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    try {
      const resp = await provider.generate(req, entry.model, controller.signal);
      this.logUsage(req, entry, started, true, resp.usage.inputTokens, resp.usage.outputTokens);
      return resp;
    } catch (e: any) {
      const err = e instanceof LlmError
        ? e
        : new LlmError(controller.signal.aborted ? 'timeout' : 'network', e?.message ?? String(e), undefined, e);
      if (plan && err.kind === 'rate_limit') plan.used--;
      this.logUsage(req, entry, started, false, 0, 0, `${err.kind}: ${err.message}`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Counts one question to the Claude plan, or refuses when today's cap is reached (also when several ask at once). */
  private async takeFromPlan(userId?: string): Promise<{ used: number }> {
    const cap = this.creds?.ownModels?.()?.claudeDailyCap;
    if (!userId || cap === undefined) throw new LlmError('auth', 'The Claude plan is only for the owner of this computer');
    await this.planUsedToday(userId);
    const use = this.planUse.get(userId)!;
    // Not a retryable kind: the cap is no limit of the model, so nothing may put the model itself to rest.
    if (use.used >= cap) throw new LlmError('bad_request', 'Today\'s cap on the Claude plan is reached');
    use.used++;
    return use;
  }

  private async setCooldown(entry: RouteEntry, retryAfterMs?: number) {
    const ms = retryAfterMs && retryAfterMs > 0 ? retryAfterMs : DEFAULT_COOLDOWN_MS;
    try {
      await this.store.set(
        this.cooldownKey(entry.provider, entry.model),
        String(Date.now() + ms),
        Math.max(1, Math.ceil(ms / 1000)),
      );
    } catch (e: any) {
      this.logger.warn(`Failed to set cooldown: ${e?.message}`);
    }
  }

  private logUsage(
    req: Pick<LlmRequest, 'task' | 'userId'>,
    entry: RouteEntry,
    started: number,
    success: boolean,
    inputTokens: number,
    outputTokens: number,
    error?: string,
  ) {
    try {
      void Promise.resolve(
        this.prisma.llmUsage.create({
          data: {
            userId: req.userId ?? null,
            task: req.task,
            provider: entry.provider,
            model: entry.model,
            inputTokens,
            outputTokens,
            latencyMs: Date.now() - started,
            success,
            error: error ? error.slice(0, 500) : null,
          },
        }),
      ).catch((e) => this.logger.warn(`LlmUsage write failed: ${e?.message}`));
    } catch (e: any) {
      this.logger.warn(`LlmUsage write failed: ${e?.message}`);
    }
  }
}

