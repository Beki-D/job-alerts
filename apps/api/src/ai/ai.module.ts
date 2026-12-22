import { Global, Module } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { loadSettings } from '../config/settings';
import { AI_SETTINGS } from './ai.port';
import { AiService, type AiSettings } from './ai.service';
import { AnthropicClient, type AnthropicEffort, type AnthropicSdk } from './clients/anthropic';
import { GeminiClient, type GeminiSdk } from './clients/gemini';
import { OllamaClient } from './clients/ollama';
import { OpenAiClient } from './clients/openai';
import { LLM_CLIENTS, type LlmClient } from './llm';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

@Global()
@Module({
  providers: [
    {
      provide: LLM_CLIENTS,
      useFactory: async (): Promise<LlmClient[]> => {
        const s = loadSettings();
        // The Gemini SDK's types are ES-module only; a dynamic import keeps this CommonJS app compiling.
        const { GoogleGenAI } = await import('@google/genai');
        const gemini = s.geminiApiKey ? (new GoogleGenAI({ apiKey: s.geminiApiKey }) as unknown as GeminiSdk) : null;
        const anthropic = s.anthropicApiKey ? (new Anthropic({ apiKey: s.anthropicApiKey }) as unknown as AnthropicSdk) : null;
        const effort = EFFORTS.includes(s.anthropicEffort) ? (s.anthropicEffort as AnthropicEffort) : null;
        return [
          // A call waits up to 2 minutes for a free slot, so batches slow down instead of stopping.
          new GeminiClient(gemini, s.geminiModel, { rpm: s.geminiRpm, maxWaitMs: 120_000 }),
          new OllamaClient(s.ollamaUrl, s.ollamaModel),
          new OpenAiClient(s.openaiApiKey, s.openaiModel, s.openaiBaseUrl),
          new AnthropicClient(anthropic, s.anthropicModel, effort),
        ];
      },
    },
    {
      provide: AI_SETTINGS,
      useFactory: (): AiSettings => {
        const s = loadSettings();
        return { chain: s.aiChain, taskChains: s.aiTaskChains, caps: s.aiCaps };
      },
    },
    AiService,
  ],
  exports: [AiService],
})
export class AiModule {}
