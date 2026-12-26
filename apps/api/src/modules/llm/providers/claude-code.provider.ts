import { Injectable } from '@nestjs/common';
import { spawn } from 'child_process';
import { accessSync, constants } from 'fs';
import { homedir, tmpdir } from 'os';
import { delimiter, join } from 'path';
import { ProviderCredentialResolver } from '../credential-resolver';
import { LlmError, LlmProvider, LlmRequest, LlmResponse, ModelInfo } from '../llm.types';
import { jsonOnly, textOf } from './prompt';

const MODELS: ModelInfo[] = [
  { id: 'haiku', name: 'Claude Haiku (uses the least)', provider: 'claude_code' },
  { id: 'sonnet', name: 'Claude Sonnet', provider: 'claude_code' },
  { id: 'opus', name: 'Claude Opus (uses the most)', provider: 'claude_code' },
];
/** All the program gets to see of our surroundings: no keys, no database address. An API key would be billed instead of the plan. */
const PASSED_ON = ['HOME', 'USER', 'LOGNAME', 'PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'SHELL', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS'];
const UNKNOWN_REST_MS = 60 * 60_000;

export interface Ran { out: string; code: number | null }
export type Run = (binary: string, args: string[], input: string, signal: AbortSignal) => Promise<Ran>;

/**
 * Asks the unmodified `claude` program, signed in by the owner with their own plan. It never reads or keeps a sign-in token.
 * For the owner's own work on their own computer only: Anthropic does not allow other people's requests on a personal plan
 * (https://code.claude.com/docs/en/legal-and-compliance). One question at a time.
 */
@Injectable()
export class ClaudeCodeProvider implements LlmProvider {
  readonly id = 'claude_code';
  readonly noTools = true;
  readonly minTimeoutMs = 180_000;
  private last: Promise<unknown> = Promise.resolve();

  /** Overridable in tests. */
  run: Run = runProgram;
  find: () => string | null = findClaude;

  constructor(private readonly creds: ProviderCredentialResolver) {}

  isConfigured(): boolean {
    return this.creds.mayUse('claude_code');
  }

  async listModels(): Promise<ModelInfo[]> {
    return MODELS;
  }

  async generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse> {
    if (!MODELS.some((m) => m.id === model)) throw new LlmError('bad_request', `Unknown Claude model ${model}`);
    const binary = this.find();
    if (!binary) throw new LlmError('auth', 'Claude Code is not installed on this computer');
    const turns = req.messages.map((m) => (req.messages.length > 1 ? `${m.role === 'user' ? 'USER' : 'YOU ANSWERED'}:\n${textOf(m)}` : textOf(m)));
    // Through standard input, so that nothing personal shows up in the list of running programs.
    const input = [...turns, ...(req.jsonSchema ? [jsonOnly(req.jsonSchema)] : [])].join('\n\n');
    const args = ['-p', '--output-format', 'json', '--model', model, '--effort', 'low', '--system-prompt', req.system || 'Answer the question.',
      '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence'];

    const before = this.last;
    let done!: () => void;
    this.last = new Promise<void>((r) => { done = r; });
    try {
      await before;
      if (signal.aborted) throw new LlmError('timeout', 'Claude was busy with other questions');
      const { out } = await this.run(binary, args, input, signal);
      if (signal.aborted) throw new LlmError('timeout', 'Claude took too long');
      return this.read(out, model);
    } finally {
      done();
    }
  }

  private read(out: string, model: string): LlmResponse {
    let data: any;
    try {
      const parsed = JSON.parse(out);
      data = Array.isArray(parsed) ? parsed.find((e) => e?.type === 'result') : parsed;
    } catch {
      /* told below */
    }
    if (!data || typeof data.result !== 'string') throw new LlmError('server', 'Claude Code stopped before it answered');
    if (data.is_error) throw claudeError(data.result);
    const u = data.usage ?? {};
    return {
      text: data.result, toolCalls: [], stopReason: 'end',
      usage: { inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens ?? 0 },
      provider: this.id, model, assistantMessage: { role: 'assistant', parts: [{ type: 'text', text: data.result }] },
    };
  }
}

export function claudeError(message: string, now = new Date()): LlmError {
  const text = message.slice(0, 300);
  if (/limit/i.test(message) && /reset|reached|hit/i.test(message)) return new LlmError('rate_limit', text, restFor(message, now));
  if (/log ?in|sign ?in|authenticat|oauth|credential|api key/i.test(message)) return new LlmError('auth', 'Claude Code is not signed in on this computer. Run `claude` once in Terminal');
  return new LlmError(/overloaded|\b5\d\d\b/i.test(message) ? 'server' : 'bad_request', text);
}

/** "resets 8:10pm" is the next such time here. A date is not read, only waited for in steps of an hour. */
function restFor(message: string, now: Date): number {
  const m = /resets?(?: at)? (\d{1,2})(?::(\d\d))? ?([ap])m/i.exec(message);
  if (!m) return UNKNOWN_REST_MS;
  const at = new Date(now);
  at.setHours((Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0), Number(m[2] ?? 0), 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  return at.getTime() - now.getTime() + 60_000;
}

/** An app started in the background does not get the terminal's PATH, so the usual places are looked at too. */
export function findClaude(): string | null {
  const places = [...(process.env.PATH ?? '').split(delimiter), join(homedir(), '.local/bin'), join(homedir(), '.claude/local'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const dir of places.filter((d) => d.startsWith('/'))) {
    try {
      accessSync(join(dir, 'claude'), constants.X_OK);
      return join(dir, 'claude');
    } catch {
      /* not here */
    }
  }
  return null;
}

function runProgram(binary: string, args: string[], input: string, signal: AbortSignal): Promise<Ran> {
  const env = Object.fromEntries(PASSED_ON.filter((k) => process.env[k]).map((k) => [k, process.env[k]!])) as NodeJS.ProcessEnv;
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd: tmpdir(), env, stdio: ['pipe', 'pipe', 'ignore'], signal, killSignal: 'SIGKILL' });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
    child.stdin.on('error', () => undefined); // it closed early; what it said comes on the other side
    child.on('error', (err) => reject(signal.aborted ? new LlmError('timeout', 'Claude took too long') : new LlmError('network', `Claude Code could not start: ${err.message}`)));
    child.on('close', (code) => resolve({ out, code }));
    child.stdin.end(input);
  });
}
