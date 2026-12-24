import { JsonSchema } from '../llm.types';

/** True when the schema contains an object node with no declared properties (free-form map). */
export function hasFreeFormObject(schema: JsonSchema | undefined): boolean {
  if (!schema || typeof schema !== 'object') return false;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes('object') && (!schema.properties || Object.keys(schema.properties).length === 0)) return true;
  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') return true;
  for (const p of Object.values(schema.properties ?? {})) if (hasFreeFormObject(p)) return true;
  if (schema.items && !Array.isArray(schema.items) && hasFreeFormObject(schema.items)) return true;
  for (const key of ['anyOf', 'oneOf'] as const) {
    for (const s of schema[key] ?? []) if (hasFreeFormObject(s)) return true;
  }
  return false;
}

const UNSUPPORTED_KEYS = [
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'minItems', 'maxItems', 'uniqueItems', 'pattern', 'format',
  'default', '$schema',
];

/**
 * Normalizes a schema for Anthropic structured outputs: every object gets
 * `additionalProperties: false` and keywords the structured-output grammar does
 * not support are dropped (validation still happens client-side via ajv).
 * Returns a deep copy.
 */
export function normalizeForAnthropic(schema: JsonSchema): JsonSchema {
  const walk = (s: any): any => {
    if (Array.isArray(s)) return s.map(walk);
    if (!s || typeof s !== 'object') return s;
    const out: any = {};
    for (const [k, v] of Object.entries(s)) {
      if (UNSUPPORTED_KEYS.includes(k)) continue;
      if (k === 'properties' && v && typeof v === 'object') {
        out.properties = Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, walk(pv)]));
      } else if (k === 'enum' || k === 'required') {
        out[k] = v;
      } else {
        out[k] = walk(v);
      }
    }
    const types = Array.isArray(out.type) ? out.type : [out.type];
    if (types.includes('object') && out.properties) out.additionalProperties = false;
    return out;
  };
  return walk(schema);
}
