import type { ExtractedJob } from '../extract/types';
import type { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { normalise } from './normalise';

/**
 * Two sightings are one job only when title, company and deadline agree after normalising.
 * Deliberately strict: a duplicate row is a nuisance, a wrong merge hides a job.
 */
export function mergeKey(job: Pick<ExtractedJob, 'title' | 'company' | 'deadline'>): string {
  return [normalise(job.title), normalise(job.company), job.deadline ? job.deadline.toISOString().slice(0, 10) : ''].join('|');
}

const FILLABLE = [
  'company', 'location', 'employmentType', 'workArrangement', 'salaryAmount', 'salaryCurrency', 'salaryPeriod',
  'salaryText', 'deadlineText', 'applyUrl',
] as const;

function fields(job: ExtractedJob) {
  return {
    title: job.title,
    company: job.company,
    location: job.location,
    employmentType: job.employmentType,
    workArrangement: job.workArrangement,
    salaryAmount: job.salaryAmount,
    salaryCurrency: job.salaryCurrency,
    salaryPeriod: job.salaryPeriod,
    salaryText: job.salaryText,
    deadline: job.deadline,
    deadlineText: job.deadlineText,
    applyUrl: job.applyUrl,
    description: job.description,
    language: job.language,
  };
}

/** Only recent open jobs can absorb a new sighting; older or closed ones are history. */
const MERGE_WINDOW_DAYS = 60;

/**
 * Record what one post says. A job only this post sights is updated in place (an edit keeps the job,
 * its matches and the person's status). Otherwise a job merges into a recent open job with the same
 * key, but only when company or deadline makes the key specific; a bare title never merges.
 * Jobs no post sights any more are removed.
 */
export async function recordPostJobs(prisma: PrismaService, rawPostId: string, jobs: ExtractedJob[]): Promise<string[]> {
  return prisma.$transaction(async (tx) => {
    const previous = await tx.jobSighting.findMany({ where: { rawPostId }, orderBy: { positionIndex: 'asc' } });
    await tx.jobSighting.deleteMany({ where: { rawPostId } });
    const since = new Date(Date.now() - MERGE_WINDOW_DAYS * 86_400_000);

    const ids: string[] = [];
    for (const [index, job] of jobs.entries()) {
      const key = mergeKey(job);
      let jobId: string | null = null;

      // 1. This post's own job at the same position, seen nowhere else: an edit, update in place.
      const own = previous.find((p) => p.positionIndex === index);
      if (own && !ids.includes(own.jobId) && (await tx.jobSighting.count({ where: { jobId: own.jobId } })) === 0) {
        await tx.job.update({ where: { id: own.jobId }, data: { ...fields(job), mergeKey: key } });
        jobId = own.jobId;
      }

      // 2. The same job posted elsewhere: only with a specific key, only into recent open jobs.
      if (!jobId && (job.company || job.deadline)) {
        const existing = await tx.job.findFirst({
          where: { mergeKey: key, status: 'OPEN', createdAt: { gte: since }, id: { notIn: ids } },
          orderBy: { createdAt: 'asc' },
        });
        if (existing) {
          const fill: Prisma.JobUpdateInput = {};
          for (const f of FILLABLE) {
            if ((existing[f] === null || existing[f] === undefined) && job[f] !== null && job[f] !== undefined) {
              (fill as Record<string, unknown>)[f] = job[f];
            }
          }
          if (job.description.length > existing.description.length) fill.description = job.description;
          if (Object.keys(fill).length) await tx.job.update({ where: { id: existing.id }, data: fill });
          jobId = existing.id;
        }
      }

      if (!jobId) jobId = (await tx.job.create({ data: { ...fields(job), mergeKey: key } })).id;
      // The post's own order, not the caller's numbers: duplicates there must not collide.
      await tx.jobSighting.create({ data: { jobId, rawPostId, positionIndex: index } });
      ids.push(jobId);
    }

    const orphans = [...new Set(previous.map((p) => p.jobId))].filter((id) => !ids.includes(id));
    for (const id of orphans) {
      if ((await tx.jobSighting.count({ where: { jobId: id } })) === 0) await tx.job.delete({ where: { id } });
    }
    return ids;
  });
}
