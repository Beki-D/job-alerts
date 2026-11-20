import type { ExtractedJob } from '../extract/types';
import type { PrismaService } from '../prisma/prisma.service';

export function extractedJob(over: Partial<ExtractedJob> = {}): ExtractedJob {
  return {
    positionIndex: 0, title: 'Backend Developer', company: 'Sample Software', location: 'Addis Ababa',
    employmentType: 'Full-time', workArrangement: null, salaryAmount: null, salaryCurrency: null, salaryPeriod: null,
    salaryText: null, deadline: new Date('2026-11-30T00:00:00Z'), deadlineText: 'November 30, 2026', applyUrl: null,
    description: 'Build APIs.', language: 'en', truncated: false, ...over,
  };
}

let seq = 0;
export async function rawPost(prisma: PrismaService, handle = 'demo_jobs', over: { text?: string; postedAt?: Date } = {}) {
  const source = await prisma.source.upsert({ where: { handle }, create: { handle, label: handle }, update: {} });
  seq++;
  return prisma.rawPost.create({
    data: { sourceId: source.id, postId: seq, postedAt: over.postedAt ?? new Date('2026-11-20T08:00:00Z'), text: over.text ?? `post ${seq}`, contentHash: `h${seq}` },
  });
}
