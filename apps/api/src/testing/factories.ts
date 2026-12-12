import type { ExtractedJob } from '../extract/types';
import type { PrismaService } from '../prisma/prisma.service';
import { STARTER_SOURCES } from '../seed/seed-data';

export function extractedJob(over: Partial<ExtractedJob> = {}): ExtractedJob {
  return {
    positionIndex: 0, title: 'Backend Developer', company: 'Sample Software', location: 'Addis Ababa',
    employmentType: 'Full-time', workArrangement: null, salaryAmount: null, salaryCurrency: null, salaryPeriod: null,
    salaryText: null, deadline: new Date('2026-11-30T00:00:00Z'), deadlineText: 'November 30, 2026', applyUrl: null,
    description: 'Build APIs.', language: 'en', truncated: false, ...over,
  };
}

/** The user's first active criteria set and its current criteria, created ("Default", version 1) when missing. */
export async function defaultSet(prisma: PrismaService, userId: string) {
  let set = await prisma.criteriaSet.findFirst({ where: { userId, archivedAt: null }, orderBy: { position: 'asc' } });
  if (!set) {
    set = await prisma.criteriaSet.create({ data: { userId, name: 'Default', position: 0 } });
    await prisma.criteria.create({ data: { userId, setId: set.id, version: 1 } });
  }
  const criteria = await prisma.criteria.findFirstOrThrow({ where: { setId: set.id }, orderBy: { version: 'desc' } });
  return { set, criteria };
}

/** Fields a match row needs to be fresh in the user's first set (spread into prisma.match.create data). */
export async function freshMatch(prisma: PrismaService, userId: string) {
  const { set, criteria } = await defaultSet(prisma, userId);
  return { userId, setId: set.id, criteriaId: criteria.id };
}

let seq = 0;
/** A collected post; a starter channel's handle gets that channel's seeded reading settings. */
export async function rawPost(prisma: PrismaService, handle = 'demo_jobs', over: { text?: string; postedAt?: Date } = {}) {
  const starter = STARTER_SOURCES.find((s) => s.handle === handle);
  const source = await prisma.source.upsert({ where: { handle }, create: starter ?? { handle, label: handle }, update: {} });
  seq++;
  return prisma.rawPost.create({
    data: { sourceId: source.id, postId: seq, postedAt: over.postedAt ?? new Date('2026-11-20T08:00:00Z'), text: over.text ?? `post ${seq}`, contentHash: `h${seq}` },
  });
}

/** One collected page of a website source. */
export async function websitePage(prisma: PrismaService, url: string, page: { text: string; html?: string; postedAt?: Date }) {
  const handle = 'https://jobs.example/openings';
  const source = await prisma.source.upsert({ where: { handle }, create: { handle, label: 'Example Jobs', type: 'website' }, update: {} });
  seq++;
  return prisma.rawPost.create({
    data: {
      sourceId: source.id, postId: seq, url, links: [url], postedAt: page.postedAt ?? new Date('2026-11-20T08:00:00Z'),
      text: page.text, html: page.html ?? '', contentHash: `h${seq}`,
    },
  });
}
