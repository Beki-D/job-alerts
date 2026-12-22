import type { ExtractedJob } from '../extract/types';
import type { ExtractInput, ScoreInput, ScoreResult } from './ai.port';
import type { LlmRequest } from './llm';
import { EXTRACT_JSON_SCHEMA, parseExtractJson, parseScoreJson, SCORE_JSON_SCHEMA } from './parse';
import { EXTRACT_SYSTEM, extractPrompt, SCORE_SYSTEM, scorePrompt } from './prompts';

/**
 * A task owns its prompt, answer schema and parser; any LlmClient can run it.
 * `parse` throws a retryable ProviderError when the answer does not fit, so the chain retries or moves on.
 */
export interface AiTask<I, O> {
  /** Task name used in AI_CHAIN_<TASK> overrides. */
  readonly name: string;
  request(input: I): LlmRequest;
  parse(text: string): O;
}

export const EXTRACT_TASK: AiTask<ExtractInput, ExtractedJob[] | 'not_a_job'> = {
  name: 'extract',
  request: (input) => ({ system: EXTRACT_SYSTEM, prompt: extractPrompt(input), jsonSchema: EXTRACT_JSON_SCHEMA as unknown as Record<string, unknown> }),
  parse: parseExtractJson,
};

export const SCORE_TASK: AiTask<ScoreInput, ScoreResult> = {
  name: 'score',
  request: (input) => ({ system: SCORE_SYSTEM, prompt: scorePrompt(input), jsonSchema: SCORE_JSON_SCHEMA as unknown as Record<string, unknown> }),
  parse: parseScoreJson,
};
