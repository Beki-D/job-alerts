import { randomBytes } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service';

/** Starting channels. Users add or disable channels in the app; these are only the first ones. */
export const STARTER_SOURCES = [
  { handle: 'geezjobs_ethiopia', label: 'Geez Jobs' },
  { handle: 'freelance_ethio', label: 'Afriwork' },
  { handle: 'Maroset', label: 'Maroset' },
  { handle: 'effoyjobs', label: 'Effoy Jobs' },
];

/** One local user (v1 has no sign-up), the starter channels, empty criteria and a bot link code. Idempotent. */
export async function seed(prisma: PrismaService): Promise<void> {
  let user = await prisma.user.findFirst();
  if (!user) user = await prisma.user.create({ data: { name: 'Local user' } });
  for (const s of STARTER_SOURCES) {
    await prisma.source.upsert({ where: { handle: s.handle }, create: s, update: {} });
  }
  if (!(await prisma.criteria.findFirst({ where: { userId: user.id } }))) {
    await prisma.criteria.create({ data: { userId: user.id, version: 1 } });
  }
  if (!(await prisma.telegramLink.findUnique({ where: { userId: user.id } }))) {
    await prisma.telegramLink.create({ data: { userId: user.id, linkCode: randomBytes(4).toString('hex') } });
  }
}
