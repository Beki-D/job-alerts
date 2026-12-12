import { describe, expect, it } from 'vitest';
import { loadSettings } from './settings';

describe('loadSettings: AI providers', () => {
  it('defaults to Gemini then Ollama, Gemini capped by AI_DAILY_CAP', () => {
    const s = loadSettings({});
    expect(s.aiChain).toEqual(['gemini', 'ollama']);
    expect(s.aiCaps).toEqual({ gemini: 400 });
    expect(s.aiTaskChains).toEqual({});
    expect(s.anthropicModel).toBe('claude-opus-5-5');
  });

  it('reads the chain, per-task chains and per-provider caps', () => {
    const s = loadSettings({ AI_CHAIN: ' OpenAI, anthropic ,ollama', AI_CHAIN_SCORE: 'anthropic', AI_CAP_OPENAI: '50', AI_DAILY_CAP: '100', AI_CAP_GEMINI: '20' });
    expect(s.aiChain).toEqual(['openai', 'anthropic', 'ollama']);
    expect(s.aiTaskChains).toEqual({ score: ['anthropic'] });
    expect(s.aiCaps).toEqual({ gemini: 20, openai: 50 });
  });

  it('ignores empty per-task chain variables', () => {
    expect(loadSettings({ AI_CHAIN_EXTRACT: '' }).aiTaskChains).toEqual({});
  });
});
