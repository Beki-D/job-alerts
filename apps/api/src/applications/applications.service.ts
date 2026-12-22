import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DRAFT_TASK, type DraftOutput } from './draft.task';
import { preparationStatus, reportBrowserApplied } from './quick-apply.service';
import { localToday } from '../config/today';

export type ApplicationStatus = 'SAVED' | 'DRAFT' | 'APPLIED';
export type ApplicationView = 'saved' | 'due' | 'needs-you';
export const outcomes = ['AWAITING_REPLY', 'INTERVIEW', 'OFFER', 'REJECTED', 'WITHDRAWN'] as const;
export type Outcome = typeof outcomes[number];
export type ApplicationAnswer = { question: string; answer: string };
type WritingSnapshot = {
  coverLetter: string;
  answers: ApplicationAnswer[];
  cv: { id: string; label: string } | null;
  at: string;
};

export interface ApplicationItem {
  id: string;
  status: ApplicationStatus;
  bookmarked: boolean;
  appliedAt: string | null;
  notes: string;
  outcome: string | null;
  followUp: string | null;
  coverLetter: string;
  keyPoints: DraftOutput['keyPoints'];
  questions: string[];
  answers: ApplicationAnswer[];
  revisions: unknown[];
  submission: unknown;
  instruction: string | null;
  draftedBy: string | null;
  editedAt: string | null;
  createdAt: string;
  updatedAt: string;
  cv: { id: string; label: string } | null;
  job: { id: string; title: string; company: string | null; location: string | null; deadline: string | null; applyUrl: string | null; status: string };
  matchId: string | null;
  score: number | null;
}

const include = { cv: { select: { id: true, label: true } }, job: true } as const;
type Row = Prisma.ApplicationGetPayload<{ include: typeof include }>;

export interface ApplicationPatch {
  coverLetter?: string;
  status?: 'DRAFT' | 'APPLIED';
  cvId?: string | null;
  bookmarked?: boolean;
  notes?: string;
  outcome?: Outcome | null;
  followUp?: string | null;
  answers?: ApplicationAnswer[];
  expectedUpdatedAt?: string;
}

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const array = <T>(value: Prisma.JsonValue) => Array.isArray(value) ? value as T[] : [];
const snapshot = (r: Row): WritingSnapshot => ({
  coverLetter: r.coverLetter, answers: array<ApplicationAnswer>(r.answers), cv: r.cv,
  at: r.updatedAt.toISOString(),
});
const history = (r: Row) => [...array<WritingSnapshot>(r.revisions), snapshot(r)].slice(-40);
const dueDay = () => localToday();
const activeOutcomes: Prisma.ApplicationWhereInput = { OR: [{ outcome: null }, { outcome: { notIn: ['OFFER', 'REJECTED', 'WITHDRAWN'] } }] };
const sensitiveQuestion = /\b(password|passcode|secret|one[ -]time code|credit card|debit card|bank account|social security|national id|passport|tax id|pin)\b/i;
const reusable = (item: unknown): item is ApplicationAnswer => {
  if (!item || typeof item !== 'object') return false;
  const { question, answer } = item as Partial<ApplicationAnswer>;
  return typeof question === 'string' && Boolean(question.trim()) && !sensitiveQuestion.test(question)
    && typeof answer === 'string' && Boolean(answer.trim()) && !/^\s*\d[\d -]{7,}\d\s*$/.test(answer);
};

const reviewOrder = ['interrupted', 'questions', 'needs_you', 'review', 'follow_up', 'paused', 'ready', 'working', 'draft'] as const;
type ReviewAction = typeof reviewOrder[number];

/** Application drafts: an AI-written cover letter per job from the person's own profile and CV, edited by hand and marked applied. */
@Injectable()
export class ApplicationsService {
  constructor(private readonly prisma: PrismaService, private readonly ai: AiService) {}

