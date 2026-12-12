import { Icon } from '../Icon';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Rules } from '../api';
import {
  ASK_KEY,
  chatApi,
  type AddSourcePayload,
  type ChatMessageItem,
  type CriteriaPayload,
  type KnowledgeAddPayload,
  type KnowledgeReplacePayload,
  type ProposalItem,
  type ProposalKind,
} from '../chatApi';
import './Chat.css';

const KIND_LABEL: Record<ProposalKind, string> = {
  criteria: 'Preferences change',
  add_source: 'New source',
  knowledge_add: 'Add to profile',
  knowledge_replace: 'Edit profile',
};

const EXAMPLES = ['Add a set for remote Flutter jobs', 'Exclude internships from my default set', 'Remember that I can start in two weeks'];

/** Query keys the other pages use, refreshed after a proposal is applied. */
const REFRESH: Record<ProposalKind, string[]> = {
  criteria: ['criteria-sets', 'sources', 'matches', 'counts'],
  add_source: ['sources', 'criteria-sets'],
  knowledge_add: ['profile'],
  knowledge_replace: ['profile'],
};

const RULE_LABELS: [keyof Rules, string][] = [
  ['salaryFloor', 'Salary floor'],
  ['employmentTypes', 'Job types'],
  ['workArrangements', 'Work arrangements'],
  ['locations', 'Locations'],
  ['excludeWords', 'Excluded words'],
  ['salaryNotStated', 'Salary not stated'],
];

function showRule(key: keyof Rules, rules: Rules): string {
  const value = rules[key];
  if (value === undefined) return 'not set';
  if (key === 'salaryFloor' && rules.salaryFloor) return `${rules.salaryFloor.amount} ${rules.salaryFloor.currency} per ${rules.salaryFloor.period}`;
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'none';
  if (key === 'salaryNotStated') return value === 'hide' ? 'hide the job' : 'keep the job';
  return String(value);
}

/** One line per rule that differs: "Label: old → new". */
function ruleChanges(before: Rules, after: Rules): string[] {
  const lines: string[] = [];
  for (const [key, label] of RULE_LABELS) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    lines.push(`${label}: ${showRule(key, before)} → ${showRule(key, after)}`);
  }
  return lines;
}

function Quote({ label, text, after }: { label: string; text: string; after?: boolean }) {
  return (
    <div>
      <span className="proposal-label">{label}</span>
      <blockquote className={`proposal-quote${after ? ' proposal-quote-after' : ''}`}>{text}</blockquote>
    </div>
  );
}

