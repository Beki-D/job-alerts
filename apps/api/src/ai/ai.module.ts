import { Global, Module } from '@nestjs/common';
import { loadSettings } from '../config/settings';
import { AI_PROVIDERS, AI_SETTINGS } from './ai.port';
import { AiService } from './ai.service';
import { type GeminiClient, GeminiProvider } from './gemini.adapter';
import { OllamaProvider } from './ollama.adapter';

@Global()
@Module({
  providers: [
    {
      provide: AI_PROVIDERS,
      useFactory: async () => {
        const s = loadSettings();
        // The SDK's types are ES-module only; a dynamic import keeps this CommonJS app compiling.
        const { GoogleGenAI } = await import('@google/genai');
        const client = s.geminiApiKey ? (new GoogleGenAI({ apiKey: s.geminiApiKey }) as unknown as GeminiClient) : null;
        return [new GeminiProvider(client, s.geminiModel), new OllamaProvider(s.ollamaUrl, s.ollamaModel)];
      },
    },
    { provide: AI_SETTINGS, useFactory: () => ({ aiDailyCap: loadSettings().aiDailyCap }) },
    AiService,
  ],
  exports: [AiService],
})
export class AiModule {}
