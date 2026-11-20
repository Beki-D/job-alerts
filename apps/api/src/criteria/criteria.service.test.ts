import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { testPrisma, wipe } from '../testing/db';
import { CriteriaService, CriteriaValidationError } from './criteria.service';

const prisma = testPrisma();
const service = new CriteriaService(prisma);

describe('CriteriaService', () => {
  beforeEach(() => wipe(prisma));
  afterAll(() => prisma.$disconnect());

  it('saves a new version each time and returns the latest as current', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    await service.save(user.id, { description: 'Backend roles', rules: { salaryNotStated: 'keep' } });
    const second = await service.save(user.id, { description: 'Backend or data roles', rules: { salaryNotStated: 'hide' } });
    expect(second.version).toBe(2);
    expect((await service.current(user.id))).toMatchObject({ version: 2, description: 'Backend or data roles', rules: { salaryNotStated: 'hide' } });
  });

  it('gives empty criteria at version 0 when none were saved', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    expect(await service.current(user.id)).toMatchObject({ version: 0, description: '', rules: { salaryNotStated: 'keep' } });
  });

  it('refuses invalid rules', async () => {
    const user = await prisma.user.create({ data: { name: 'U' } });
    await expect(service.save(user.id, { description: '', rules: { salaryNotStated: 'maybe' } as never })).rejects.toBeInstanceOf(CriteriaValidationError);
    await expect(service.save(user.id, { description: '', rules: { salaryNotStated: 'keep', salaryFloor: { amount: -5, currency: 'ETB', period: 'month' } } })).rejects.toBeInstanceOf(CriteriaValidationError);
  });
});
