type Schema = Record<string, unknown>;

/**
 * Turns the OpenAPI-style schemas the tasks use (`nullable: true`, open objects) into
 * strict JSON Schema for vendors with strict structured output (OpenAI, Anthropic):
 * - `nullable: true` becomes a `[type, "null"]` union (and `null` joins any `enum`);
 * - every object gets `additionalProperties: false`;
 * - with `allRequired`, every property is listed in `required` (OpenAI strict mode demands it;
 *   the fields that were optional are nullable, and the zod parsers accept null for them).
 */
export function toStrictJsonSchema(schema: Schema, opts: { allRequired: boolean }): Schema {
  const { nullable, ...rest } = schema;
  const out: Schema = { ...rest };

  if (out.type === 'object' && out.properties && typeof out.properties === 'object') {
    const props = out.properties as Record<string, Schema>;
    const required = new Set((out.required as string[] | undefined) ?? []);
    out.properties = Object.fromEntries(
      Object.entries(props).map(([key, child]) => {
        // An optional field must still be answerable when every field becomes required.
        const makeNullable = opts.allRequired && !required.has(key) && child.nullable !== true;
        return [key, toStrictJsonSchema(makeNullable ? { ...child, nullable: true } : child, opts)];
      }),
    );
    out.additionalProperties = false;
    if (opts.allRequired) out.required = Object.keys(props);
  }
  if (out.type === 'array' && out.items && typeof out.items === 'object') {
    out.items = toStrictJsonSchema(out.items as Schema, opts);
  }
  if (nullable === true && typeof out.type === 'string') {
    out.type = [out.type, 'null'];
    if (Array.isArray(out.enum)) out.enum = [...out.enum, null];
  }
  return out;
}
