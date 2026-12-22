import { isDeepStrictEqual } from 'node:util';
import { CriteriaSetService } from '../criteria/criteria-sets.service';
import { type Rules, rulesSchema } from '../criteria/hard-rules';
import type { MatcherService } from '../matching/matcher.service';
import type { PrismaService } from '../prisma/prisma.service';
import { handle, label, pageUrl, type SourcesService } from '../sources/sources.service';
import type { ProposalDraft, ProposalKind } from './chat.task';

/** A proposal (or a stored one being applied) that does not hold up against the current data. The message is shown to the person. */
export class ProposalInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProposalInvalid';
  }
}

export interface SetInfo {
  id: string;
  name: string;
  description: string;
  rules: Rules;
  version?: number;
}

export interface SourceInfo {
  type: string;
  handle: string;
  label: string;
  setName: string;
}

/** What proposals are checked against: the person's active sets and sources, and their full knowledge text. */
export interface ProposalContext {
  sets: SetInfo[];
  sources: SourceInfo[];
  knowledge: string;
}

export interface CriteriaPayload {
  setId: string;
  setName: string;
  description?: string;
  rules?: Rules;
  before: { description: string; rules: Rules };
}
export type AddSourcePayload =
  | { type: 'telegram_channel'; handle: string; label?: string; criteriaSetId?: string; setName?: string }
  | { type: 'website'; url: string; label?: string; criteriaSetId?: string; setName?: string };
export interface KnowledgeAddPayload {
  text: string;
}
export interface KnowledgeReplacePayload {
  find: string;
  replace: string;
}

export type Checked =
  | { kind: 'criteria'; payload: CriteriaPayload }
  | { kind: 'add_source'; payload: AddSourcePayload }
  | { kind: 'knowledge_add'; payload: KnowledgeAddPayload }
  | { kind: 'knowledge_replace'; payload: KnowledgeReplacePayload };

export const KNOWLEDGE_HEADING = '## Facts shared in chat';
const MAX_DESCRIPTION = 4000;
const MAX_FACT = 2000;
const MAX_SUMMARY = 200;

export async function loadContext(prisma: PrismaService, sets: CriteriaSetService, userId: string): Promise<ProposalContext> {
  const list = await sets.list(userId);
  const first = list[0]!;
  const byId = new Map(list.map((s) => [s.id, s]));
  const sources = await prisma.source.findMany({ orderBy: [{ type: 'asc' }, { label: 'asc' }] });
  const profile = await prisma.profile.findUnique({ where: { userId } });
  return {
    sets: list.map((s) => ({ id: s.id, name: s.name, description: s.description, rules: s.rules, version: s.version })),
    sources: sources.map((s) => ({ type: s.type, handle: s.handle, label: s.label, setName: (s.criteriaSetId ? byId.get(s.criteriaSetId) : undefined)?.name ?? first.name })),
    knowledge: profile?.knowledge ?? '',
  };
}

// ---- secrets: never keep these in the knowledge text ----

const CARD = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/;
const IBAN_COMPACT = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/;
const IBAN_SPACED = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,4})?\b/;
const SECRET_WORD = /\b(?:password|passcode|pin)\b\s*(?:is\b|[:=-])?\s*\S+/i;

export function looksSecret(text: string): boolean {
  return CARD.test(text) || IBAN_COMPACT.test(text) || IBAN_SPACED.test(text) || SECRET_WORD.test(text);
}

function noSecret(text: string): void {
  if (looksSecret(text)) throw new ProposalInvalid('That looks like a password, PIN or card or bank number. Those are never kept in your knowledge.');
}

// ---- validation: one checker per kind, used when the model answers and again when applying ----

const summaryOf = (s: string) => s.trim().replace(/\s+/g, ' ').slice(0, MAX_SUMMARY);

function activeSet(ctx: ProposalContext, setId: unknown): SetInfo {
  const set = typeof setId === 'string' ? ctx.sets.find((s) => s.id === setId) : undefined;
  if (!set) throw new ProposalInvalid('That criteria set no longer exists or is archived.');
  return set;
}

function checkCriteria(raw: { setId?: unknown; description?: unknown; rules?: unknown }, ctx: ProposalContext): CriteriaPayload {
  const set = activeSet(ctx, raw.setId);
  const payload: CriteriaPayload = { setId: set.id, setName: set.name, before: { description: set.description, rules: set.rules } };
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== 'string') throw new ProposalInvalid('description: must be text');
    const description = raw.description.trim();
    if (description.length > MAX_DESCRIPTION) throw new ProposalInvalid(`description: at most ${MAX_DESCRIPTION} characters`);
    if (description) payload.description = description;
  }
  if (raw.rules !== undefined && raw.rules !== null) {
    const rules = rulesSchema.safeParse(raw.rules);
    if (!rules.success) throw new ProposalInvalid(rules.error.issues.map((i) => `${i.path.join('.') || 'rules'}: ${i.message}`).join('; '));
    payload.rules = rules.data;
  }
  if (payload.description === undefined && payload.rules === undefined) throw new ProposalInvalid('Nothing to change in the criteria.');
  return payload;
}

