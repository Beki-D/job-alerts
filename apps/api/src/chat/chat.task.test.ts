import { describe, expect, it } from 'vitest';
import { ProviderError } from '../ai/ai.port';
import { CHAT_JSON_SCHEMA, CHAT_TASK, type ChatInput, chatPrompt, parseChatJson } from './chat.task';

const input: ChatInput = {
  history: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'hi, how can I help?' }],
  message: 'I only want remote jobs',
  context: {
    sets: [{ id: 'set-1', name: 'Default', description: 'Backend roles', rules: { salaryNotStated: 'keep' } }],
    sources: [{ type: 'telegram_channel', handle: 'demo_jobs', label: 'Demo', setName: 'Default' }],
    knowledge: 'x'.repeat(13000),
  },
};

describe('chat task', () => {
  it('is named chat and builds a request with the context, history and answer schema', () => {
    expect(CHAT_TASK.name).toBe('chat');
    const req = CHAT_TASK.request(input);
    expect(req.system).toMatch(/only when the person presses Apply/);
    expect(req.system).toMatch(/At most 3 proposals/);
    expect(req.prompt).toContain('id set-1');
    expect(req.prompt).toContain('Backend roles');
    expect(req.prompt).toContain('telegram_channel demo_jobs');
    expect(req.prompt).toContain('Person: hello');
    expect(req.prompt).toContain('Assistant: hi, how can I help?');
    expect(req.prompt).toContain('I only want remote jobs');
    expect(req.jsonSchema).toBe(CHAT_JSON_SCHEMA);
    expect(CHAT_JSON_SCHEMA.required).toEqual(['reply', 'proposals']);
  });

  it('truncates the knowledge to 12000 characters', () => {
    const prompt = chatPrompt(input);
    expect(prompt).toContain('x'.repeat(12000));
    expect(prompt).not.toContain('x'.repeat(12001));
  });

  it('parses a reply with proposals, filling missing fields with null and accepting fenced JSON', () => {
    const text = '```json\n' + JSON.stringify({
      reply: ' Sure. ',
      proposals: [
        { kind: 'knowledge_add', summary: 'Add a fact', knowledgeText: 'I speak Amharic', setId: null },
        { kind: 'add_source', summary: 'Add channel', sourceType: 'telegram_channel', sourceHandle: 'sample_jobs' },
      ],
    }) + '\n```';
    const out = parseChatJson(text);
    expect(out.reply).toBe('Sure.');
    expect(out.proposals).toHaveLength(2);
    expect(out.proposals[0]).toMatchObject({ kind: 'knowledge_add', knowledgeText: 'I speak Amharic', setId: null, rulesJson: null, sourceType: null });
    expect(out.proposals[1]).toMatchObject({ kind: 'add_source', sourceType: 'telegram_channel', sourceHandle: 'sample_jobs', knowledgeText: null });
  });

  it('leaves out a proposal of an unknown shape but keeps the reply', () => {
    const out = parseChatJson(JSON.stringify({ reply: 'ok', proposals: [{ kind: 'delete_everything', summary: 'x' }, 'nonsense', { kind: 'criteria' }] }));
    expect(out).toEqual({ reply: 'ok', proposals: [] });
  });

  it('throws a retryable error for non-JSON, an empty reply or a missing reply', () => {
    for (const bad of ['no json here', JSON.stringify({ reply: '  ', proposals: [] }), JSON.stringify({ proposals: [] })]) {
      try {
        parseChatJson(bad);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(ProviderError);
        expect((err as ProviderError).retryable).toBe(true);
      }
    }
  });
});
