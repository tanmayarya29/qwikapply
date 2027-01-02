import { JsonSchema } from '../llm.types';

/** Validation keywords OpenAI strict structured outputs may reject; ajv still enforces them client-side. */
const STRIPPED_KEYS = ['default', '$schema', 'minLength', 'maxLength', 'pattern', 'format', 'minItems', 'maxItems', 'uniqueItems', 'multipleOf'];

/**
 * Returns a deep copy of `schema` that satisfies OpenAI strict structured-output rules
 * (root is an object; every object has `additionalProperties: false` and lists every property in
 * `required`; no free-form objects), or `null` when it cannot be expressed strictly without
 * changing the shape (optional properties, free-form maps, non-object root). Callers then fall
 * back to `strict: false`.
 */
export function toOpenAiStrictSchema(schema: JsonSchema): JsonSchema | null {
  if (schema.type !== 'object') return null;
  let ok = true;

  const walk = (s: any): any => {
    if (!ok) return s;
    if (Array.isArray(s)) return s.map(walk);
    if (!s || typeof s !== 'object') return s;
    const out: any = {};
    for (const [k, v] of Object.entries(s)) {
      if (STRIPPED_KEYS.includes(k)) continue;
      if (k === 'properties' && v && typeof v === 'object') {
        out.properties = Object.fromEntries(Object.entries(v as object).map(([pk, pv]) => [pk, walk(pv)]));
      } else if (k === 'enum' || k === 'required') {
        out[k] = v;
      } else {
        out[k] = walk(v);
      }
    }
    // OpenAI's way to say that a value may be empty; it does not know `nullable`.
    if (out.nullable !== undefined) {
      if (out.nullable && typeof out.type === 'string') out.type = [out.type, 'null'];
      if (out.nullable && Array.isArray(out.enum) && !out.enum.includes(null)) out.enum = [...out.enum, null];
      delete out.nullable;
    }
    const types = Array.isArray(out.type) ? out.type : [out.type];
    if (types.includes('object')) {
      const keys = Object.keys(out.properties ?? {});
      const required: string[] = out.required ?? [];
      const allRequired = keys.every((key) => required.includes(key));
      const extraAllowed = out.additionalProperties !== undefined && out.additionalProperties !== false;
      if (!out.properties || !keys.length || !allRequired || extraAllowed) {
        ok = false;
        return out;
      }
      out.additionalProperties = false;
    }
    return out;
  };

  const result = walk(schema);
  return ok ? result : null;
}

/** Builds the Chat Completions `response_format` for a neutral JSON schema. */
export function openAiResponseFormat(schema: JsonSchema, name = 'response') {
  const strict = toOpenAiStrictSchema(schema);
  return {
    type: 'json_schema' as const,
    json_schema: strict
      ? { name, schema: strict as Record<string, unknown>, strict: true }
      : { name, schema: schema as Record<string, unknown>, strict: false },
  };
}
