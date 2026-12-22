import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import { CriteriaSetConflict, CriteriaSetNotFound, CriteriaSetService, CriteriaValidationError } from '../criteria/criteria-sets.service';
import { activeSets, currentCriteria, freshMatchWhere } from '../criteria/ownership';
import type { ChatMessage, ChatProposal, Prisma } from '../generated/prisma/client';
import { MatcherService } from '../matching/matcher.service';
import { PrismaService } from '../prisma/prisma.service';
import { SourcesService } from '../sources/sources.service';
import { CHAT_TASK, HISTORY_LIMIT, KNOWLEDGE_LIMIT, MAX_PROPOSALS } from './chat.task';
import { applyProposal, fromDraft, loadContext, ProposalInvalid, type ValidProposal } from './proposals';
import { localToday } from '../config/today';

export interface ProposalItem {
  id: string;
  kind: string;
  summary: string;
  payload: unknown;
  status: string;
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

const SHOWN = 100;

const toProposal = (p: ChatProposal): ProposalItem => ({
  id: p.id, kind: p.kind, summary: p.summary, payload: p.payload, status: p.status, error: p.error, resolvedAt: p.resolvedAt ? p.resolvedAt.toISOString() : null,
});

const toMessage = (m: ChatMessage & { proposals: ChatProposal[] }): ChatMessageItem => ({
  id: m.id,
  role: m.role === 'assistant' ? 'assistant' : 'user',
  text: m.text,
  provider: m.provider,
  createdAt: m.createdAt.toISOString(),
  proposals: [...m.proposals].sort((a, b) => a.id.localeCompare(b.id)).map(toProposal),
});

/** A new uuid whose first block is the proposal's position, so a message's proposals list in the order the model gave them. */
const orderedId = (index: number) => `${index.toString(16).padStart(8, '0')}${randomUUID().slice(8)}`;

/**
 * The central chat: the person talks to the configured AI model, which may propose changes. A proposal is
 * checked when it is made and again when applied; nothing changes until the person applies it.
 */
@Injectable()
export class ChatService {
  private readonly log = new Logger('chat');

  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiService,
    private readonly sets: CriteriaSetService,
    private readonly sources: SourcesService,
    private readonly matcher: MatcherService,
  ) {}