function checkAddSource(raw: { type?: unknown; handle?: unknown; url?: unknown; label?: unknown; criteriaSetId?: unknown }, ctx: ProposalContext): AddSourcePayload {
  const common: { label?: string; criteriaSetId?: string; setName?: string } = {};
  if (typeof raw.label === 'string') {
    const l = label.safeParse(raw.label);
    if (l.success) common.label = l.data;
  }
  if (raw.criteriaSetId !== undefined && raw.criteriaSetId !== null) {
    const set = activeSet(ctx, raw.criteriaSetId);
    common.criteriaSetId = set.id;
    common.setName = set.name;
  }
  if (raw.type === 'telegram_channel') {
    const h = handle.safeParse(raw.handle);
    if (!h.success) throw new ProposalInvalid('That is not a Telegram channel username or t.me link.');
    return { type: 'telegram_channel', handle: h.data, ...common };
  }
  if (raw.type === 'website') {
    const u = pageUrl.safeParse(raw.url);
    if (!u.success) throw new ProposalInvalid('That is not a web address.');
    return { type: 'website', url: u.data, ...common };
  }
  throw new ProposalInvalid('Unknown source type.');
}

/** One line, trimmed: facts are stored as bullet lines. */
const oneLine = (s: string) => s.trim().replace(/\s*\n\s*/g, ' ');

function checkKnowledgeAdd(raw: { text?: unknown }): KnowledgeAddPayload {
  const text = typeof raw.text === 'string' ? oneLine(raw.text) : '';
  if (!text || text.length > MAX_FACT) throw new ProposalInvalid(`text: 1 to ${MAX_FACT} characters`);
  noSecret(text);
  return { text };
}

/** Index of the only occurrence of `find` in `text`, or -1 when it is missing or occurs more than once. */
function onlyOccurrence(text: string, find: string): number {
  const first = text.indexOf(find);
  return first === -1 || text.indexOf(find, first + 1) !== -1 ? -1 : first;
}

function checkKnowledgeReplace(raw: { find?: unknown; replace?: unknown }, ctx: ProposalContext): KnowledgeReplacePayload {
  if (typeof raw.find !== 'string' || !raw.find.trim()) throw new ProposalInvalid('find: the text to replace is missing');
  if (typeof raw.replace !== 'string' || raw.replace.length > MAX_FACT) throw new ProposalInvalid(`replace: at most ${MAX_FACT} characters`);
  if (onlyOccurrence(ctx.knowledge, raw.find) === -1) throw new ProposalInvalid('The text to replace is no longer in your knowledge exactly once.');
  const replace = raw.replace.trim();
  noSecret(replace);
  return { find: raw.find, replace };
}

/** Checks a stored payload (the shape the web UI shows) against the current data; throws ProposalInvalid. */
export function checkPayload(kind: string, payload: unknown, ctx: ProposalContext): Checked {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  switch (kind) {
    case 'criteria':
      return { kind, payload: checkCriteria(p, ctx) };
    case 'add_source':
      return { kind, payload: checkAddSource({ ...p, criteriaSetId: p.criteriaSetId }, ctx) };
    case 'knowledge_add':
      return { kind, payload: checkKnowledgeAdd(p) };
    case 'knowledge_replace':
      return { kind, payload: checkKnowledgeReplace(p, ctx) };
    default:
      throw new ProposalInvalid('Unknown kind of change.');
  }
}

export interface ValidProposal {
  kind: ProposalKind;
  summary: string;
  payload: Checked['payload'];
}

const blank = (s: string | null) => (s && s.trim() ? s : undefined);

