import { randomBytes } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Starting channels with how to read them. Only the first ones: users add, edit, switch off or
 * remove channels and websites under Sources in the app.
 */
export const STARTER_SOURCES = [
  { handle: 'geezjobs_ethiopia', label: 'Geez Jobs', jobHost: 'geezjobs.com', titleFirstLine: true, companyAfterDivider: false },
  { handle: 'freelance_ethio', label: 'Afriwork', jobHost: 'afriworket.com', titleFirstLine: false, companyAfterDivider: true },
  { handle: 'Maroset', label: 'Maroset', jobHost: 'maroset.com', titleFirstLine: false, companyAfterDivider: false },
  { handle: 'effoyjobs', label: 'Effoy Jobs', jobHost: 'effoysira.com', titleFirstLine: true, companyAfterDivider: false },
];

/** One local user (v1 has no sign-up), a Default criteria set with empty criteria, the starter channels in it, and a bot link code. Idempotent. */
export async function seed(prisma: PrismaService): Promise<void> {
  let user = await prisma.user.findFirst();
  if (!user) user = await prisma.user.create({ data: { name: 'Local user' } });
  let set = await prisma.criteriaSet.findFirst({ where: { userId: user.id, archivedAt: null }, orderBy: { position: 'asc' } });
  if (!set) {
    set = await prisma.criteriaSet.create({ data: { userId: user.id, name: 'Default', position: 0 } });
    await prisma.criteria.create({ data: { userId: user.id, setId: set.id, version: 1 } });
  }
  // Only on a fresh install: a channel the person removed must not come back.
  if ((await prisma.source.count()) === 0) {
    for (const s of STARTER_SOURCES) await prisma.source.create({ data: { ...s, criteriaSetId: set.id } });
  }
  if (!(await prisma.telegramLink.findUnique({ where: { userId: user.id } }))) {
    await prisma.telegramLink.create({ data: { userId: user.id, linkCode: randomBytes(4).toString('hex') } });
  }
}
