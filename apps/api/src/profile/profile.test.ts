import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../seed/seed-data';
import { testPrisma, wipe } from '../testing/db';
import { CvService } from './cv.service';
import { contactSchema, ProfileService } from './profile.service';

const prisma = testPrisma();
const profiles = new ProfileService(prisma);
const cvs = new CvService(prisma);
const b64 = (s: string) => Buffer.from(s).toString('base64');
/** Lets the clock move on so "newest first" is not decided by a same-millisecond tie. */
const tick = () => new Promise((r) => setTimeout(r, 5));
let userId: string;

describe('contactSchema', () => {
  it('trims, drops empty strings and keeps links', () => {
    expect(contactSchema.parse({ name: '  Ada ', email: '', links: [{ label: ' Site ', url: ' https://a.dev ' }] })).toEqual({
      name: 'Ada',
      links: [{ label: 'Site', url: 'https://a.dev' }],
    });
  });

  it('rejects non-http links, long values and too many links', () => {
    expect(contactSchema.safeParse({ links: [{ label: 'x', url: 'javascript:alert(1)' }] }).success).toBe(false);
    expect(contactSchema.safeParse({ links: [{ label: 'x', url: 'not a url' }] }).success).toBe(false);
    expect(contactSchema.safeParse({ name: 'a'.repeat(201) }).success).toBe(false);
    expect(contactSchema.safeParse({ links: Array.from({ length: 21 }, () => ({ label: 'x', url: 'https://a.dev' })) }).success).toBe(false);
  });
});

describe('ProfileService and CvService', () => {
  beforeEach(async () => {
    await wipe(prisma);
    await seed(prisma);
    userId = (await prisma.user.findFirstOrThrow()).id;
  });
  afterAll(() => prisma.$disconnect());

  it('returns an empty profile, then saves parts without losing the rest', async () => {
    expect(await profiles.get(userId)).toEqual({ knowledge: '', contact: {}, updatedAt: null });
    await profiles.update(userId, { knowledge: '# Notes' });
    const saved = await profiles.update(userId, { contact: { name: 'Ada' } });
    expect(saved).toMatchObject({ knowledge: '# Notes', contact: { name: 'Ada' } });
    expect(saved.updatedAt).toBeInstanceOf(Date);
  });

  it('makes the first CV the default and moves the default on request', async () => {
    const a = await cvs.create(userId, { label: 'A', fileName: 'a.txt', data: b64('alpha'), makeDefault: false });
    await tick();
    const b = await cvs.create(userId, { label: 'B', fileName: 'b.txt', data: b64('beta'), makeDefault: false });
    await tick();
    expect([a.isDefault, b.isDefault]).toEqual([true, false]);
    expect(await cvs.defaultCv(userId)).toEqual({ id: a.id, label: 'A', text: 'alpha' });
    const c = await cvs.create(userId, { label: 'C', fileName: 'c.md', data: b64('gamma'), makeDefault: true });
    await tick();
    expect(c.isDefault).toBe(true);
    expect((await cvs.list(userId)).map((x) => [x.label, x.isDefault])).toEqual([['C', true], ['B', false], ['A', false]]);
  });

  it('archives without deleting and promotes the newest remaining CV', async () => {
    const a = await cvs.create(userId, { label: 'A', fileName: 'a.txt', data: b64('alpha'), makeDefault: true });
    await tick();
    const b = await cvs.create(userId, { label: 'B', fileName: 'b.txt', data: b64('beta'), makeDefault: false });
    await tick();
    await cvs.archive(userId, a.id);
    expect(await prisma.cv.count()).toBe(2);
    expect((await prisma.cv.findUniqueOrThrow({ where: { id: a.id } })).archivedAt).not.toBeNull();
    expect((await cvs.defaultCv(userId))?.id).toBe(b.id);
    await expect(cvs.get(userId, a.id)).rejects.toThrow('No such CV.');
    await cvs.archive(userId, b.id);
    expect(await cvs.defaultCv(userId)).toBeNull();
  });
});
