import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApplicationsService } from '../applications/applications.service';
import { z } from 'zod';
import { CriteriaSetService } from '../criteria/criteria-sets.service';
import { currentCriteria, freshMatchWhere } from '../criteria/ownership';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from './current-user';
import { applyContacts } from '../jobs/contacts';
import { parseBody, postLink } from './validate';
import { localToday } from '../config/today';

const STATUSES = ['NEW', 'SAVED', 'HIDDEN', 'APPLIED'] as const;

/** The score bands the Jobs page splits new jobs into (Best 70+, Possible 50–69, below 50). */
const BEST_MIN = 70;
const POSSIBLE_MIN = 50;
type NewBands = { best: number; possible: number; low: number; rescoring: number };
const noBands = (): NewBands => ({ best: 0, possible: 0, low: 0, rescoring: 0 });
const query = z.object({
  status: z.enum([...STATUSES, 'ALL']).optional(),
  minScore: z.coerce.number().min(0).max(100).optional(),
  maxScore: z.coerce.number().min(0).max(100).optional(),
  q: z.string().trim().max(200).optional(),
  source: z.uuid().optional(),
  deadlineWithinDays: z.coerce.number().int().positive().optional(),
  includeExpired: z.enum(['true', 'false']).optional(),
  /** Only matches owned by this criteria set. */
  set: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

@Controller('matches')
export class MatchesController {
  constructor(private readonly prisma: PrismaService, private readonly user: CurrentUser, private readonly sets: CriteriaSetService, private readonly applications: ApplicationsService) {}

  /** Every set the person has (archived ones too: old matches point at them) with its current criteria. */
  private async setContext(userId: string) {
    const all = await this.sets.list(userId, { includeArchived: true });
    const current = await currentCriteria(this.prisma, all.map((s) => s.id));
    return { all, byId: new Map(all.map((s) => [s.id, s])), fresh: freshMatchWhere(current) };
  }

  @Get()
  async list(@Query() raw: Record<string, string>) {
    const q = parseBody(query, raw);
    const userId = await this.user.id();
    const today = localToday();
    const deadlineFilter = q.deadlineWithinDays
      ? { deadline: { gte: today, lte: new Date(today.getTime() + q.deadlineWithinDays * 86_400_000) } }
      : q.includeExpired === 'true' ? {} : { OR: [{ deadline: null }, { deadline: { gte: today } }] };
    const ctx = await this.setContext(userId);
    const where: Prisma.MatchWhereInput = {
      userId,
      ...(q.set ? { setId: q.set } : {}),
      ...(q.status && q.status !== 'ALL' ? { status: q.status } : q.status === 'ALL' ? {} : { status: { not: 'HIDDEN' } }),
      ...(q.minScore !== undefined || q.maxScore !== undefined ? { score: { gte: q.minScore, lte: q.maxScore } } : {}),
      job: {
        ...(q.includeExpired === 'true' ? {} : { status: 'OPEN' }), ...deadlineFilter,
        ...(q.q ? { AND: [{ OR: [{ title: { contains: q.q } }, { company: { contains: q.q } }, { location: { contains: q.q } }] }] } : {}),
        ...(q.source ? { sightings: { some: { rawPost: { sourceId: q.source } } } } : {}),
      },
    };
    // Fresh scores first (best first), then stale ones waiting to be scored again by their set.
    const include = { job: { include: { sightings: { include: { rawPost: { include: { source: true } } } } } }, criteria: { select: { version: true, setId: true } } } as const;
    const orderBy: Prisma.MatchOrderByWithRelationInput[] = [{ score: 'desc' }, { job: { deadline: 'asc' } }, { id: 'asc' }];
    const freshWhere = { AND: [where, ctx.fresh] };
    const staleWhere = { AND: [where, { NOT: ctx.fresh }] };
    const [freshTotal, staleTotal] = await Promise.all([this.prisma.match.count({ where: freshWhere }), this.prisma.match.count({ where: staleWhere })]);
    const freshRows = q.offset < freshTotal ? await this.prisma.match.findMany({ where: freshWhere, include, orderBy, take: q.limit, skip: q.offset }) : [];
    const staleTake = q.limit - freshRows.length;
    const staleRows = staleTake > 0 ? await this.prisma.match.findMany({ where: staleWhere, include, orderBy, take: staleTake, skip: Math.max(0, q.offset - freshTotal) }) : [];
    const rows = [...freshRows.map((m) => ({ m, stale: false })), ...staleRows.map((m) => ({ m, stale: true }))];
    const total = freshTotal + staleTotal;
    const apps = rows.length ? await this.prisma.application.findMany({ where: { userId, jobId: { in: rows.map(({ m }) => m.jobId) } }, select: { id: true, jobId: true } }) : [];
    const applicationByJob = new Map(apps.map((a) => [a.jobId, a.id]));
    return {
      total,
      items: rows.map(({ m, stale }) => ({
        id: m.id,
        score: m.score,
        set: this.setRef(ctx.byId, m.setId),
        /** The score came from other criteria (an older version, or another set before the job moved): it is being redone. */
        stale,
        scoredBy: { ...this.setRef(ctx.byId, m.criteria.setId), version: m.criteria.version },
        status: m.status,
        statusAt: m.statusAt,
        applicationId: applicationByJob.get(m.jobId) ?? null,
        reasons: m.reasons,
        rejectedBy: m.rejectedBy,
        scoredAt: m.scoredAt,
        job: {
          id: m.job.id,
          title: m.job.title,
          company: m.job.company,
          location: m.job.location,
          employmentType: m.job.employmentType,
          workArrangement: m.job.workArrangement,
          salaryText: m.job.salaryText,
          salaryAmount: m.job.salaryAmount === null ? null : Number(m.job.salaryAmount),
          salaryCurrency: m.job.salaryCurrency,
          salaryPeriod: m.job.salaryPeriod,
          deadline: m.job.deadline ? m.job.deadline.toISOString().slice(0, 10) : null,
          deadlineText: m.job.deadlineText,
          applyUrl: m.job.applyUrl,
          description: m.job.description,
          status: m.job.status,
        },
        sightings: m.job.sightings.map((s) => ({
          channel: s.rawPost.source.handle,
          label: s.rawPost.source.label,
          postedAt: s.rawPost.postedAt,
          postUrl: postLink(s.rawPost.source, s.rawPost),
        })),
        // When there is no apply link, the posts often name an e-mail address or a Telegram contact.
        contacts: applyContacts(
          m.job.sightings.map((s) => s.rawPost.text),
          m.job.sightings.filter((s) => s.rawPost.source.type === 'telegram_channel').map((s) => s.rawPost.source.handle),
        ),
      })),
    };
  }

  /**
   * How many matches each tab holds (open, not expired; applied ones always count), in total and per
   * set. Archived sets are listed only while they still hold matches. `newBands` splits the open NEW
   * matches by score band, so the page can say why a band is empty; `rescoring` counts the ones whose
   * score came from older criteria and is being redone.
   */
  @Get('counts')
  async counts() {
    const userId = await this.user.id();
    const today = localToday();
    const ctx = await this.setContext(userId);
    const [open, applied] = await Promise.all([
      this.prisma.match.groupBy({
        by: ['setId', 'status'],
        where: { userId, status: { not: 'APPLIED' }, job: { status: 'OPEN', OR: [{ deadline: null }, { deadline: { gte: today } }] } },
        _count: { _all: true },
      }),
      this.prisma.match.groupBy({ by: ['setId'], where: { userId, status: 'APPLIED' }, _count: { _all: true } }),
    ]);
    const openNew: Prisma.MatchWhereInput = { userId, status: 'NEW', job: { status: 'OPEN', OR: [{ deadline: null }, { deadline: { gte: today } }] } };
    const [scored, stale] = await Promise.all([
      this.prisma.match.findMany({ where: openNew, select: { setId: true, score: true } }),
      this.prisma.match.groupBy({ by: ['setId'], where: { AND: [openNew, { NOT: ctx.fresh }] }, _count: { _all: true } }),
    ]);
    const bandsBySet = new Map(ctx.all.map((s) => [s.id, noBands()]));
    const newBands = noBands();
    const band = (score: number): keyof NewBands => (score >= BEST_MIN ? 'best' : score >= POSSIBLE_MIN ? 'possible' : 'low');
    for (const { setId, score } of scored) {
      newBands[band(score)]++;
      const b = bandsBySet.get(setId);
      if (b) b[band(score)]++;
    }
    for (const g of stale) {
      newBands.rescoring += g._count._all;
      const b = bandsBySet.get(g.setId);
      if (b) b.rescoring += g._count._all;
    }
    const empty = () => ({ NEW: 0, SAVED: 0, HIDDEN: 0, APPLIED: 0 });
    const bySet = new Map(ctx.all.map((s) => [s.id, empty()]));
    const totals = empty();
    const add = (setId: string, status: string, n: number) => {
      const key = status as keyof ReturnType<typeof empty>;
      if (!(key in totals)) return;
      totals[key] += n;
      const c = bySet.get(setId);
      if (c) c[key] += n;
    };
    for (const g of open) add(g.setId, g.status, g._count._all);
    for (const g of applied) add(g.setId, 'APPLIED', g._count._all);
    const sets = ctx.all
      .map((s) => ({ id: s.id, name: s.name, archived: s.archived, ...bySet.get(s.id)!, newBands: bandsBySet.get(s.id)! }))
      .filter((s) => !s.archived || s.NEW + s.SAVED + s.HIDDEN + s.APPLIED > 0);
    return { ...totals, newBands, sets };
  }

  private setRef(byId: Map<string, { id: string; name: string; archived: boolean }>, setId: string) {
    const s = byId.get(setId);
    return { id: setId, name: s?.name ?? 'Unknown', archived: s?.archived ?? false };
  }

  @Patch(':id')
  async setStatus(@Param('id') id: string, @Body() body: unknown) {
    const { status } = parseBody(z.object({ status: z.enum(STATUSES) }), body);
    const userId = await this.user.id();
    return this.applications.setMatchStatus(userId, id, status);
  }
}
