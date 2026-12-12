import type { PrismaService } from '../prisma/prisma.service';

/** The person's default CV and profile notes, condensed for scoring prompts. Empty when neither exists. */
export async function applicantSummary(prisma: PrismaService, userId: string): Promise<string> {
  const [profile, cv] = await Promise.all([
    prisma.profile.findUnique({ where: { userId }, select: { knowledge: true } }),
    prisma.cv.findFirst({ where: { userId, archivedAt: null, isDefault: true }, select: { text: true } }),
  ]);
  return [
    cv?.text.trim() ? `CV:\n${cv.text.trim().slice(0, 4000)}` : '',
    profile?.knowledge.trim() ? `Profile notes:\n${profile.knowledge.trim().slice(0, 6000)}` : '',
  ].filter(Boolean).join('\n\n');
}
