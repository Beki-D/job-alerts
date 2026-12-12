import { PrismaService } from '../prisma/prisma.service';

export function testPrisma(): PrismaService {
  return new PrismaService();
}

/** Empties every table, children first, through the ORM (no database-specific SQL). */
export async function wipe(prisma: PrismaService): Promise<void> {
  await prisma.$transaction([
    prisma.chatProposal.deleteMany(),
    prisma.chatMessage.deleteMany(),
    prisma.chatThread.deleteMany(),
    prisma.application.deleteMany(),
    prisma.cv.deleteMany(),
    prisma.profile.deleteMany(),
    prisma.appSetting.deleteMany(),
    prisma.telegramLink.deleteMany(),
    prisma.aiUsage.deleteMany(),
    prisma.run.deleteMany(),
    prisma.discoveryRun.deleteMany(),
    prisma.match.deleteMany(),
    prisma.criteria.deleteMany(),
    prisma.source.deleteMany(),
    prisma.criteriaSet.deleteMany(),
    prisma.jobSighting.deleteMany(),
    prisma.job.deleteMany(),
    prisma.rawPost.deleteMany(),
    prisma.user.deleteMany(),
  ]);
}
