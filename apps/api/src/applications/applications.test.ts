import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiUnavailable } from '../ai/ai.port';
import type { AiService } from '../ai/ai.service';
import { testPrisma, wipe } from '../testing/db';
import { freshMatch } from '../testing/factories';
import { ApplicationsService } from './applications.service';
import type { DraftInput, DraftOutput } from './draft.task';

const prisma = testPrisma();
const reply: DraftOutput = { coverLetter: 'Dear Sample Software, I built APIs at Acme.', keyPoints: [{ point: 'Built APIs at Acme', source: 'cv' }], questions: ['Do you have Go experience?'] };
const runWithMeta = vi.fn();
const service = new ApplicationsService(prisma, { runWithMeta } as unknown as AiService);

async function setup() {
  const user = await prisma.user.create({ data: { name: 'Test' } });
  const job = await prisma.job.create({ data: { title: 'Backend Developer', company: 'Sample Software', description: 'Build APIs.', language: 'en', mergeKey: `k${Math.random()}` } });
  return { user, job };
}
const inputOf = (call = 0) => runWithMeta.mock.calls[call]![1] as DraftInput;

describe('ApplicationsService', () => {
  beforeEach(async () => {
    await wipe(prisma);
    runWithMeta.mockReset();
    runWithMeta.mockResolvedValue({ result: reply, provider: 'gemini', model: 'm', by: 'gemini:m' });
  });
  afterAll(() => prisma.$disconnect());

  it('drafts from profile knowledge and the default CV', async () => {
    const { user, job } = await setup();
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'I know Nest.js.', contact: { name: 'Sample Person' } } });
    const cv = await prisma.cv.create({ data: { userId: user.id, label: 'Main', fileName: 'cv.txt', mimeType: 'text/plain', size: 1, data: Buffer.from('x'), text: 'Acme 2020-2024', isDefault: true } });
    const item = await service.draft(user.id, job.id, {});
    expect(item).toMatchObject({
      status: 'DRAFT', coverLetter: reply.coverLetter, keyPoints: reply.keyPoints, questions: reply.questions, instruction: null,
      draftedBy: 'gemini:m', editedAt: null, cv: { id: cv.id, label: 'Main' }, job: { id: job.id, title: 'Backend Developer' }, matchId: null, score: null,
    });
    expect(inputOf().applicant).toEqual({ name: 'Sample Person', knowledge: 'I know Nest.js.', cvText: 'Acme 2020-2024' });
    expect(inputOf().previousLetter).toBeNull();
    expect(runWithMeta.mock.calls[0]![0].name).toBe('draft');
  });

  it('refuses when there are no facts, or the CV is not the person\'s', async () => {
    const { user, job } = await setup();
    await expect(service.draft(user.id, job.id, {})).rejects.toThrow('Add your profile or a CV first, so the draft has facts to use.');
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'Facts.' } });
    await expect(service.draft(user.id, job.id, { cvId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(new BadRequestException('No such CV.'));
    await expect(service.draft(user.id, '00000000-0000-4000-8000-000000000000', {})).rejects.toBeInstanceOf(NotFoundException);
    expect(runWithMeta).not.toHaveBeenCalled();
  });

  it('redrafts the same application; the old letter is passed only with an instruction', async () => {
    const { user, job } = await setup();
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'Facts.' } });
    const first = await service.draft(user.id, job.id, {});
    await prisma.application.update({ where: { id: first.id }, data: { status: 'APPLIED', editedAt: new Date() } });
    runWithMeta.mockResolvedValue({ result: { ...reply, coverLetter: 'Shorter.' }, provider: 'ollama', model: 'q', by: 'ollama:q' });

    const plain = await service.draft(user.id, job.id, {});
    expect(plain.id).toBe(first.id);
    expect(inputOf(1).previousLetter).toBeNull();

    const second = await service.draft(user.id, job.id, { instruction: ' make it shorter ' });
    expect(second).toMatchObject({ id: first.id, status: 'APPLIED', coverLetter: 'Shorter.', instruction: 'make it shorter', draftedBy: 'ollama:q', editedAt: null });
    expect(inputOf(2)).toMatchObject({ instruction: 'make it shorter', previousLetter: 'Shorter.' });
    expect(await prisma.application.count()).toBe(1);
  });

  it('maps AiUnavailable to 503 and saves nothing', async () => {
    const { user, job } = await setup();
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'Facts.' } });
    runWithMeta.mockRejectedValue(new AiUnavailable(['gemini: not configured']));
    await expect(service.draft(user.id, job.id, {})).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(await prisma.application.count()).toBe(0);
  });

  it('sets editedAt when the letter is edited, and marks the match applied', async () => {
    const { user, job } = await setup();
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'Facts.' } });
    const match = await prisma.match.create({ data: { ...(await freshMatch(prisma, user.id)), jobId: job.id, score: 77, reasons: {} } });
    const draft = await service.draft(user.id, job.id, {});
    expect(draft).toMatchObject({ matchId: match.id, score: 77 });

    const edited = await service.update(user.id, draft.id, { coverLetter: 'My own words.' });
    expect(edited.coverLetter).toBe('My own words.');
    expect(edited.editedAt).not.toBeNull();
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).status).toBe('NEW');

    const applied = await service.update(user.id, draft.id, { status: 'APPLIED' });
    expect(applied.status).toBe('APPLIED');
    const after = await prisma.match.findUniqueOrThrow({ where: { id: match.id } });
    expect(after.status).toBe('APPLIED');
    expect(after.statusAt).not.toBeNull();

    await prisma.match.update({ where: { id: match.id }, data: { status: 'SAVED' } });
    await service.update(user.id, draft.id, { status: 'DRAFT' });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).status).toBe('SAVED');
  });

  it('lists newest updated first, filters by status, and deletes', async () => {
    const { user, job } = await setup();
    const other = await prisma.job.create({ data: { title: 'Data Analyst', description: 'd', language: 'en', mergeKey: 'other' } });
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'Facts.' } });
    const a = await service.draft(user.id, job.id, {});
    const b = await service.draft(user.id, other.id, {});
    await service.update(user.id, a.id, { status: 'APPLIED' });
    expect((await service.list(user.id)).map((i) => i.id)).toEqual([a.id, b.id]);
    expect((await service.list(user.id, 'DRAFT')).map((i) => i.id)).toEqual([b.id]);
    expect((await service.list(user.id, 'APPLIED')).map((i) => i.id)).toEqual([a.id]);

    await service.remove(user.id, a.id);
    await expect(service.get(user.id, a.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(user.id, a.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('never shows or changes another person\'s application', async () => {
    const { user, job } = await setup();
    const stranger = await prisma.user.create({ data: { name: 'Test' } });
    await prisma.profile.create({ data: { userId: user.id, knowledge: 'Facts.' } });
    const draft = await service.draft(user.id, job.id, {});
    await expect(service.get(stranger.id, draft.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.update(stranger.id, draft.id, { status: 'APPLIED' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(stranger.id, draft.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(await service.list(stranger.id)).toEqual([]);
  });
});
