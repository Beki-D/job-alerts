import type { Prisma } from '../generated/prisma/client';

/** A Prisma client or an interactive transaction. */
export type Db = Prisma.TransactionClient;

export interface ActiveSet {
  id: string;
  name: string;
  position: number;
}

/**
 * Which set each source belongs to, and so which set owns a job.
 * - A source without a set, or pointing at a set this user does not have, belongs to the first set.
 * - A job seen in sources of several sets belongs to the set listed first.
 * - A job with no sightings (should not happen) belongs to the first set.
 */
export interface Assignment {
  sets: ActiveSet[];
  setOfSource(sourceId: string): string;
  ownerOf(sourceIds: string[]): string;
}

export const startOfDay = (now: Date) => new Date(now.toISOString().slice(0, 10));

/** Jobs that are still scored: open and not past their deadline. Closed or expired ones keep their old score. */
export const openJobWhere = (today: Date): Prisma.JobWhereInput => ({ status: 'OPEN', OR: [{ deadline: null }, { deadline: { gte: today } }] });

export async function activeSets(db: Db, userId: string): Promise<ActiveSet[]> {
  return db.criteriaSet.findMany({
    where: { userId, archivedAt: null },
    orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    select: { id: true, name: true, position: true },
  });
}

/** Needs at least one active set (CriteriaSetService.ensureDefault). */
export async function loadAssignment(db: Db, userId: string): Promise<Assignment> {
  const sets = await activeSets(db, userId);
  if (!sets.length) throw new Error(`user ${userId} has no active criteria set`);
  const rank = new Map(sets.map((s, i) => [s.id, i]));
  const sources = await db.source.findMany({ where: { criteriaSetId: { in: sets.map((s) => s.id) } }, select: { id: true, criteriaSetId: true } });
  const bySource = new Map(sources.map((s) => [s.id, s.criteriaSetId!]));
  const first = sets[0]!.id;
  const setOfSource = (sourceId: string) => bySource.get(sourceId) ?? first;
  return {
    sets,
    setOfSource,
    ownerOf(sourceIds) {
      let best = sourceIds.length ? setOfSource(sourceIds[0]!) : first;
      for (const id of sourceIds) {
        const set = setOfSource(id);
        if (rank.get(set)! < rank.get(best)!) best = set;
      }
      return best;
    },
  };
}

export interface CurrentCriteriaRow {
  id: string;
  setId: string;
  version: number;
  description: string;
  rules: Prisma.JsonValue;
}

/** The newest version of each set's criteria. */
export async function currentCriteria(db: Db, setIds: string[]): Promise<Map<string, CurrentCriteriaRow>> {
  const rows = await db.criteria.findMany({
    where: { setId: { in: setIds } },
    orderBy: [{ setId: 'asc' }, { version: 'desc' }],
    distinct: ['setId'],
    select: { id: true, setId: true, version: true, description: true, rules: true },
  });
  return new Map(rows.map((r) => [r.setId, r]));
}

/** Matches whose score came from their set's current criteria. Everything else is stale. */
export function freshMatchWhere(current: Map<string, CurrentCriteriaRow>): Prisma.MatchWhereInput {
  const pairs = [...current.values()].map((c) => ({ setId: c.setId, criteriaId: c.id }));
  return pairs.length ? { OR: pairs } : { id: { in: [] } };
}

/**
 * Points each open job's match at the set that owns the job now. No AI: a moved job shows up in its
 * new set right away, marked stale until it is scored again. Returns how many matches moved.
 */
export async function recomputeOwners(db: Db, userId: string, today: Date, jobIds?: string[]): Promise<number> {
  const assignment = await loadAssignment(db, userId);
  const matches = await db.match.findMany({
    where: { userId, job: openJobWhere(today), ...(jobIds ? { jobId: { in: jobIds } } : {}) },
    select: { id: true, setId: true, job: { select: { sightings: { select: { rawPost: { select: { sourceId: true } } } } } } },
  });
  const moves = new Map<string, string[]>();
  for (const m of matches) {
    const owner = assignment.ownerOf(m.job.sightings.map((s) => s.rawPost.sourceId));
    if (owner !== m.setId) moves.set(owner, [...(moves.get(owner) ?? []), m.id]);
  }
  for (const [setId, ids] of moves) await db.match.updateMany({ where: { id: { in: ids } }, data: { setId } });
  return [...moves.values()].reduce((n, ids) => n + ids.length, 0);
}
