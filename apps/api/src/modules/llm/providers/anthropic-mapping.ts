import Anthropic from '@anthropic-ai/sdk';
import {
  JsonSchema, LlmError, LlmMessage, LlmRequest, LlmResponse, LlmStopReason, LlmTask,
} from '../llm.types';
import { hasFreeFormObject, normalizeForAnthropic } from '../schema/schema-utils';

/**
 * Request/response/error mapping shared by every provider that speaks the Anthropic
 * Messages API (direct Anthropic and Bedrock Mantle). Pure functions, no SDK client.
 */

export type AnthropicEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

const LOW: LlmTask[] = ['page_classify', 'click_target', 'field_decision', 'login_selectors', 'modal_detect', 'pagination', 'qa_match', 'supervisor', 'grounding_check'];
const HIGH: LlmTask[] = ['resume_tailor', 'resume_parse', 'ats_score'];

export function defaultEffort(task: LlmTask): AnthropicEffort {
  if (LOW.includes(task)) return 'low';
  if (HIGH.includes(task)) return 'high';
  return 'medium';
}

/** Builds Messages API params (non-streaming) from a neutral request. */
export function buildMessageParams(
  req: LlmRequest,
  model: string,
  effort: AnthropicEffort,
  providerId: string,
): Record<string, unknown> {
  let system = req.system;
  const outputConfig: Record<string, unknown> = { effort };
  if (req.jsonSchema) {
    if (hasFreeFormObject(req.jsonSchema)) {
      // Structured outputs need closed objects; free-form maps can't be expressed, so
      // fall back to a prompt-level schema and rely on client-side ajv validation.
      system += `\n\nRespond with ONLY a JSON value matching this JSON Schema:\n${JSON.stringify(req.jsonSchema as JsonSchema)}`;
    } else {
      outputConfig.format = { type: 'json_schema', schema: normalizeForAnthropic(req.jsonSchema) };
    }
  }

  const params: Record<string, unknown> = {
    model,
    max_tokens: req.maxTokens ?? 16000,
    system,
    messages: toAnthropicMessages(req.messages, providerId),
    output_config: outputConfig,
  };
  if (req.tools?.length) {
    params.tools = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: { type: 'object', ...t.parameters },
    }));
    params.tool_choice = { type: 'auto' };
  }
  return params;
}

/** `providerId` tags/filters providerState so thinking blocks are only replayed to the provider that produced them. */
export function toAnthropicMessages(messages: LlmMessage[], providerId: string): Anthropic.MessageParam[] {
  return messages.map((m) => {
    if (m.role === 'assistant') {
      if (m.providerState?.provider === providerId && Array.isArray(m.providerState.data)) {
        return { role: 'assistant', content: m.providerState.data as Anthropic.ContentBlockParam[] };
      }
      const blocks: Anthropic.ContentBlockParam[] = [];
      for (const p of m.parts) {
        if (p.type === 'text' && p.text) blocks.push({ type: 'text', text: p.text });
        else if (p.type === 'tool_call') blocks.push({ type: 'tool_use', id: p.id, name: p.name, input: p.args });
      }
      if (blocks.length === 0) blocks.push({ type: 'text', text: '(no content)' });
      return { role: 'assistant', content: blocks };
    }
    // user: all tool_results first (API requirement), then text.
    const results: Anthropic.ContentBlockParam[] = [];
    const texts: Anthropic.ContentBlockParam[] = [];
    for (const p of m.parts) {
      if (p.type === 'tool_result') {
        results.push({
          type: 'tool_result',
          tool_use_id: p.callId,
          content: typeof p.result === 'string' ? p.result : JSON.stringify(p.result ?? null),
          ...(p.isError ? { is_error: true } : {}),
        });
      } else if (p.type === 'text') {
        texts.push({ type: 'text', text: p.text });
      }
    }
    const content = [...results, ...texts];
    if (content.length === 0) content.push({ type: 'text', text: '(no content)' });
    return { role: 'user', content };
  });
}

export function fromAnthropicMessage(message: Anthropic.Message, model: string, providerId: string): LlmResponse {
  const content = (message.content ?? []) as Anthropic.ContentBlock[];
  const text = content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  const toolCalls = content
    .filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
    .map((b) => ({ id: b.id, name: b.name, args: (b.input ?? {}) as Record<string, unknown> }));

  const stopReason = mapAnthropicStop(message.stop_reason);
  if (stopReason === 'refusal') {
    throw new LlmError('refusal', `Model ${model} refused the request`);
  }

  return {
    text,
    toolCalls,
    stopReason,
    usage: {
      inputTokens: message.usage?.input_tokens ?? 0,
      outputTokens: message.usage?.output_tokens ?? 0,
    },
    provider: providerId,
    model,
    assistantMessage: {
      role: 'assistant',
      parts: [
        ...(text ? [{ type: 'text' as const, text }] : []),
        ...toolCalls.map((c) => ({ type: 'tool_call' as const, id: c.id, name: c.name, args: c.args })),
      ],
      // Thinking blocks must be replayed unchanged in tool loops.
      providerState: { provider: providerId, data: content },
    },
  };
}

export function mapAnthropicStop(reason: string | null | undefined): LlmStopReason {
  switch (reason) {
    case 'tool_use': return 'tool_use';
    case 'max_tokens':
    case 'model_context_window_exceeded': return 'max_tokens';
    case 'refusal': return 'refusal';
    default: return 'end'; // end_turn, stop_sequence, pause_turn, null
  }
}

export function mapAnthropicError(err: unknown): LlmError {
  if (err instanceof LlmError) return err;
  const msg = (err as any)?.message ?? String(err);
  if (err instanceof Anthropic.RateLimitError) {
    return new LlmError('rate_limit', msg, retryAfterMs(err.headers), err);
  }
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new LlmError('auth', msg, undefined, err);
  }
  if (err instanceof Anthropic.BadRequestError) return new LlmError('bad_request', msg, undefined, err);
  if (err instanceof Anthropic.APIConnectionTimeoutError || err instanceof Anthropic.APIUserAbortError) {
    return new LlmError('timeout', msg, undefined, err);
  }
  if (err instanceof Anthropic.APIConnectionError) return new LlmError('network', msg, undefined, err);
  if (err instanceof Anthropic.InternalServerError) {
    return new LlmError('server', msg, retryAfterMs(err.headers), err);
  }
  if (err instanceof Anthropic.RequestTimeoutError) return new LlmError('timeout', msg, undefined, err);
  if (err instanceof Anthropic.APIError) {
    return new LlmError((err.status ?? 0) >= 500 ? 'server' : 'bad_request', msg, undefined, err);
  }
  return new LlmError('network', msg, undefined, err);
}

export function retryAfterMs(headers: Headers | undefined): number | undefined {
  const ms = headers?.get?.('retry-after-ms');
  if (ms && !Number.isNaN(Number(ms))) return Math.ceil(Number(ms));
  const s = headers?.get?.('retry-after');
  if (s && !Number.isNaN(Number(s))) return Math.ceil(Number(s) * 1000);
  return undefined;
}
