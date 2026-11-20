import '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';
import { seed } from '../src/seed/seed-data';

const prisma = new PrismaService();
seed(prisma)
  .then(() => console.log('seeded'))
  .finally(() => prisma.$disconnect());
