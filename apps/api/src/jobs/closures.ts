import type { PrismaService } from '../prisma/prisma.service';
import { normalise } from './normalise';

/**
 * A channel says a job is closed ("Closed/Hired"). Close OPEN jobs seen in that same channel whose
 * title (and company, when given) match after normalising. Other channels' jobs are left alone.
 */
export async function applyClosure(prisma: PrismaService, sourceId: string, closure: { title: string; company?: string }): Promise<number> {
  const candidates = await prisma.job.findMany({
    where: { status: 'OPEN', sightings: { some: { rawPost: { sourceId } } } },
    select: { id: true, title: true, company: true },
  });
  const ids = candidates
    .filter((j) => normalise(j.title) === normalise(closure.title))
    .filter((j) => !closure.company || normalise(j.company) === normalise(closure.company))
    .map((j) => j.id);
  if (!ids.length) return 0;
  const { count } = await prisma.job.updateMany({ where: { id: { in: ids } }, data: { status: 'CLOSED' } });
  return count;
}