function CriteriaDetails({ p }: { p: CriteriaPayload }) {
  const changes = p.rules ? ruleChanges(p.before.rules, p.rules) : [];
  return (
    <div className="proposal-details">
      <p>Set: {p.setName}</p>
      {p.description !== undefined && (
        <>
          <Quote label="Before" text={p.before.description || '(empty)'} />
          <Quote label="After" text={p.description || '(empty)'} after />
        </>
      )}
      {p.rules && (
        <div>
          <span className="proposal-label">Rule changes</span>
          {changes.length ? (
            <ul className="proposal-changes">
              {changes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No rule changes.</p>
          )}
        </div>
      )}
    </div>
  );
}

function SourceDetails({ p }: { p: AddSourcePayload }) {
  return (
    <div className="proposal-details">
      <p>{p.type === 'telegram_channel' ? `Telegram @${p.handle.replace(/^@/, '')}` : p.url}</p>
      {p.label && <p>Label: {p.label}</p>}
      {p.setName && <p>Set: {p.setName}</p>}
    </div>
  );
}

function ProposalDetails({ proposal }: { proposal: ProposalItem }) {
  switch (proposal.kind) {
    case 'criteria':
      return <CriteriaDetails p={proposal.payload as CriteriaPayload} />;
    case 'add_source':
      return <SourceDetails p={proposal.payload as AddSourcePayload} />;
    case 'knowledge_add':
      return (
        <div className="proposal-details">
          <Quote label="Add" text={(proposal.payload as KnowledgeAddPayload).text} />
        </div>
      );
    case 'knowledge_replace': {
      const p = proposal.payload as KnowledgeReplacePayload;
      return (
        <div className="proposal-details">
          <Quote label="Replace" text={p.find} />
          <Quote label="With" text={p.replace} after />
        </div>
      );
    }
  }
}

function ProposalCard({ proposal }: { proposal: ProposalItem }) {
  const qc = useQueryClient();
  const settle = async () => {
    await qc.invalidateQueries({ queryKey: ['chat'] });
  };
  const apply = useMutation({
    mutationFn: () => chatApi.apply(proposal.id),
    onSuccess: () => {
      for (const key of REFRESH[proposal.kind]) void qc.invalidateQueries({ queryKey: [key] });
    },
    onSettled: settle,
  });
  const dismiss = useMutation({ mutationFn: () => chatApi.dismiss(proposal.id), onSettled: settle });
  const busy = apply.isPending || dismiss.isPending;
  const error = apply.error ?? dismiss.error;

  return (
    <div className={`proposal proposal-${proposal.status.toLowerCase()}`}>
      <span className="proposal-kind">{KIND_LABEL[proposal.kind]}</span>
      <p className="proposal-summary">{proposal.summary}</p>
      <ProposalDetails proposal={proposal} />
      {proposal.status === 'PENDING' && (
        <div className="btn-row">
          <button type="button" className="primary small" disabled={busy} onClick={() => apply.mutate()}>
            Apply
          </button>
          <button type="button" className="small" disabled={busy} onClick={() => dismiss.mutate()}>
            Dismiss
          </button>
        </div>
      )}
      {proposal.status === 'APPLIED' && <p className="proposal-status ok">Applied</p>}
      {proposal.status === 'DISMISSED' && <p className="proposal-status muted">Dismissed</p>}
      {proposal.status === 'FAILED' && <p className="proposal-status error">Could not apply: {proposal.error ?? 'unknown error'}</p>}
      {proposal.status === 'PENDING' && error && <p className="error small">{error.message}</p>}
    </div>
  );
}

function Avatar() {
  return (
    <span className="chat-avatar" aria-hidden="true">
      <Icon name="spark" size={14} />
    </span>
  );
}

function Message({ message }: { message: ChatMessageItem }) {
  const mine = message.role === 'user';
  if (mine) {
    return (
      <div className="chat-msg chat-msg-user">
        <p className="chat-bubble">{message.text}</p>
      </div>
    );
  }
  return (
    <div className="chat-msg chat-msg-assistant">
      <Avatar />
      <div className="chat-msg-body">
        <p className="chat-bubble">{message.text}</p>
        {message.proposals.map((p) => (
          <ProposalCard key={p.id} proposal={p} />
        ))}
        {message.provider && <span className="chat-by">by {message.provider}</span>}
      </div>
    </div>
  );
}

function ChatConversation({ threadId, title }: { threadId: string | null; title: string }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const chat = useQuery({ queryKey: ['chat', threadId], queryFn: () => chatApi.list(threadId) });
  const messages = chat.data?.messages ?? [];

  const send = useMutation({
    mutationFn: (text: string) => chatApi.send(text, threadId),
    // The server keeps the question even when no model answers, so always reload the list.
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['chat'] });
      await qc.invalidateQueries({ queryKey: ['chat-threads'] });
    },
  });
  const clear = useMutation({
    mutationFn: () => chatApi.clear(threadId),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['chat'] });
    },
  });

  const pending = send.isPending ? send.variables : null;

  // A question asked on the Dashboard: send it once, then forget it.
  useEffect(() => {
    const asked = sessionStorage.getItem(ASK_KEY);
    if (!asked) return;
    sessionStorage.removeItem(ASK_KEY);
    send.mutate(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [messages.length, pending]);

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || send.isPending) return;
    setDraft('');
    send.mutate(text);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  function clearChat() {
    if (window.confirm('Clear the whole conversation? Applied changes stay.')) clear.mutate();
  }

  function pick(text: string) {
    setDraft(text);
    composerRef.current?.focus();
  }

  const empty = chat.isSuccess && messages.length === 0 && pending === null;

  return (
    <section className="chat-main" aria-label={title}>
      <header className="chat-head">
        <div className="chat-head-text">
          <h2 title={title}>{title}</h2>
          <p>Suggested changes appear as cards; nothing changes until you press Apply.</p>
        </div>
        <button type="button" className="chat-clear" disabled={clear.isPending || send.isPending || messages.length === 0} onClick={clearChat}>
          <Icon name="trash" size={15} />
          Clear chat
        </button>
      </header>

      <div className="chat-scroll">
      {chat.isLoading && <p className="muted chat-note">Loading…</p>}
      {chat.error && <p className="error chat-note">{chat.error.message}</p>}
      {clear.error && <p className="error chat-note">{clear.error.message}</p>}

      {empty ? (
        <div className="chat-empty">
          <span className="chat-empty-mark" aria-hidden="true"><Icon name="spark" size={22} /></span>
          <h3>How can I help with your search?</h3>
          <p>Ask a question, or tell me what to change in your criteria, sources or profile. Try one of these:</p>
          <div className="chat-examples">
            {EXAMPLES.map((ex) => (
              <button key={ex} type="button" onClick={() => pick(ex)}>
                {ex}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="chat-log" aria-live="polite">
          {messages.map((m) => (
            <Message key={m.id} message={m} />
          ))}
          {pending !== null && (
            <>
              <div className="chat-msg chat-msg-user">
                <p className="chat-bubble">{pending}</p>
              </div>
              <div className="chat-msg chat-msg-assistant">
                <Avatar />
                <div className="chat-msg-body">
                  <p className="chat-bubble chat-thinking">
                    <span className="sr-only">Thinking…</span>
                    <span className="chat-dots" aria-hidden="true"><i /><i /><i /></span>
                  </p>
                </div>
              </div>
            </>
          )}
          <div ref={endRef} />
        </div>
      )}
      </div>

      <form className="chat-composer" onSubmit={submit}>
        {send.error && <p className="error">{send.error.message}</p>}
        <label className="sr-only" htmlFor="chat-message">Message</label>
        <div className="composer-box">
          <textarea id="chat-message" ref={composerRef} rows={1} placeholder="Ask about your search, or tell me what to change…" value={draft} disabled={send.isPending} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown} />
          <button type="submit" className="send" aria-label="Send" disabled={send.isPending || !draft.trim()}>
            <Icon name="send" size={18} />
          </button>
        </div>
        <p className="chat-hint">Enter sends, Shift+Enter adds a line.</p>
      </form>
    </section>
  );
}

const readThread = () => window.location.hash.split('/')[1] ?? null;

export function Chat() {
  const qc = useQueryClient();
  const [threadId, setThread] = useState(readThread);
  const threads = useQuery({ queryKey: ['chat-threads'], queryFn: chatApi.threads });
  const create = useMutation({
    mutationFn: () => chatApi.openThread(),
    onSuccess: async thread => {
      await qc.invalidateQueries({ queryKey: ['chat-threads'] });
      window.location.hash = `chat/${thread.id}`;
    },
  });
  useEffect(() => {
    const update = () => setThread(readThread());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const conversations = threads.data?.items ?? [];
  const selected = conversations.find(item => item.id === threadId);
  return (
    <div className="chat-workspace">
      <aside className="chat-threads" aria-label="Chat threads">
        <div className="chat-threads-head">
          <span className="chat-threads-title">Chats</span>
          <button type="button" className="chat-new" disabled={create.isPending} onClick={() => create.mutate()}>
            <Icon name="plus" size={15} />
            New chat
          </button>
        </div>
        {create.error && <p className="error small" role="alert">{create.error.message}</p>}
        <nav className="chat-thread-list" aria-label="Conversations">
          <a href="#chat" aria-current={!threadId ? 'page' : undefined}>
            <Icon name="chat" size={16} />
            <span>General chat</span>
          </a>
          {conversations.length > 0 && <span className="chat-threads-label">Threads</span>}
          {conversations.map(thread => (
            <a key={thread.id} href={`#chat/${thread.id}`} aria-current={thread.id === threadId ? 'page' : undefined} title={thread.title}>
              <Icon name={thread.jobId ? 'jobs' : 'chat'} size={16} />
              <span>{thread.title}</span>
            </a>
          ))}
        </nav>
      </aside>
      <ChatConversation key={threadId ?? ''} threadId={threadId} title={selected?.title ?? (threadId ? 'Chat' : 'General chat')} />
    </div>
  );
}