  async start(userId: string, jobId: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId }, select: { status: true, deadline: true } });
    if (!job) throw new NotFoundException('No such job.');
    if (job.status !== 'OPEN' || (job.deadline && job.deadline < dueDay())) throw new ConflictException('This job is closed.');
    const cv = await this.pickCv(userId);
    const row = await this.prisma.application.upsert({
      where: { userId_jobId: { userId, jobId } }, create: { userId, jobId, cvId: cv?.id }, update: {}, select: { id: true },
    });
    return row;
  }

  async reviewQueue(userId: string) {
    const today = dueDay();
    const rows = await this.prisma.application.findMany({
      where: { userId, OR: [
        { followUp: { lte: today }, ...activeOutcomes },
        { status: { not: 'APPLIED' }, job: { status: 'OPEN', OR: [{ deadline: null }, { deadline: { gte: today } }] },
          OR: [{ status: 'DRAFT' }, { browserPreparation: { isNot: null } }] },
      ] },
      select: { id: true, status: true, outcome: true, followUp: true, questions: true, answers: true,
        job: { select: { title: true, company: true, status: true, deadline: true } },
        browserPreparation: { select: { status: true, phase: true, updatedAt: true,
          events: { where: { action: { in: ['filled', 'needs_you', 'interrupted', 'paired', 'repaired', 'launch_requested', 'application_link_found', 'site_connected'] } },
            orderBy: { id: 'desc' }, take: 1, select: { action: true, detail: true } } } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    const items = rows.flatMap(row => {
      const prep = row.browserPreparation;
      const checkpoint = prep ? preparationStatus(prep) : '';
      const latest = prep?.events[0];
      const info = latest?.detail as { reason?: string; missing?: string[] } | undefined;
      const missing = latest?.action === 'filled' ? info?.missing ?? [] : [];
      const answered = new Set(array<ApplicationAnswer>(row.answers).filter(a => a.answer.trim()).map(a => a.question.trim().toLowerCase()));
      const open = row.status !== 'APPLIED' && row.job.status === 'OPEN' && (!row.job.deadline || row.job.deadline >= today);
      const questions = checkpoint === 'needs_you' ? missing.filter(q => !/^(sensitive|unlabelled|custom) field$/i.test(q)) : [];
      const prompts = checkpoint === 'needs_you' ? questions : array<string>(row.questions);
      const unanswered = new Set(prompts.map(q => q.trim().toLowerCase()).filter(q => q && !answered.has(q))).size;
      const followUp = row.followUp && row.followUp <= today && !['OFFER', 'REJECTED', 'WITHDRAWN'].includes(row.outcome ?? '');
      let action: ReviewAction | undefined;
      if (open && checkpoint === 'interrupted') action = 'interrupted';
      else if (open && checkpoint === 'review') action = 'review';
      else if (open && checkpoint === 'needs_you' && questions.length && unanswered && info?.reason === 'required_fields') action = 'questions';
      else if (open && checkpoint === 'needs_you') action = 'needs_you';
      else if (followUp) action = 'follow_up';
      else if (open && ['paused', 'ready', 'working'].includes(checkpoint)) action = checkpoint as ReviewAction;
      else if (open && row.status === 'DRAFT') action = unanswered ? 'questions' : 'draft';
      return action ? [{ id: row.id, title: row.job.title, company: row.job.company, action, unanswered,
        reason: checkpoint === 'needs_you' ? info?.reason : undefined, followUp: day(row.followUp) }] : [];
    });
    return items.sort((a, b) => reviewOrder.indexOf(a.action) - reviewOrder.indexOf(b.action)).slice(0, 6);
  }

  async submittedAnswers(userId: string, query: string, page: number) {
    const rows = await this.prisma.application.findMany({
      where: { userId, status: 'APPLIED', appliedAt: { not: null } },
      select: { id: true, appliedAt: true, submission: true, job: { select: { title: true, company: true } } },
      orderBy: [{ appliedAt: 'desc' }, { id: 'asc' }],
    });
    const term = query.toLocaleLowerCase();
    const matches = rows.flatMap(row => {
      const saved = row.submission as Partial<WritingSnapshot> | null;
      if (!Array.isArray(saved?.answers)) return [];
      return saved.answers.filter(reusable).filter(({ question, answer }) =>
        [question, answer, row.job.title, row.job.company ?? ''].some(value => value.toLocaleLowerCase().includes(term)))
        .map(item => ({ ...item, applicationId: row.id, appliedAt: row.appliedAt!.toISOString(), job: row.job }));
    });
    const offset = page * 15;
    return { items: matches.slice(offset, offset + 15), nextPage: matches.length > offset + 15 ? page + 1 : null };
  }

  async list(userId: string, status?: ApplicationStatus, view?: ApplicationView, q?: string): Promise<ApplicationItem[]> {
    const rows = await this.prisma.application.findMany({
      where: {
        userId, ...(status ? { status } : {}),
        ...(view === 'saved' ? { bookmarked: true } : {}),
        ...(view === 'due' ? { followUp: { lte: dueDay() }, ...activeOutcomes } : {}),
        ...(q ? { job: { OR: [{ title: { contains: q } }, { company: { contains: q } }, { location: { contains: q } }] } } : {}),
      },
      include: { ...include, browserPreparation: view === 'needs-you' ? { select: { status: true, phase: true, updatedAt: true } } : false },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    const items = await this.items(userId, rows);
    const browserNeedsYou = new Set(rows.filter(row => row.job.status === 'OPEN' && row.browserPreparation
      && ['needs_you', 'review', 'interrupted'].includes(preparationStatus(row.browserPreparation))).map(row => row.id));
    return view === 'needs-you'
      ? items.filter(item => item.status !== 'APPLIED' && (browserNeedsYou.has(item.id) || item.status === 'DRAFT' && item.questions.some(question => !item.answers.some(answer => answer.question === question && answer.answer.trim()))))
      : items;
  }

  async get(userId: string, id: string): Promise<ApplicationItem> {
    const row = await this.prisma.application.findFirst({ where: { id, userId }, include });
    if (!row) throw new NotFoundException('No such application.');
    return (await this.items(userId, [row]))[0]!;
  }

  /** Writes the draft for a job, or redrafts the existing one. A redraft keeps its status. */
  async draft(userId: string, jobId: string, opts: { instruction?: string; cvId?: string | null }): Promise<ApplicationItem> {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('No such job.');
    const cv = await this.pickCv(userId, opts.cvId);
    const profile = await this.prisma.profile.findUnique({ where: { userId } });
    const knowledge = profile?.knowledge.trim() ?? '';
    const cvText = cv?.text.trim() ?? '';
    if (!knowledge && !cvText) throw new BadRequestException('Add your profile or a CV first, so the draft has facts to use.');

    const instruction = opts.instruction?.trim() || null;
    const existing = await this.prisma.application.findUnique({ where: { userId_jobId: { userId, jobId } } });
    const contact = profile?.contact;
    const name = contact && typeof contact === 'object' && !Array.isArray(contact) && typeof contact.name === 'string' && contact.name.trim() ? contact.name.trim() : null;

    let drafted;
    try {
      drafted = await this.ai.runWithMeta(DRAFT_TASK, {
        job: {
          title: job.title,
          company: job.company,
          location: job.location,
          employmentType: job.employmentType,
          workArrangement: job.workArrangement,
          salaryText: job.salaryText,
          deadline: job.deadline ? job.deadline.toISOString().slice(0, 10) : null,
          description: job.description,
          applyUrl: job.applyUrl,
        },
        applicant: { name, knowledge, cvText },
        instruction,
        previousLetter: instruction && existing?.coverLetter.trim() ? existing.coverLetter : null,
        answers: array<ApplicationAnswer>(existing?.answers ?? []),
      });
    } catch (err) {
      if (err instanceof AiUnavailable) throw new ServiceUnavailableException(err.message);
      throw err;
    }

    const data = {
      cvId: cv?.id ?? null,
      coverLetter: drafted.result.coverLetter,
      keyPoints: drafted.result.keyPoints,
      questions: drafted.result.questions,
      instruction,
      draftedBy: drafted.by,
      editedAt: null,
    };
    const row = await this.prisma.$transaction(async tx => {
      const current = await tx.application.findUnique({ where: { userId_jobId: { userId, jobId } }, include });
      if (current?.updatedAt.getTime() !== existing?.updatedAt.getTime()) {
        throw new ConflictException('This application changed during drafting. Review it before trying again.');
      }
      if (!current) {
        const match = await tx.match.findUnique({ where: { userId_jobId: { userId, jobId } }, select: { status: true, statusAt: true, scoredAt: true } });
        return tx.application.create({ data: {
          userId, jobId, ...data, bookmarked: match?.status === 'SAVED',
          ...(match?.status === 'APPLIED' ? { status: 'APPLIED', appliedAt: match.statusAt ?? match.scoredAt } : {}),
        }, include });
      }
      return tx.application.update({
        where: { id: current.id }, include,
        data: {
          ...data, ...(current.status === 'SAVED' ? { status: 'DRAFT' } : {}),
          ...(current.coverLetter ? { revisions: history(current) } : {}),
        },
      });
    });
    return (await this.items(userId, [row]))[0]!;
  }

  async update(userId: string, id: string, patch: ApplicationPatch): Promise<ApplicationItem> {
    const cv = patch.cvId ? await this.pickCv(userId, patch.cvId) : null;
    const row = await this.prisma.$transaction(async tx => {
      const current = await tx.application.findFirst({ where: { id, userId }, include });
      if (!current) throw new NotFoundException('No such application.');
      if (patch.expectedUpdatedAt && patch.expectedUpdatedAt !== current.updatedAt.toISOString()) {
        throw new ConflictException('This application changed. Reopen it before saving.');
      }
      const now = new Date();
      const data: Prisma.ApplicationUncheckedUpdateInput = {
        notes: patch.notes, outcome: patch.outcome, bookmarked: patch.bookmarked,
        followUp: patch.followUp === undefined ? undefined : patch.followUp ? new Date(`${patch.followUp}T00:00:00Z`) : null,
        answers: patch.answers, status: patch.status, cvId: patch.cvId === undefined ? undefined : cv?.id ?? null,
      };
      const changedLetter = patch.coverLetter !== undefined && patch.coverLetter !== current.coverLetter;
      if (changedLetter) { data.coverLetter = patch.coverLetter; data.editedAt = now; }
      if ((changedLetter || patch.answers !== undefined || patch.cvId !== undefined) && (current.coverLetter || array(current.answers).length)) data.revisions = history(current);
      if (changedLetter && current.status === 'SAVED' && !patch.status) data.status = 'DRAFT';
      if (patch.status === 'APPLIED' && current.status !== 'APPLIED') {
        data.appliedAt = now;
        data.submission = {
          coverLetter: patch.coverLetter ?? current.coverLetter, answers: patch.answers ?? array<ApplicationAnswer>(current.answers),
          cv: patch.cvId === undefined ? current.cv : cv ? { id: cv.id, label: cv.label } : null, at: now.toISOString(),
        };
      }
      if (patch.status === 'DRAFT' && current.status === 'APPLIED') {
        data.appliedAt = null;
        if (patch.bookmarked === undefined && !current.bookmarked) {
          const match = await tx.match.findUnique({
            where: { userId_jobId: { userId, jobId: current.jobId } }, select: { status: true },
          });
          if (match?.status === 'SAVED') data.bookmarked = true;
        }
      }
      const next = await tx.application.update({ where: { id }, data, include });
      if (next.status === 'APPLIED' && current.status !== 'APPLIED') await reportBrowserApplied(tx, next.id);
      if (patch.status || patch.bookmarked !== undefined) {
        const status = next.status === 'APPLIED' ? 'APPLIED' : next.bookmarked ? 'SAVED' : 'NEW';
        await tx.match.updateMany({
          where: { userId, jobId: next.jobId, status: { not: status } }, data: { status, statusAt: now },
        });
      }
      return next;
    });
    return (await this.items(userId, [row]))[0]!;
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.prisma.$transaction(async tx => {
      const current = await tx.application.findFirst({ where: { id, userId } });
      if (!current) throw new NotFoundException('No such application.');
      await tx.application.delete({ where: { id } });
      await tx.match.updateMany({
        where: { userId, jobId: current.jobId, status: { in: ['SAVED', 'APPLIED'] } }, data: { status: 'NEW', statusAt: new Date() },
      });
    });
  }

  /** Jobs actions mirror the same tracking record used by Applications. */
  async setMatchStatus(userId: string, matchId: string, status: 'NEW' | 'SAVED' | 'HIDDEN' | 'APPLIED') {
    return this.prisma.$transaction(async tx => {
      const match = await tx.match.findFirst({ where: { id: matchId, userId } });
      if (!match) throw new NotFoundException('No such match.');
      const now = new Date();
      const key = { userId_jobId: { userId, jobId: match.jobId } };
      const record = await tx.application.findUnique({ where: key, include });
      if (status === 'APPLIED' && record?.status !== 'APPLIED') {
        const submission = record ? { ...snapshot(record), at: now.toISOString() } : { coverLetter: '', answers: [], cv: null, at: now.toISOString() };
        const data = { status, appliedAt: now, submission };
        const applied = await tx.application.upsert({ where: key, create: { userId, jobId: match.jobId, ...data }, update: data });
        await reportBrowserApplied(tx, applied.id);
      } else if (status === 'SAVED') {
        await tx.application.upsert({
          where: key, create: { userId, jobId: match.jobId, status, bookmarked: true }, update: { bookmarked: true, ...(record?.status === 'APPLIED' ? { status: 'DRAFT', appliedAt: null } : {}) },
        });
      } else if (status !== 'APPLIED' && record) {
        const untouched = !record.notes && !record.outcome && !record.followUp && !record.coverLetter
          && !array(record.answers).length && !array(record.revisions).length;
        // An APPLIED record's submission is only a snapshot of the (empty) draft, so it doesn't count as content.
        const emptySaved = record.status === 'SAVED' && untouched && !record.submission;
        const emptyApplied = record.status === 'APPLIED' && untouched
          && !await tx.browserPreparation.findUnique({ where: { applicationId: record.id }, select: { id: true } });
        if (emptySaved || emptyApplied) {
          await tx.application.delete({ where: key });
        } else {
          await tx.application.update({
            where: key,
            data: { bookmarked: false, ...(record.status === 'APPLIED' ? { status: 'DRAFT', appliedAt: null } : {}) },
          });
        }
      }
      return tx.match.update({ where: { id: matchId }, data: { status, statusAt: now }, select: { id: true, status: true, statusAt: true } });
    });
  }

  /** The given CV (must be the person's and not archived); null means no CV; omitted means the default one, if any. */
  private async pickCv(userId: string, cvId?: string | null) {
    if (cvId === null) return null;
    if (cvId) {
      const cv = await this.prisma.cv.findFirst({ where: { id: cvId, userId, archivedAt: null } });
      if (!cv) throw new BadRequestException('No such CV.');
      return cv;
    }
    return this.prisma.cv.findFirst({ where: { userId, archivedAt: null, isDefault: true } });
  }

  /** Rows as API items, with each job's match found in one query. */
  private async items(userId: string, rows: Row[]): Promise<ApplicationItem[]> {
    const matches = rows.length ? await this.prisma.match.findMany({ where: { userId, jobId: { in: rows.map((r) => r.jobId) } }, select: { id: true, jobId: true, score: true } }) : [];
    const byJob = new Map(matches.map((m) => [m.jobId, m]));
    return rows.map((r) => {
      const m = byJob.get(r.jobId);
      return {
        id: r.id,
        status: r.status === 'APPLIED' || r.status === 'SAVED' ? r.status : 'DRAFT',
        bookmarked: r.bookmarked,
        appliedAt: r.appliedAt?.toISOString() ?? null,
        notes: r.notes,
        outcome: r.outcome,
        followUp: day(r.followUp),
        coverLetter: r.coverLetter,
        keyPoints: Array.isArray(r.keyPoints) ? (r.keyPoints as DraftOutput['keyPoints']) : [],
        questions: Array.isArray(r.questions) ? (r.questions as string[]) : [],
        answers: array<ApplicationAnswer>(r.answers),
        revisions: array(r.revisions),
        submission: r.submission,
        instruction: r.instruction,
        draftedBy: r.draftedBy,
        editedAt: r.editedAt ? r.editedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        cv: r.cv,
        job: {
          id: r.job.id,
          title: r.job.title,
          company: r.job.company,
          location: r.job.location,
          deadline: r.job.deadline ? r.job.deadline.toISOString().slice(0, 10) : null,
          applyUrl: r.job.applyUrl,
          status: r.job.status,
        },
        matchId: m?.id ?? null,
        score: m?.score ?? null,
      };
    });
  }
}
