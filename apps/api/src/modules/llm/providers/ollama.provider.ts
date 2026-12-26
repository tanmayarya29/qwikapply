import { Injectable } from '@nestjs/common';
import { ProviderCredentialResolver } from '../credential-resolver';
import { LlmError, LlmProvider, LlmRequest, LlmResponse, ModelInfo } from '../llm.types';
import { textOf } from './prompt';

/** This computer only, whatever the settings say: that is what makes it private. */
const BASE = 'http://127.0.0.1:11434';
/** The size Prontus uses: with another one Ollama loads the model afresh each time the two apps take turns. */
const USUAL_CONTEXT = 8192;
const LARGE_CONTEXT = 16384;
const ANSWER_TOKENS = 2500;

/** On the safe side: English runs at about four characters a token. Ollama cuts what does not fit without a word. */
const tokens = (chars: number) => Math.ceil(chars / 3);

@Injectable()
export class OllamaProvider implements LlmProvider {
  readonly id = 'ollama';
  readonly noTools = true;
  readonly minTimeoutMs = 240_000;

  /** Overridable in tests. */
  fetch: typeof fetch = (...args) => fetch(...args);

  constructor(private readonly creds: ProviderCredentialResolver) {}

  isConfigured(): boolean {
    return this.creds.mayUse('ollama');
  }

  /** What is downloaded. Throws when Ollama is not running. Models that Ollama passes on to its own servers are left out. */
  async listModels(): Promise<ModelInfo[]> {
    const res = await this.fetch(`${BASE}/api/tags`, { signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (!res.ok) throw new Error(`Ollama answered with error ${res.status}`);
    const { models } = (await res.json()) as { models?: { name: string }[] };
    return (models ?? []).filter((m) => !isRemote(m.name) && !/embed/i.test(m.name)).map((m) => ({ id: m.name, name: m.name, provider: this.id }));
  }

  async generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse> {
    if (isRemote(model)) throw new LlmError('bad_request', `${model} does not run on this computer`);
    const messages = [{ role: 'system', content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: textOf(m) }))];
    const answer = Math.min(req.maxTokens ?? ANSWER_TOKENS, ANSWER_TOKENS);
    const need = tokens(messages.reduce((n, m) => n + m.content.length, 0)) + answer;
    if (need > LARGE_CONTEXT) throw new LlmError('bad_request', 'Too long for the model on this computer');
    const body = {
      model, messages, stream: false, think: false, keep_alive: '5m', ...(req.jsonSchema ? { format: req.jsonSchema } : {}),
      options: { temperature: 0, num_ctx: need > USUAL_CONTEXT ? LARGE_CONTEXT : USUAL_CONTEXT, num_predict: answer },
    };
    let res: Response;
    let data: any;
    try {
      res = await this.fetch(`${BASE}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal, redirect: 'error' });
      data = await res.json().catch(() => null);
    } catch (err) {
      if (signal.aborted) throw new LlmError('timeout', 'The model on this computer took too long', undefined, err);
      throw new LlmError('network', 'Ollama is not running on this computer', undefined, err);
    }
    if (res.status === 404) throw new LlmError('bad_request', `${model} is not downloaded on this computer`);
    if (!res.ok || !data?.message) throw new LlmError(res.status >= 500 ? 'server' : 'bad_request', `Ollama: ${String(data?.error ?? res.status).slice(0, 200)}`);
    const text = String(data.message.content ?? '');
    return {
      text, toolCalls: [], stopReason: data.done_reason === 'length' ? 'max_tokens' : 'end',
      usage: { inputTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0 },
      provider: this.id, model, assistantMessage: { role: 'assistant', parts: [{ type: 'text', text }] },
    };
  }
}

const isRemote = (model: string) => /[-:]cloud$/.test(model);
