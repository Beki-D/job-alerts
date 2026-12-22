import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK } from '../collector/collector.service';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { type Rules, rulesSchema } from './hard-rules';
import { activeSets, currentCriteria, type Db, recomputeOwners, startOfDay } from './ownership';

export interface CriteriaSetView {
  id: string;
  name: string;
  position: number;
  archived: boolean;
  /** The current criteria version. */
  criteriaId: string;
  version: number;
  description: string;
  rules: Rules;
  /** How many sources use this set. */
  sources: number;
}

export interface CriteriaInput {
  description?: string;
  rules?: unknown;
}

export class CriteriaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CriteriaValidationError';
  }
}

export class CriteriaSetNotFound extends Error {
  constructor(message = 'No such criteria set.') {
    super(message);
    this.name = 'CriteriaSetNotFound';
  }
}

/** A request that conflicts with the current sets: a duplicate name, an archived set, the last set. */
export class CriteriaSetConflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CriteriaSetConflict';
  }
}

const DEFAULT_RULES: Rules = { salaryNotStated: 'keep' };

function parseRules(raw: unknown): Rules {
  const parsed = rulesSchema.safeParse(raw);
  if (!parsed.success) throw new CriteriaValidationError(parsed.error.issues.map((i) => `${i.path.join('.') || 'rules'}: ${i.message}`).join('; '));
  return parsed.data;
}

function parseName(raw: string): string {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 60) throw new CriteriaValidationError('name: 1 to 60 characters');
  return name;
}

const cleanDescription = (d: string | undefined) => (d ?? '').trim().slice(0, 4000);

/**
 * A person's criteria sets. Each set has its own versioned criteria; sources are assigned to sets;
 * each job is scored by the set that owns it (see ownership.ts). Sets are archived, never deleted.
 * Every change that can move a job to another set re-points the matches in the same transaction.
 */
