import type { JsonSchema, LlmMessage } from '../llm.types';

/** The words of a message, for models that are not given tools. */
export const textOf = (m: LlmMessage) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).filter(Boolean).join('\n');

export const jsonOnly = (schema: JsonSchema) => `Answer with one JSON value only, no other words, that fits this JSON schema:\n${JSON.stringify(schema)}`;
