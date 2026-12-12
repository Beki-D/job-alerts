import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiUnavailable } from '../ai/ai.port';
import { AiService } from '../ai/ai.service';
import type { DraftInput } from '../applications/draft.task';
import { loadSettings } from '../config/settings';
import { createTestApp } from '../testing/app';
import { testPrisma, wipe } from '../testing/db';
import { freshMatch, rawPost, websitePage } from '../testing/factories';

const prisma = testPrisma();
let app: INestApplication;
const http = () => request(app.getHttpServer());
const reply = { coverLetter: 'Dear team, I build APIs.', keyPoints: [{ point: 'APIs', source: 'knowledge' as const }], questions: ['Salary expectation?'] };
const missing = '00000000-0000-4000-8000-000000000000';
let run: ReturnType<typeof vi.spyOn>;

async function seed() {
  const user = await prisma.user.create({ data: { name: 'Test' } });
  const job = await prisma.job.create({ data: { title: 'Backend Developer', company: 'Sample Software', deadline: new Date('2026-12-30T00:00:00Z'), description: 'Build APIs.', language: 'en', mergeKey: `k${Math.random()}` } });
  return { user, job };
}
const withProfile = (userId: string) => prisma.profile.create({ data: { userId, knowledge: 'I build APIs with Nest.js.' } });