  threads(userId: string) {
    return this.prisma.chatThread.findMany({ where: { userId }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] });
  }

  async pendingOverview(userId: string) {
    const pending = await this.prisma.chatProposal.groupBy({
      by: ['messageId'], where: { status: 'PENDING', message: { userId } }, _count: { _all: true },
    });
    const messages = await this.prisma.chatMessage.findMany({
      where: { userId, id: { in: pending.map(item => item.messageId) } },
      select: { id: true, threadId: true, thread: { select: { title: true } } },
    });
    const counts = new Map(pending.map(item => [item.messageId, item._count._all]));
    const groups = new Map<string | null, { threadId: string | null; title: string; count: number }>();
    for (const message of messages) {
      const group = groups.get(message.threadId) ?? { threadId: message.threadId, title: message.thread?.title ?? 'Chat', count: 0 };
      group.count += counts.get(message.id) ?? 0;
      groups.set(message.threadId, group);
    }
    return [...groups.values()];
  }

  async openThread(userId: string, jobId?: string) {
    if (!jobId) return this.prisma.chatThread.create({ data: { userId, title: 'New chat' } });
    const job = await this.prisma.job.findUnique({ where: { id: jobId }, select: { title: true } });
    if (!job) throw new NotFoundException('No such job.');
    return this.prisma.chatThread.upsert({
      where: { userId_jobId: { userId, jobId } }, create: { userId, jobId, title: job.title.slice(0, 100) }, update: {},
    });
  }

  private async thread(userId: string, id: string | null) {
    if (!id) return null;
    const thread = await this.prisma.chatThread.findFirst({ where: { id, userId } });
    if (!thread) throw new NotFoundException('No such chat.');
    return thread;
  }

  private async jobContext(userId: string, jobId: string | null) {
    if (jobId) {
      const [job, match, application] = await Promise.all([
        this.prisma.job.findUnique({ where: { id: jobId }, select: { title: true, company: true, location: true, deadline: true, status: true, description: true } }),
        this.prisma.match.findUnique({ where: { userId_jobId: { userId, jobId } }, select: { score: true, reasons: true, status: true, rejectedBy: true } }),
        this.prisma.application.findUnique({
          where: { userId_jobId: { userId, jobId } },
          select: { status: true, followUp: true, outcome: true, questions: true, cv: { select: { label: true } } },
        }),
      ]);
      return { job: job ? { ...job, description: job.description.slice(0, 6000) } : null, match, application };
    }
    const sets = (await activeSets(this.prisma, userId)).slice(0, 8);
    const today = localToday();
    const fresh = freshMatchWhere(await currentCriteria(this.prisma, sets.map(s => s.id)));
    const [matches, applications] = await Promise.all([
      Promise.all(sets.map(async set => ({
        set: set.name,
        jobs: await this.prisma.match.findMany({
          where: { AND: [fresh, { userId, setId: set.id, status: { in: ['NEW', 'SAVED'] }, rejectedBy: null,
            job: { status: 'OPEN', OR: [{ deadline: null }, { deadline: { gte: today } }] } }] },
          select: { score: true, status: true, job: { select: { title: true, company: true, location: true, deadline: true } } },
          orderBy: [{ score: 'desc' }, { id: 'asc' }], take: 3,
        }),
      }))),
      this.prisma.application.findMany({
        where: { userId }, select: { status: true, followUp: true, outcome: true, job: { select: { title: true, company: true } } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: 8,
      }),
    ]);
    return { matches, recentApplications: applications };
  }

  /** The last 100 messages, oldest first. */
  async list(userId: string, threadId: string | null = null): Promise<ChatMessageItem[]> {
    await this.thread(userId, threadId);
    const rows = await this.prisma.chatMessage.findMany({ where: { userId, threadId }, include: { proposals: true }, orderBy: { createdAt: 'desc' }, take: SHOWN });
    return rows.reverse().map(toMessage);
  }

  /** Stores the person's message, asks the model, stores its answer with the valid proposals. Returns both messages. */
  async send(userId: string, text: string, threadId: string | null = null): Promise<ChatMessageItem[]> {
    const thread = await this.thread(userId, threadId);
    const earlier = await this.prisma.chatMessage.findMany({ where: { userId, threadId }, orderBy: { createdAt: 'desc' }, take: HISTORY_LIMIT });
    const history = earlier.reverse().map((m) => ({ role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant', text: m.text }));
    const userMessage = await this.prisma.chatMessage.create({ data: { userId, threadId, role: 'user', text }, include: { proposals: true } });
    if (thread) await this.prisma.chatThread.update({
      where: { id: thread.id },
      data: { updatedAt: new Date(), ...(thread.title === 'New chat' && !thread.jobId ? { title: text.replace(/\s+/g, ' ').slice(0, 90) } : {}) },
    });

    const ctx = await loadContext(this.prisma, this.sets, userId);
    let answer;
    try {
      answer = await this.ai.runWithMeta(CHAT_TASK, {
        history,
        message: text,
        context: { sets: ctx.sets, sources: ctx.sources.map(({ type, handle, label, setName }) => ({ type, handle, label, setName })),
          knowledge: ctx.knowledge.slice(0, KNOWLEDGE_LIMIT), jobs: await this.jobContext(userId, thread?.jobId ?? null) },
      });
    } catch (err) {
      if (err instanceof AiUnavailable) throw new ServiceUnavailableException(`No AI model could answer right now: ${err.causes.join('; ')}`);
      throw err;
    }

    const valid: ValidProposal[] = [];
    for (const draft of answer.result.proposals) {
      try {
        valid.push(fromDraft(draft, ctx));
      } catch (err) {
        if (!(err instanceof ProposalInvalid)) throw err;
        this.log.warn(`Dropped an invalid ${draft.kind} proposal`);
      }
    }
    const reply = await this.prisma.chatMessage.create({
      data: {
        userId,
        threadId,
        role: 'assistant',
        text: answer.result.reply,
        provider: answer.by,
        // Never the same instant as the person's message, so the order is stable.
        createdAt: new Date(Math.max(Date.now(), userMessage.createdAt.getTime() + 1)),
        proposals: { create: valid.slice(0, MAX_PROPOSALS).map((p, i) => ({ id: orderedId(i), kind: p.kind, summary: p.summary, payload: p.payload as unknown as Prisma.InputJsonValue })) },
      },
      include: { proposals: true },
    });
    return [toMessage(userMessage), toMessage(reply)];
  }

  /**
   * Applies a pending proposal after checking it again against current data. A failed check or service error marks it
   * FAILED and is reported to the person (400, or 409 when the source already exists); other errors leave it PENDING.
   */
  async apply(userId: string, proposalId: string): Promise<ProposalItem> {
    const proposal = await this.pending(userId, proposalId);
    try {
      await applyProposal({ prisma: this.prisma, sets: this.sets, sources: this.sources, matcher: this.matcher }, userId, proposal);
    } catch (err) {
      if (err instanceof ConflictException) {
        await this.fail(proposal.id, err.message);
        throw err;
      }
      if (err instanceof ProposalInvalid || err instanceof CriteriaValidationError || err instanceof CriteriaSetNotFound || err instanceof CriteriaSetConflict || err instanceof BadRequestException) {
        await this.fail(proposal.id, err.message);
        throw err instanceof BadRequestException ? err : new BadRequestException(err.message);
      }
      throw err;
    }
    return toProposal(await this.prisma.chatProposal.update({ where: { id: proposal.id }, data: { status: 'APPLIED', error: null, resolvedAt: new Date() } }));
  }

  async dismiss(userId: string, proposalId: string): Promise<ProposalItem> {
    const proposal = await this.pending(userId, proposalId);
    return toProposal(await this.prisma.chatProposal.update({ where: { id: proposal.id }, data: { status: 'DISMISSED', resolvedAt: new Date() } }));
  }

  /** Deletes the person's whole conversation; proposals go with their messages. */
  async clear(userId: string, threadId: string | null = null): Promise<void> {
    await this.thread(userId, threadId);
    await this.prisma.chatMessage.deleteMany({ where: { userId, threadId } });
  }

  /** The person's proposal; 404 when it is not theirs, 409 when it is no longer pending. */
  private async pending(userId: string, proposalId: string): Promise<ChatProposal> {
    const proposal = await this.prisma.chatProposal.findFirst({ where: { id: proposalId, message: { userId } } });
    if (!proposal) throw new NotFoundException('No such proposal.');
    if (proposal.status !== 'PENDING') throw new ConflictException(`This change was already ${proposal.status === 'APPLIED' ? 'applied' : proposal.status === 'DISMISSED' ? 'dismissed' : 'tried and failed'}.`);
    return proposal;
  }

  private async fail(proposalId: string, error: string): Promise<void> {
    await this.prisma.chatProposal.update({ where: { id: proposalId }, data: { status: 'FAILED', error, resolvedAt: new Date() } });
  }
}
