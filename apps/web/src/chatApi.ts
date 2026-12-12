import { call, type Rules } from './api';

export type ProposalKind = 'criteria' | 'add_source' | 'knowledge_add' | 'knowledge_replace';
export type ProposalStatus = 'PENDING' | 'APPLIED' | 'DISMISSED' | 'FAILED';

export interface ProposalItem {
  id: string;
  kind: ProposalKind;
  summary: string;
  payload: unknown;
  status: ProposalStatus;
  error: string | null;
  resolvedAt: string | null;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  provider: string | null;
  createdAt: string;
  proposals: ProposalItem[];
}

export interface CriteriaPayload {
  setId: string;
  setName: string;
  description?: string;
  rules?: Rules;
  before: { description: string; rules: Rules };
}

export type AddSourcePayload = { label?: string; criteriaSetId?: string; setName?: string } & (
  | { type: 'telegram_channel'; handle: string }
  | { type: 'website'; url: string }
);

export interface KnowledgeAddPayload {
  text: string;
}

export interface KnowledgeReplacePayload {
  find: string;
  replace: string;
}

/** A question asked on the Dashboard; Chat sends it when it opens. */
export const ASK_KEY = 'job-alerts.ask';

export interface ChatThread {
  id: string;
  jobId: string | null;
  title: string;
}

const chatPath = (thread?: string | null) => thread ? `/chat?thread=${encodeURIComponent(thread)}` : '/chat';

export const chatApi = {
  list: (thread?: string | null) => call<{ messages: ChatMessageItem[] }>('GET', chatPath(thread)),
  pending: () => call<{ items: { threadId: string | null; title: string; count: number }[] }>('GET', '/chat/pending'),
  send: (text: string, thread?: string | null) => call<{ messages: ChatMessageItem[] }>('POST', '/chat', { text, ...(thread ? { thread } : {}) }),
  threads: () => call<{ items: ChatThread[] }>('GET', '/chat/threads'),
  openThread: (jobId?: string) => call<ChatThread>('POST', '/chat/threads', jobId ? { jobId } : {}),
  apply: (id: string) => call<ProposalItem>('POST', `/chat/proposals/${id}/apply`),
  dismiss: (id: string) => call<ProposalItem>('POST', `/chat/proposals/${id}/dismiss`),
  clear: (thread?: string | null) => call<null>('DELETE', chatPath(thread)),
};