/** Turns what the model wrote into a stored proposal, or throws ProposalInvalid (the caller drops it, logging only the kind). */
export function fromDraft(d: ProposalDraft, ctx: ProposalContext): ValidProposal {
  const summary = summaryOf(d.summary);
  if (!summary) throw new ProposalInvalid('summary is missing');
  let checked: Checked;
  switch (d.kind) {
    case 'criteria': {
      let rules: unknown;
      if (blank(d.rulesJson)) {
        try {
          rules = JSON.parse(d.rulesJson!);
        } catch {
          throw new ProposalInvalid('rulesJson: not valid JSON');
        }
      }
      checked = { kind: 'criteria', payload: checkCriteria({ setId: d.setId, description: blank(d.description), rules }, ctx) };
      break;
    }
    case 'add_source': {
      const isChannel = d.sourceType === 'telegram_channel';
      checked = {
        kind: 'add_source',
        payload: checkAddSource({ type: d.sourceType, handle: isChannel ? d.sourceHandle : undefined, url: isChannel ? undefined : d.sourceHandle, label: d.sourceLabel, criteriaSetId: blank(d.setId) }, ctx),
      };
      const key = (checked.payload.type === 'website' ? checked.payload.url : checked.payload.handle).toLowerCase();
      if (ctx.sources.some((s) => s.handle.toLowerCase() === key)) throw new ProposalInvalid('already a source');
      break;
    }
    case 'knowledge_add':
      checked = { kind: 'knowledge_add', payload: checkKnowledgeAdd({ text: d.knowledgeText }) };
      break;
    case 'knowledge_replace':
      checked = { kind: 'knowledge_replace', payload: checkKnowledgeReplace({ find: d.knowledgeFind, replace: d.knowledgeText }, ctx) };
      break;
  }
  return { kind: checked.kind, summary, payload: checked.payload };
}

// ---- knowledge text edits ----

/** Adds a fact as a bullet under the "Facts shared in chat" heading (created at the end when missing); the same text is not added twice. */
export function addFact(knowledge: string, text: string): string {
  const fact = text.trim();
  const same = (line: string) => line.trim().replace(/^[-*]\s+/, '').trim().toLowerCase() === fact.toLowerCase();
  if (knowledge.split('\n').some(same)) return knowledge;
  const bullet = `- ${fact}`;
  const lines = knowledge.split('\n');
  const at = lines.findIndex((l) => l.trim() === KNOWLEDGE_HEADING);
  if (at === -1) return `${knowledge.trimEnd()}${knowledge.trim() ? '\n\n' : ''}${KNOWLEDGE_HEADING}\n\n${bullet}\n`;
  let end = lines.findIndex((l, i) => i > at && /^#{1,6}\s/.test(l));
  if (end === -1) end = lines.length;
  let last = end - 1;
  while (last > at && !lines[last]!.trim()) last--;
  lines.splice(last + 1, 0, ...(last === at ? ['', bullet] : [bullet]));
  return lines.join('\n');
}

// ---- apply ----

export interface ApplyDeps {
  prisma: PrismaService;
  sets: CriteriaSetService;
  sources: Pick<SourcesService, 'add'>;
  matcher: Pick<MatcherService, 'matchPending'>;
}

/** Re-checks the stored proposal against current data, then makes the change. Throws ProposalInvalid, or the service's own errors. */
export async function applyProposal(deps: ApplyDeps, userId: string, proposal: { kind: string; payload: unknown }): Promise<void> {
  const { prisma, sets } = deps;
  const context = await loadContext(prisma, sets, userId);
  const checked = checkPayload(proposal.kind, proposal.payload, context);
  switch (checked.kind) {
    case 'criteria': {
      const p = checked.payload;
      const before = (proposal.payload as Partial<CriteriaPayload>).before;
      if (!before || before.description !== p.before.description || !isDeepStrictEqual(before.rules, p.before.rules)) {
        throw new ProposalInvalid('The criteria changed after this proposal. Ask again before applying.');
      }
      await sets.update(userId, p.setId, { description: p.description, rules: p.rules, expectedVersion: activeSet(context, p.setId).version });
      void deps.matcher.matchPending(userId).catch(() => undefined);
      return;
    }
    case 'add_source': {
      const { setName: _setName, ...input } = checked.payload;
      await deps.sources.add(input);
      return;
    }
    case 'knowledge_add': {
      const { text } = checked.payload;
      await prisma.$transaction(async (tx) => {
        const current = (await tx.profile.findUnique({ where: { userId } }))?.knowledge ?? '';
        const knowledge = addFact(current, text);
        if (knowledge === current) return;
        await tx.profile.upsert({ where: { userId }, create: { userId, knowledge }, update: { knowledge } });
      });
      return;
    }
    case 'knowledge_replace': {
      const { find, replace } = checked.payload;
      await prisma.$transaction(async (tx) => {
        const current = (await tx.profile.findUnique({ where: { userId } }))?.knowledge ?? '';
        const at = onlyOccurrence(current, find);
        if (at === -1) throw new ProposalInvalid('The text to replace is no longer in your knowledge exactly once.');
        const knowledge = `${current.slice(0, at)}${replace}${current.slice(at + find.length)}`;
        await tx.profile.update({ where: { userId }, data: { knowledge } });
      });
      return;
    }
  }
}
