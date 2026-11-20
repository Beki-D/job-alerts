import { PrismaService } from '../prisma/prisma.service';

export function testPrisma(): PrismaService {
  return new PrismaService();
}

/** Every table, children first. */
const TABLES = [
  'telegram_links', 'ai_usage', 'runs', 'matches', 'criteria', 'job_sightings', 'jobs', 'raw_posts', 'sources', 'users',
];

export async function wipe(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(', ')} CASCADE`);
}