@Injectable()
export class CriteriaSetService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject(CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** Active sets in order; archived ones after, newest archived first. Creates the Default set if there is none. */
  async list(userId: string, opts: { includeArchived?: boolean } = {}): Promise<CriteriaSetView[]> {
    await this.ensureDefault(userId);
    const sets = await this.prisma.criteriaSet.findMany({
      where: { userId, ...(opts.includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    const active = sets.filter((s) => !s.archivedAt);
    const archived = sets.filter((s) => s.archivedAt).sort((a, b) => b.archivedAt!.getTime() - a.archivedAt!.getTime());
    const current = await currentCriteria(this.prisma, sets.map((s) => s.id));
    const counts = await this.prisma.source.groupBy({ by: ['criteriaSetId'], _count: { _all: true } });
    const known = new Set(sets.map((s) => s.id));
    const sourceCount = new Map<string, number>();
    for (const c of counts) {
      // A source without a set (or with another user's set) belongs to the first active set.
      const setId = c.criteriaSetId && known.has(c.criteriaSetId) ? c.criteriaSetId : active[0]!.id;
      sourceCount.set(setId, (sourceCount.get(setId) ?? 0) + c._count._all);
    }
    return [...active, ...archived].map((s) => {
      const c = current.get(s.id)!;
      return {
        id: s.id,
        name: s.name,
        position: s.position,
        archived: !!s.archivedAt,
        criteriaId: c.id,
        version: c.version,
        description: c.description,
        rules: rulesSchema.parse(c.rules),
        sources: sourceCount.get(s.id) ?? 0,
      };
    });
  }

  async get(userId: string, setId: string): Promise<CriteriaSetView> {
    const set = (await this.list(userId, { includeArchived: true })).find((s) => s.id === setId);
    if (!set) throw new CriteriaSetNotFound();
    return set;
  }

  /** The first active set's id, creating the Default set when the person has none. */
  async ensureDefault(userId: string): Promise<string> {
    const first = (await activeSets(this.prisma, userId))[0];
    if (first) return first.id;
    return this.prisma.$transaction(async (tx) => {
      const again = (await activeSets(tx, userId))[0];
      if (again) return again.id;
      const position = await this.nextPosition(tx, userId);
      const set = await tx.criteriaSet.create({ data: { userId, name: 'Default', position } });
      await tx.criteria.create({ data: { userId, setId: set.id, version: 1, rules: DEFAULT_RULES as Prisma.InputJsonValue } });
      return set.id;
    });
  }

  /** The set a new source joins: the one asked for (must be active), else the first set. */
  async setForNewSource(userId: string, setId?: string | null): Promise<string> {
    const first = await this.ensureDefault(userId);
    if (!setId) return first;
    return (await this.activeSet(this.prisma, userId, setId)).id;
  }

  async create(userId: string, input: { name: string } & CriteriaInput): Promise<CriteriaSetView> {
    await this.ensureDefault(userId);
    const name = parseName(input.name);
    const rules = parseRules(input.rules ?? DEFAULT_RULES);
    const id = await this.prisma.$transaction(async (tx) => {
      await this.assertNameFree(tx, userId, name);
      const set = await tx.criteriaSet.create({ data: { userId, name, position: await this.nextPosition(tx, userId) } });
      await tx.criteria.create({ data: { userId, setId: set.id, version: 1, description: cleanDescription(input.description), rules: rules as Prisma.InputJsonValue } });
      return set.id;
    });
    return this.get(userId, id);
  }

  /**
   * Renames and/or saves new criteria. Saving description or rules creates a new version (the one
   * not given is carried over); the set's jobs then become stale and are scored again.
   */
  async update(userId: string, setId: string, input: { name?: string; expectedVersion?: number } & CriteriaInput): Promise<CriteriaSetView> {
    const name = input.name === undefined ? undefined : parseName(input.name);
    const rules = input.rules === undefined ? undefined : parseRules(input.rules);
    await this.prisma.$transaction(async (tx) => {
      const set = await this.activeSet(tx, userId, setId);
      if (name !== undefined && name !== set.name) {
        await this.assertNameFree(tx, userId, name, setId);
        await tx.criteriaSet.update({ where: { id: setId }, data: { name } });
      }
      if (input.description !== undefined || rules !== undefined) {
        const latest = await tx.criteria.findFirstOrThrow({ where: { setId }, orderBy: { version: 'desc' } });
        if (input.expectedVersion !== undefined && latest.version !== input.expectedVersion) {
          throw new CriteriaSetConflict('These criteria changed in the meantime (maybe from chat). Reload to see the latest, then try again.');
        }
        await tx.criteria.create({
          data: {
            userId,
            setId,
            version: latest.version + 1,
            description: input.description !== undefined ? cleanDescription(input.description) : latest.description,
            rules: (rules ?? latest.rules) as Prisma.InputJsonValue,
          },
        });
      }
    });
    return this.get(userId, setId);
  }

  /** New order of the active sets (every active set exactly once). May change which set owns a job seen in several. */
  async reorder(userId: string, orderedIds: string[]): Promise<CriteriaSetView[]> {
    await this.prisma.$transaction(async (tx) => {
      const active = await activeSets(tx, userId);
      const same = orderedIds.length === active.length && new Set(orderedIds).size === active.length && active.every((s) => orderedIds.includes(s.id));
      if (!same) throw new CriteriaValidationError('order: list every active set exactly once');
      // Sources without a set belong to the first set; pin them there so reordering does not move them.
      await tx.source.updateMany({ where: { criteriaSetId: null }, data: { criteriaSetId: active[0]!.id } });
      for (const [position, id] of orderedIds.entries()) await tx.criteriaSet.update({ where: { id }, data: { position } });
      await recomputeOwners(tx, userId, startOfDay(this.now()));
    });
    return this.list(userId);
  }

  /** Moves a source to another set; its open jobs move with it and are scored again by that set. */
  async assignSource(userId: string, sourceId: string, setId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.activeSet(tx, userId, setId);
      const { count } = await tx.source.updateMany({ where: { id: sourceId }, data: { criteriaSetId: setId } });
      if (!count) throw new CriteriaSetNotFound('No such source.');
      await recomputeOwners(tx, userId, startOfDay(this.now()));
    });
  }

  /**
   * "Delete" archives: the set's sources move to `moveSourcesTo`, its open jobs follow them, and
   * matches on closed or expired jobs keep pointing at the archived set and the criteria that scored them.
   */
  async archive(userId: string, setId: string, moveSourcesTo: string): Promise<CriteriaSetView[]> {
    if (setId === moveSourcesTo) throw new CriteriaValidationError('moveSourcesTo: choose another set');
    await this.prisma.$transaction(async (tx) => {
      await this.activeSet(tx, userId, setId);
      await this.activeSet(tx, userId, moveSourcesTo);
      const active = await activeSets(tx, userId);
      if (active.length < 2) throw new CriteriaSetConflict('The last set cannot be archived.');
      await tx.source.updateMany({ where: { criteriaSetId: setId }, data: { criteriaSetId: moveSourcesTo } });
      // Sources without a set belong to the first set; if that is the one going, they follow the person's pick.
      if (active[0]!.id === setId) await tx.source.updateMany({ where: { criteriaSetId: null }, data: { criteriaSetId: moveSourcesTo } });
      await tx.criteriaSet.update({ where: { id: setId }, data: { archivedAt: new Date() } });
      await recomputeOwners(tx, userId, startOfDay(this.now()));
    });
    return this.list(userId, { includeArchived: true });
  }

  private async activeSet(db: Db, userId: string, setId: string) {
    const set = await db.criteriaSet.findFirst({ where: { id: setId, userId } });
    if (!set) throw new CriteriaSetNotFound();
    if (set.archivedAt) throw new CriteriaSetConflict(`${set.name} is archived and cannot be changed.`);
    return set;
  }

  private async assertNameFree(db: Db, userId: string, name: string, exceptId?: string) {
    // Compared in code: case-insensitive equality is not portable across databases.
    const active = await db.criteriaSet.findMany({ where: { userId, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } });
    const clash = active.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (clash) throw new CriteriaSetConflict(`A set named ${clash.name} already exists.`);
  }

  private async nextPosition(db: Db, userId: string): Promise<number> {
    const last = await db.criteriaSet.findFirst({ where: { userId }, orderBy: { position: 'desc' }, select: { position: true } });
    return (last?.position ?? -1) + 1;
  }
}
