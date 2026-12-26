import type { LlmTask, RouteEntry } from './llm.types';

/**
 * The owner's own choice of AI: which connections are on, and which models take each kind of work, in what order.
 * Only for the owner of the computer the app runs on (see ProviderCredentialResolver.isOwner).
 */
export const CLAUDE = 'claude_code';
export const CONNECTIONS = ['gemini', 'ollama', CLAUDE, 'groq', 'openrouter'] as const;
export type ConnectionId = (typeof CONNECTIONS)[number];

export const KINDS = ['scoring', 'answers', 'drafts', 'resume', 'reading'] as const;
export type WorkKind = (typeof KINDS)[number];

/** Stands for the standard Gemini models in their usual order. */
export const AUTO = 'auto';
export const FIRST_MODEL: Record<ConnectionId, string> = {
  gemini: AUTO,
  ollama: 'qwen3.5:4b-mlx',
  [CLAUDE]: 'haiku',
  groq: 'openai/gpt-oss-120b',
  openrouter: 'openrouter/free',
};
export const DEFAULT_CLAUDE_CAP = 20;
export const MAX_CLAUDE_CAP = 200;
export const MAX_CHAIN = 10;

export interface OwnModels {
  on: Record<ConnectionId, boolean>;
  /** Only the kinds of work whose order the owner changed. */
  chains: Partial<Record<WorkKind, RouteEntry[]>>;
  claudeDailyCap: number;
}

const KIND_OF: Partial<Record<LlmTask, WorkKind>> = {
  job_match: 'scoring',
  jd_analysis: 'scoring',
  ats_score: 'scoring',
  company_intel: 'scoring',
  field_decision: 'answers',
  qa_match: 'answers',
  qa_agent: 'answers',
  draft: 'drafts',
  resume_tailor: 'resume',
  resume_parse: 'resume',
  grounding_check: 'resume',
  page_classify: 'reading',
  click_target: 'reading',
  login_selectors: 'reading',
  job_extract: 'reading',
  supervisor: 'reading',
  modal_detect: 'reading',
  pagination: 'reading',
};

/** The small model on the computer goes last wherever its words would reach an employer. */
const USUAL: Record<WorkKind, ConnectionId[]> = {
  scoring: ['gemini', 'ollama', 'groq', CLAUDE, 'openrouter'],
  answers: ['gemini', CLAUDE, 'groq', 'openrouter', 'ollama'],
  drafts: ['gemini', CLAUDE, 'groq', 'openrouter', 'ollama'],
  resume: ['gemini', CLAUDE, 'groq', 'openrouter', 'ollama'],
  reading: ['gemini', 'groq', 'openrouter', CLAUDE, 'ollama'],
};
/** Not used for these unless the owner adds it: nobody has checked that it is good enough. */
const OLLAMA_ONLY_IF_ADDED: WorkKind[] = ['answers', 'resume'];

const isConnection = (id: unknown): id is ConnectionId => (CONNECTIONS as readonly unknown[]).includes(id);
export const isModelName = (m: unknown): m is string => typeof m === 'string' && /^[\w][\w.:/@+-]{0,119}$/.test(m);

/** Reads what is stored, and drops anything that is not understood. Everything but Gemini is off until switched on. */
export function readOwnModels(raw: unknown): OwnModels {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const on = Object.fromEntries(CONNECTIONS.map((id) => [id, id === 'gemini' ? r.on?.gemini !== false : r.on?.[id] === true])) as OwnModels['on'];
  const chains: OwnModels['chains'] = {};
  for (const kind of KINDS) {
    const list = r.chains?.[kind];
    if (!Array.isArray(list)) continue;
    const good = list.filter((e) => isConnection(e?.provider) && isModelName(e?.model)).slice(0, MAX_CHAIN).map((e) => ({ provider: e.provider, model: e.model }));
    if (good.length) chains[kind] = good;
  }
  const cap = r.claudeDailyCap;
  return { on, chains, claudeDailyCap: Number.isInteger(cap) && cap >= 1 && cap <= MAX_CLAUDE_CAP ? cap : DEFAULT_CLAUDE_CAP };
}

/** The order for one kind of work: the owner's, or the usual one with whatever is switched on. */
export function chainOf(own: OwnModels, kind: WorkKind): RouteEntry[] {
  const mine = own.chains[kind];
  if (mine?.some((e) => own.on[e.provider as ConnectionId])) return mine;
  const on = USUAL[kind].filter((id) => own.on[id]);
  const usual = on.filter((id) => id !== 'ollama' || !OLLAMA_ONLY_IF_ADDED.includes(kind));
  return (usual.length ? usual : on).map((id) => ({ provider: id, model: FIRST_MODEL[id] }));
}

/** The models to try for a task, in order, given the standard ones. Search embeddings always stay standard. */
export function ownRoute(own: OwnModels, task: LlmTask, standard: RouteEntry[]): RouteEntry[] {
  const kind = KIND_OF[task];
  if (!kind) return standard;
  const seen = new Set<string>();
  return chainOf(own, kind)
    .filter((e) => own.on[e.provider as ConnectionId])
    .flatMap((e) => (e.provider === 'gemini' && e.model === AUTO ? standard : [e]))
    .filter((e) => !seen.has(`${e.provider}:${e.model}`) && !!seen.add(`${e.provider}:${e.model}`));
}

export const dayOf = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
export function nextMidnight(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}
