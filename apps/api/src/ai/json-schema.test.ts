import { describe, expect, it } from 'vitest';
import { toStrictJsonSchema } from './json-schema';
import { EXTRACT_JSON_SCHEMA } from './parse';

const schema = EXTRACT_JSON_SCHEMA as unknown as Record<string, unknown>;
const job = (s: Record<string, unknown>) => ((s.properties as any).jobs.items as Record<string, any>);

describe('toStrictJsonSchema', () => {
  it('turns nullable into a null union, including enums, and closes every object', () => {
    const out = toStrictJsonSchema(schema, { allRequired: false });
    expect(out.additionalProperties).toBe(false);
    expect(job(out).additionalProperties).toBe(false);
    expect(job(out).properties.company).toEqual({ type: ['string', 'null'] });
    expect(job(out).properties.salaryPeriod.enum).toEqual(['month', 'year', 'hour', 'day', null]);
    expect(JSON.stringify(out)).not.toContain('nullable');
    expect(job(out).required).toEqual(['title', 'description', 'language']);
  });

  it('with allRequired lists every property and makes the optional ones nullable', () => {
    const out = toStrictJsonSchema(schema, { allRequired: true });
    expect(job(out).required).toHaveLength(Object.keys(job(out).properties).length);
    expect(job(out).properties.title.type).toBe('string');
  });

  it('does not change the input', () => {
    const before = JSON.stringify(schema);
    toStrictJsonSchema(schema, { allRequired: true });
    expect(JSON.stringify(schema)).toBe(before);
  });
});
