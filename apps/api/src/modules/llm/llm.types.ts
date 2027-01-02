export type LlmTask =
  | 'resume_parse'
  | 'resume_tailor'
  | 'jd_analysis'
  | 'ats_score'
  | 'grounding_check'
  | 'page_classify'
  | 'click_target'
  | 'field_decision'
  | 'qa_match'
  | 'qa_agent'
  | 'draft'
  | 'login_selectors'
  | 'job_extract'
  | 'company_intel'
  | 'job_match'
  | 'supervisor'
  | 'modal_detect'
  | 'pagination'
  | 'embedding';

export const LLM_TASKS: LlmTask[] = [
  'resume_parse', 'resume_tailor', 'jd_analysis', 'ats_score', 'grounding_check', 'page_classify', 'click_target',
  'field_decision', 'qa_match', 'qa_agent', 'draft', 'login_selectors', 'job_extract', 'company_intel',
  'job_match', 'supervisor', 'modal_detect', 'pagination',
  'embedding',
];

/** Local JSON Schema (draft-07-ish) type; deliberately loose. */
export interface JsonSchema {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema | JsonSchema[];
  additionalProperties?: boolean | JsonSchema;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  nullable?: boolean;
  [key: string]: unknown;
}

export interface LlmToolDef {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export type LlmPart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_result'; callId: string; name: string; result: unknown; isError?: boolean };

export interface LlmMessage {
  role: 'user' | 'assistant';
  parts: LlmPart[];
  /** Opaque provider-native content (thought signatures, thinking blocks). Replayed only to the same provider. */
  providerState?: { provider: string; data: unknown };
}

export interface RouteEntry {
  provider: string;
  model: string;
}

export interface LlmRequest {
  task: LlmTask;
  system: string;
  messages: LlmMessage[];
  tools?: LlmToolDef[];
  jsonSchema?: JsonSchema;
  maxTokens?: number;
  userId?: string;
  route?: RouteEntry[];
  minTimeoutMs?: number;
}

export type LlmStopReason = 'end' | 'tool_use' | 'max_tokens' | 'refusal';

export interface LlmResponse {
  text: string;
  toolCalls: { id: string; name: string; args: Record<string, unknown> }[];
  stopReason: LlmStopReason;
  usage: { inputTokens: number; outputTokens: number };
  provider: string;
  model: string;
  assistantMessage: LlmMessage;
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  description?: string;
  /** True for embedding models (not usable with generate()). */
  embedding?: boolean;
}

export interface EmbedResult {
  vectors: number[][];
  model: string;
  usage?: { inputTokens: number };
}

export interface LlmProvider {
  readonly id: string;
  /** Never called with tools: such work goes to the next in the order. */
  readonly noTools?: boolean;
  /** Slow ones get at least this long. */
  readonly minTimeoutMs?: number;
  /** False when the request is known to be too large for this model: such work goes to the next in the order. */
  fits?(req: LlmRequest, model: string): boolean;
  isConfigured(): boolean;
  listModels(): Promise<ModelInfo[]>;
  generate(req: LlmRequest, model: string, signal: AbortSignal): Promise<LlmResponse>;
  /** Optional: only providers with an embeddings API implement this. Vectors from different models are NOT comparable. */
  embed?(texts: string[], model: string, signal: AbortSignal): Promise<EmbedResult>;
}

export const LLM_PROVIDERS = Symbol('LLM_PROVIDERS');

export type LlmErrorKind =
  | 'rate_limit'
  | 'server'
  | 'network'
  | 'timeout'
  | 'auth'
  | 'bad_request'
  | 'refusal'
  | 'invalid_output';

const RETRYABLE: Record<LlmErrorKind, boolean> = {
  rate_limit: true,
  server: true,
  network: true,
  timeout: true,
  auth: false,
  bad_request: false,
  refusal: false,
  invalid_output: false,
};

export class LlmError extends Error {
  readonly retryable: boolean;
  constructor(
    public readonly kind: LlmErrorKind,
    message: string,
    public readonly retryAfterMs?: number,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'LlmError';
    this.retryable = RETRYABLE[kind];
  }
}