describe('applications API', () => {
  beforeAll(async () => {
    app = await createTestApp();
  });
  beforeEach(async () => {
    await wipe(prisma);
    run = vi.spyOn(app.get(AiService), 'runWithMeta').mockResolvedValue({ result: reply, provider: 'gemini', model: 'm', by: 'gemini:m' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await app.close();
    await prisma.$disconnect();
  });

  it('shares Jobs status, records writing, and keeps drafts and history on undo', async () => {
    const { user, job } = await seed();
    await withProfile(user.id);
    const match = await prisma.match.create({ data: { ...(await freshMatch(prisma, user.id)), jobId: job.id, score: 80, reasons: {} } });
    await http().patch(`/api/matches/${match.id}`).send({ status: 'SAVED' }).expect(200);
    const saved = await http().get('/api/applications?view=saved');
    const id = saved.body.items[0].id;
    await http().post(`/api/jobs/${job.id}/application`).send({}).expect(200);
    const answers = [{ question: 'Salary expectation?', answer: 'Open to discussion.' }];
    const recorded = await http().patch(`/api/applications/${id}`).send({ answers, notes: 'Recruiter call', followUp: '2020-01-15' });
    expect(recorded.status).toBe(200);
    await http().post(`/api/jobs/${job.id}/application`).send({ instruction: 'Shorter' }).expect(200);
    expect(run.mock.calls.at(-1)?.[1]).toMatchObject({ answers });
    await http().patch(`/api/matches/${match.id}`).send({ status: 'APPLIED' }).expect(200);
    const due = await http().get('/api/applications?view=due');
    expect(due.body.items[0]).toMatchObject({ id, status: 'APPLIED', notes: 'Recruiter call', submission: { coverLetter: reply.coverLetter, answers } });
    const undone = await http().patch(`/api/applications/${id}`).send({ status: 'DRAFT' });
    expect(undone.body).toMatchObject({ status: 'DRAFT', appliedAt: null, bookmarked: true });
    expect(undone.body.revisions).not.toHaveLength(0);
    expect(await prisma.match.findUnique({ where: { id: match.id } })).toMatchObject({ status: 'SAVED' });
  });

  it('issues an origin-checked, exact-address Quick Apply code usable once', async () => {
    const { user, job } = await seed();
    const cv = await prisma.cv.create({ data: { userId: user.id, label: 'Test CV', fileName: 'cv.txt', mimeType: 'text/plain', size: 3, data: Buffer.from('ABC') } });
    await prisma.profile.create({ data: { userId: user.id, contact: { name: 'Fixture Person', email: 'fixture@example.test' } } });
    const record = await prisma.application.create({ data: { userId: user.id, jobId: job.id, cvId: cv.id, coverLetter: 'Fixture letter.' } });
    const create = `/api/applications/${record.id}/quick-apply`;
    const destination = 'https://jobs.example.test/form?id=123';
    await http().post(create).send({ destination }).expect(403);
    const ticket = await http().post(create).set('Origin', new URL(loadSettings().webOrigin).origin).send({ destination, attachCv: true }).expect(200);
    const redeem = (url: string) => http().post('/api/quick-apply/redeem').set('Authorization', `Bearer ${ticket.body.code}`).send({ destination: url });
    await redeem('https://jobs.example.test/form?id=124').expect(409);
    const payload = await redeem(destination).expect(200);
    expect(payload.body).toMatchObject({ destination, fields: { name: 'Fixture Person', email: 'fixture@example.test', coverLetter: 'Fixture letter.' },
      cv: { fileName: 'cv.txt', data: 'QUJD' } });
    expect(payload.headers['cache-control']).toBe('no-store');
    await redeem(destination).expect(404);
  });

  it('keeps a guided preparation journal, reuses saved answers and blocks replaying Next', async () => {
    const { user, job } = await seed();
    await withProfile(user.id);
    const { id } = (await http().post(`/api/jobs/${job.id}/application`).send({}).expect(200)).body;
    const dashboard = `/api/applications/${id}`;
    const origin = new URL(loadSettings().webOrigin).origin;
    const url = 'https://jobs.example.test/form?private=private-session-marker';
    const question = 'What is your start date?';
    const answer = 'After my notice period';
    const prep = () => http().get(`${dashboard}/preparation`).expect(200);
    const { body: { code } } = await http().post(`${dashboard}/quick-apply`).set('Origin', origin).send({ destination: url, guided: true }).expect(200);
    const { body: { token } } = await http().post('/api/quick-apply/redeem').set('Authorization', `Bearer ${code}`).send({ destination: url }).expect(200);
    const rpc = (endpoint: string, body: object) => http().post(`/api/quick-apply/session/${endpoint}`).set('Authorization', `Bearer ${token}`).send(body);
    const begin = (destination = url) => rpc('begin', { destination });
    await begin('https://other.example.test/form').expect(409);
    const first = (await begin().expect(200)).body.lease;
    await begin().expect(409);
    const report = (lease: string, details: object) => rpc('event', { lease, ...details });
    const key = 'a'.repeat(64);
    const filled = (result: string, reason: string, missingFields: string[] = []) => ({ kind: 'filled', result, reason, missing: missingFields, filled: ['Email address'], cvAttached: false });
    await report(first, { kind: 'advance', stepKey: key }).expect(409);
    await report(first, filled('next', 'safe_next', [question])).expect(409);
    await report(first, filled('next', 'safe_next')).expect(200);
    await report(first, { kind: 'advance', stepKey: key }).expect(200);
    await report(first, { kind: 'arrived', destination: 'https://jobs.example.test/experience' }).expect(200);
    const next = (await begin().expect(200)).body.lease;
    await report(next, filled('blocked', 'required_fields', [question])).expect(200);
    const { body: needs } = await prep();
    expect(needs.preparation).toMatchObject({ status: 'needs_you', origin: 'https://jobs.example.test' });
    expect((await http().get('/api/applications/review-queue').expect(200)).body.items[0]).toMatchObject({ id, action: 'questions', unanswered: 1 });
    expect(needs.preparation.events.map((entry: { action: string }) => entry.action)).toEqual(['filled', 'fill_started', 'arrived', 'advance_requested', 'filled', 'fill_started', 'paired']);
    expect(JSON.stringify(needs)).not.toMatch(/private-session-marker|fixture@example\.test|stepKey|tokenHash/);
    await http().patch(dashboard).send({ answers: [{ question, answer }] }).expect(200);
    const resumed = (await begin().expect(200)).body;
    expect(resumed.answers).toContainEqual({ question, answer });
    await report(resumed.lease, filled('next', 'safe_next')).expect(200);
    await report(resumed.lease, { kind: 'advance', stepKey: key }).expect(409);
    await rpc('pause', { destination: 'https://other.example.test/form' }).expect(409);
    await rpc('pause', { destination: url }).expect(200);
    await report(resumed.lease, { kind: 'advance', stepKey: 'b'.repeat(64) }).expect(409);
    const review = (await begin().expect(200)).body.lease;
    await report(review, filled('review', 'final_review')).expect(200);
    expect((await prep()).body.preparation.status).toBe('review');
    expect((await http().get('/api/applications/review-queue').expect(200)).body.items[0]).toMatchObject({ id, action: 'review' });
    await http().patch(dashboard).send({ status: 'APPLIED' }).expect(200);
    await begin().expect(404);
    const { body: applied } = await prep();
    expect(applied.preparation.status).toBe('reported_applied');
    expect(applied.preparation.events[0].action).toBe('reported_applied');
  });

  it('searches answers from applied snapshots and excludes sensitive fields and in-progress edits', async () => {
    const { user, job } = await seed();
    const saved = await prisma.application.create({ data: { userId: user.id, jobId: job.id, coverLetter: 'Fixture letter' } });
    const answers = [
      { question: 'Notice period', answer: 'Two weeks' },
      { question: 'Passport number', answer: 'fictional identity' },
    ];
    await http().patch(`/api/applications/${saved.id}`).send({ answers, status: 'APPLIED' }).expect(200);
    await http().patch(`/api/applications/${saved.id}`).send({ answers: [{ question: 'Notice period', answer: 'Current edit' }] }).expect(200);
    const search = await http().get('/api/applications/submitted-answers?q=notice').expect(200);
    expect(search.headers['cache-control']).toBe('no-store');
    expect(search.body).toMatchObject({ items: [{ question: 'Notice period', answer: 'Two weeks', applicationId: saved.id }], nextPage: null });
    expect((await http().get('/api/applications/submitted-answers?q=passport').expect(200)).body.items).toEqual([]);
    await http().patch(`/api/applications/${saved.id}`).send({ status: 'DRAFT' }).expect(200);
    expect((await http().get('/api/applications/submitted-answers').expect(200)).body.items).toEqual([]);
  });

  it('launches from a sourced route, connects the employer form and records user-observed confirmation', async () => {
    const { user, job } = await seed();
    await prisma.profile.create({ data: { userId: user.id, contact: { firstName: 'Given', lastName: 'Family', email: 'fixture@example.com' } } });
    const startPage = 'https://careers.example.com/jobs/backend';
    const source = await websitePage(prisma, startPage, { text: 'Send applications to hiring@example.com', html: '<a href="https://careers.example.com/jobs/backend">Apply now</a>' });
    await prisma.jobSighting.create({ data: { jobId: job.id, rawPostId: source.id } });
    const origin = new URL(loadSettings().webOrigin).origin;
    const start = () => http().post(`/api/jobs/${job.id}/application/start`).set('Origin', origin).expect(200);
    const { id } = (await start()).body;
    expect((await start()).body.id).toBe(id);
    expect(run).not.toHaveBeenCalled();
    const url = `/api/applications/${id}`;
    const listed = (await http().get(`${url}/routes`).expect(200)).body.items;
    expect(listed).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'website', url: startPage }), expect.objectContaining({ kind: 'email', url: 'mailto:hiring@example.com' })]));
    const launch = (destination: string) => http().post(`${url}/launch`).set('Origin', origin).send({ destination });
    await launch('https://unlisted.example.com/form').expect(409);
    const { code } = (await launch(startPage).expect(200)).body;
    await http().post('/api/quick-apply/redeem').set('Authorization', `Bearer ${code}`).send({ destination: startPage }).expect(409);
    const connect = () => http().post('/api/quick-apply/connect').set('Authorization', `Bearer ${code}`);
    const session = (await connect().expect(200)).body;
    expect(session).toMatchObject({ applicationId: id, destination: startPage, jobTitle: job.title });
    expect(session.fields).toBeUndefined();
    await connect().expect(404);
    const rpc = (part: string, data: object) => http().post(`/api/quick-apply/session/${part}`).set('Authorization', `Bearer ${session.token}`).send(data);
    const form = 'https://ats.example.com/apply/backend?session=hidden-query';
    await http().post(`${url}/preparation/pause`).set('Origin', origin).expect(200);
    await rpc('begin', { destination: startPage, automatic: true }).expect(409);
    await rpc('route', { kind: 'link', from: startPage, destination: form, automatic: true }).expect(409);
    await rpc('route', { kind: 'link', from: startPage, destination: 'https://127.0.0.1/private' }).expect(400);
    const link = (await rpc('route', { kind: 'link', from: startPage, destination: form }).expect(200)).body;
    expect(link.crossSite).toBe(true);
    await rpc('route', { kind: 'link', from: startPage, destination: form }).expect(409);
    await rpc('begin', { destination: form }).expect(409);
    await rpc('route', { kind: 'connect', from: startPage, destination: form }).expect(200);
    const filled = (await rpc('begin', { destination: form }).expect(200)).body;
    expect(filled.fields).toMatchObject({ firstName: 'Given', lastName: 'Family', email: 'fixture@example.com' });
    await rpc('event', { lease: filled.lease, kind: 'filled', result: 'review', reason: 'final_review', filled: ['Given name'], missing: [], cvAttached: false }).expect(200);
    await rpc('route', { kind: 'checkpoint', from: form, reason: 'submission_confirmation' }).expect(200);
    const activity = (await http().get(`${url}/preparation`).expect(200)).body.preparation;
    expect(activity.events[0]).toMatchObject({ action: 'needs_you', detail: { reason: 'submission_confirmation' } });
    expect(JSON.stringify(activity)).not.toContain('hidden-query');
    expect((await http().get(url).expect(200)).body.status).toBe('DRAFT');
  });

  it('launches the exact Afriwork job through Telegram Web and binds the supported rendered Mini App', async () => {
    const { user, job } = await seed();
    const record = await prisma.application.create({ data: { userId: user.id, jobId: job.id } });
    await prisma.profile.create({ data: { userId: user.id, contact: { name: 'Fixture Person' } } });
    const post = await rawPost(prisma, 'freelance_ethio', { text: 'See the Afriwork job details' });
    await prisma.jobSighting.create({ data: { jobId: job.id, rawPostId: post.id } });
    const appPath = `/api/applications/${record.id}`;
    const withoutDeepLink = (await http().get(`${appPath}/routes`).expect(200)).body.items;
    expect(withoutDeepLink).toContainEqual(expect.objectContaining({ kind: 'telegram-mini-app', url: `https://t.me/freelance_ethio/${post.postId}` }));
    const target = 'https://t.me/afriworkapplicantbot/applicantapp?mode=compact&startapp=job_42';
    await prisma.rawPost.update({ where: { id: post.id }, data: { links: ['https://t.me/otherbot/app?startapp=unrelated'],
      html: `<a class="tgme_widget_message_inline_button" href="${target.replace('&', '&amp;')}">View Details/ዝርዝሩን ይመልከቱ</a>` } });
    const routes = (await http().get(`${appPath}/routes`).expect(200)).body.items;
    expect(routes).toContainEqual(expect.objectContaining({ kind: 'telegram-mini-app', url: target }));
    const dashboard = new URL(loadSettings().webOrigin).origin;
    await http().post(`${appPath}/launch`).set('Origin', dashboard).send({ destination: 'https://t.me/otherbot/app?startapp=unrelated' }).expect(409);
    const { code } = (await http().post(`${appPath}/launch`).set('Origin', dashboard).send({ destination: target }).expect(200)).body;
    const { body: handoff } = await http().post('/api/quick-apply/connect').set('Authorization', `Bearer ${code}`).expect(200);
    expect(handoff).toMatchObject({ origin: 'https://web.telegram.org', miniApp: { origin: 'https://miniapp.afriworket.com' } });
    const web = new URL(handoff.destination);
    const link = new URL(new URLSearchParams(web.hash.slice(2)).get('tgaddr')!);
    expect(Object.fromEntries(link.searchParams)).toEqual({ domain: 'afriworkapplicantbot', appname: 'applicantapp', startapp: 'job_42' });
    expect(handoff.fields).toBeUndefined();
    const rpc = (endpoint: string, data: object) => http().post(`/api/quick-apply/session/${endpoint}`).set('Authorization', `Bearer ${handoff.token}`).send(data);
    const frame = 'https://miniapp.afriworket.com/';
    await rpc('route', { kind: 'connect', from: web.origin, destination: 'https://unrelated.example.org/' }).expect(409);
    await rpc('begin', { destination: `${web.origin}/` }).expect(409);
    await rpc('begin', { destination: frame }).expect(409);
    await rpc('route', { kind: 'connect', from: web.origin, destination: frame }).expect(200);
    const { body: prepared } = await rpc('begin', { destination: frame, automatic: true }).expect(200);
    expect(prepared.fields.name).toBe('Fixture Person');
    const log = (await http().get(`${appPath}/preparation`).expect(200)).body.preparation.events;
    expect(log).toContainEqual(expect.objectContaining({ action: 'mini_app_connected', detail: { origin: 'https://miniapp.afriworket.com' } }));
    expect(JSON.stringify(log)).not.toMatch(/job_42|tgaddr/);
  });

  it('drafts for a job, then reads it back', async () => {
    const { user, job } = await seed();
    await withProfile(user.id);
    const res = await http().post(`/api/jobs/${job.id}/application`).send({});
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'DRAFT', coverLetter: reply.coverLetter, keyPoints: reply.keyPoints, questions: reply.questions, instruction: null, draftedBy: 'gemini:m',
      editedAt: null, cv: null, job: { id: job.id, title: 'Backend Developer', company: 'Sample Software', deadline: '2026-12-30', status: 'OPEN' }, matchId: null, score: null,
    });
    const got = await http().get(`/api/applications/${res.body.id}`);
    expect(got.status).toBe(200);
    expect(got.body.id).toBe(res.body.id);
    expect((run.mock.calls[0]![1] as DraftInput).applicant.knowledge).toBe('I build APIs with Nest.js.');
  });

  it('redrafts with an instruction, passing the current letter', async () => {
    const { user, job } = await seed();
    await withProfile(user.id);
    const first = await http().post(`/api/jobs/${job.id}/application`).send({});
    run.mockResolvedValue({ result: { ...reply, coverLetter: 'Short.' }, provider: 'gemini', model: 'm', by: 'gemini:m' });
    const second = await http().post(`/api/jobs/${job.id}/application`).send({ instruction: 'shorter' });
    expect(second.body).toMatchObject({ id: first.body.id, coverLetter: 'Short.', instruction: 'shorter' });
    expect(run.mock.calls[1]![1]).toMatchObject({ instruction: 'shorter', previousLetter: reply.coverLetter });
    expect(await prisma.application.count()).toBe(1);
  });

  it('refuses without facts, with a bad CV, a missing job or a bad body', async () => {
    const { user, job } = await seed();
    const none = await http().post(`/api/jobs/${job.id}/application`).send({});
    expect(none.status).toBe(400);
    expect(none.body.message).toBe('Add your profile or a CV first, so the draft has facts to use.');
    await withProfile(user.id);
    const cv = await http().post(`/api/jobs/${job.id}/application`).send({ cvId: missing });
    expect(cv.status).toBe(400);
    expect(cv.body.message).toBe('No such CV.');
    expect((await http().post(`/api/jobs/${missing}/application`).send({})).status).toBe(404);
    expect((await http().post('/api/jobs/not-a-uuid/application').send({})).status).toBe(404);
    expect((await http().post(`/api/jobs/${job.id}/application`).send({ instruction: 'x'.repeat(1001) })).status).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });

  it('uses a CV the person picks', async () => {
    const { user, job } = await seed();
    const cv = await prisma.cv.create({ data: { userId: user.id, label: 'Backend CV', fileName: 'cv.txt', mimeType: 'text/plain', size: 1, data: Buffer.from('x'), text: 'Acme 2020-2024' } });
    const res = await http().post(`/api/jobs/${job.id}/application`).send({ cvId: cv.id });
    expect(res.status).toBe(200);
    expect(res.body.cv).toEqual({ id: cv.id, label: 'Backend CV' });
    expect((run.mock.calls[0]![1] as DraftInput).applicant.cvText).toBe('Acme 2020-2024');
  });

  it('cvId null drafts without the default CV', async () => {
    const { user, job } = await seed();
    await withProfile(user.id);
    await prisma.cv.create({ data: { userId: user.id, label: 'Default CV', fileName: 'cv.txt', mimeType: 'text/plain', size: 1, data: Buffer.from('x'), text: 'Default text', isDefault: true } });
    const res = await http().post(`/api/jobs/${job.id}/application`).send({ cvId: null });
    expect(res.status).toBe(200);
    expect(res.body.cv).toBeNull();
    expect((run.mock.calls[0]![1] as DraftInput).applicant.cvText).toBe('');
  });

  it('answers 503 when no AI model answers', async () => {
    const { user, job } = await seed();
    await withProfile(user.id);
    run.mockRejectedValue(new AiUnavailable(['gemini: not configured']));
    const res = await http().post(`/api/jobs/${job.id}/application`).send({});
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/No AI provider could answer/);
  });

  it('edits the letter, marks applied (updating the match) and can switch the CV off', async () => {
    const { user, job } = await seed();
    await withProfile(user.id);
    const match = await prisma.match.create({ data: { ...(await freshMatch(prisma, user.id)), jobId: job.id, score: 88, reasons: {} } });
    const draft = (await http().post(`/api/jobs/${job.id}/application`).send({})).body;
    expect(draft).toMatchObject({ matchId: match.id, score: 88 });

    const edited = await http().patch(`/api/applications/${draft.id}`).send({ coverLetter: 'Mine.' });
    expect(edited.status).toBe(200);
    expect(edited.body.coverLetter).toBe('Mine.');
    expect(edited.body.editedAt).not.toBeNull();

    const applied = await http().patch(`/api/applications/${draft.id}`).send({ status: 'APPLIED', cvId: null });
    expect(applied.body).toMatchObject({ status: 'APPLIED', cv: null });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: match.id } })).status).toBe('APPLIED');

    expect((await http().patch(`/api/applications/${draft.id}`).send({ status: 'DONE' })).status).toBe(400);
    expect((await http().patch(`/api/applications/${missing}`).send({ status: 'DRAFT' })).status).toBe(404);
    expect((await http().patch('/api/applications/nope').send({ status: 'DRAFT' })).status).toBe(404);
  });

  it('lists newest updated first, filters by status and deletes', async () => {
    const { user, job } = await seed();
    const other = await prisma.job.create({ data: { title: 'Data Analyst', description: 'd', language: 'en', mergeKey: 'other' } });
    await withProfile(user.id);
    const a = (await http().post(`/api/jobs/${job.id}/application`).send({})).body;
    const b = (await http().post(`/api/jobs/${other.id}/application`).send({})).body;
    await http().patch(`/api/applications/${a.id}`).send({ status: 'APPLIED' });
    expect((await http().get('/api/applications')).body.items.map((i: { id: string }) => i.id)).toEqual([a.id, b.id]);
    expect((await http().get('/api/applications?status=DRAFT')).body.items.map((i: { id: string }) => i.id)).toEqual([b.id]);
    expect((await http().get('/api/applications?status=APPLIED')).body.items.map((i: { id: string }) => i.id)).toEqual([a.id]);
    expect((await http().get('/api/applications?status=NOPE')).status).toBe(400);

    expect((await http().delete(`/api/applications/${a.id}`)).status).toBe(204);
    expect((await http().get(`/api/applications/${a.id}`)).status).toBe(404);
    expect((await http().delete(`/api/applications/${a.id}`)).status).toBe(404);
    expect((await http().get('/api/applications/not-a-uuid')).status).toBe(404);
  });

  it('adds applicationId to the matches list', async () => {
    const { user, job } = await seed();
    const plain = await prisma.job.create({ data: { title: 'Data Analyst', description: 'd', language: 'en', mergeKey: 'plain' } });
    await withProfile(user.id);
    const base = await freshMatch(prisma, user.id);
    await prisma.match.create({ data: { ...base, jobId: job.id, score: 90, reasons: {} } });
    await prisma.match.create({ data: { ...base, jobId: plain.id, score: 80, reasons: {} } });
    const draft = (await http().post(`/api/jobs/${job.id}/application`).send({})).body;
    const items = (await http().get('/api/matches?includeExpired=true')).body.items as { applicationId: string | null; job: { id: string } }[];
    expect(items.map((i) => [i.job.id, i.applicationId])).toEqual([[job.id, draft.id], [plain.id, null]]);
  });
});
