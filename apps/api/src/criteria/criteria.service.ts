import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { type Rules, rulesSchema } from './hard-rules';

export interface CurrentCriteria {
  version: number;
  description: string;
  rules: Rules;
}

export class CriteriaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CriteriaValidationError';
  }
}

/** A person's criteria, versioned: every save is a new version, so each score names what it was scored against. */
@Injectable()
export class CriteriaService {
  constructor(private readonly prisma: PrismaService) {}

  async current(userId: string): Promise<CurrentCriteria> {
    const row = await this.prisma.criteria.findFirst({ where: { userId }, orderBy: { version: 'desc' } });
    if (!row) return { version: 0, description: '', rules: { salaryNotStated: 'keep' } };
    return { version: row.version, description: row.description, rules: rulesSchema.parse(row.rules) };
  }

  async save(userId: string, input: { description: string; rules: unknown }): Promise<CurrentCriteria> {
    const parsed = rulesSchema.safeParse(input.rules);
    if (!parsed.success) throw new CriteriaValidationError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const description = (input.description ?? '').trim().slice(0, 4000);
    const latest = await this.prisma.criteria.findFirst({ where: { userId }, orderBy: { version: 'desc' } });
    const row = await this.prisma.criteria.create({
      data: { userId, version: (latest?.version ?? 0) + 1, description, rules: parsed.data as Prisma.InputJsonValue },
    });
    return { version: row.version, description: row.description, rules: parsed.data };
  }
}
