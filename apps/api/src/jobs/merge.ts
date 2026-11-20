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

/**
 * Record what one post says: its previous sightings are replaced, each job is merged into an existing
 * one with the same key or created, and jobs no post sights any more are removed.
 */
export async function recordPostJobs(prisma: PrismaService, rawPostId: string, jobs: ExtractedJob[]): Promise<string[]> {
  return prisma.$transaction(async (tx) => {
    const previous = await tx.jobSighting.findMany({ where: { rawPostId }, select: { jobId: true } });
    await tx.jobSighting.deleteMany({ where: { rawPostId } });

    const ids: string[] = [];
    for (const [index, job] of jobs.entries()) {
      const key = mergeKey(job);
      const existing = await tx.job.findFirst({ where: { mergeKey: key }, orderBy: { createdAt: 'asc' } });
      let jobId: string;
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
      } else {
        jobId = (await tx.job.create({ data: { ...fields(job), mergeKey: key } })).id;
      }
      // The post's own order, not the caller's numbers: duplicates there must not collide.
      await tx.jobSighting.create({ data: { jobId, rawPostId, positionIndex: index } });
      ids.push(jobId);
    }

    const orphans = previous.map((p) => p.jobId).filter((id) => !ids.includes(id));
    for (const id of orphans) {
      if ((await tx.jobSighting.count({ where: { jobId: id } })) === 0) await tx.job.delete({ where: { id } });
    }
    return ids;
  });
}
