import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seed } from '../seed/seed-data';
import { createTestApp } from '../testing/app';
import { testPrisma, wipe } from '../testing/db';

const prisma = testPrisma();
let app: INestApplication;
const http = () => request(app.getHttpServer());
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
const upload = (body: Record<string, unknown>) => http().post('/api/cvs').send(body);
const tick = () => new Promise((r) => setTimeout(r, 5));
const txt = async (label: string, content: string, extra: Record<string, unknown> = {}) => {
  const res = await upload({ label, fileName: `${label}.txt`, data: b64(content), ...extra });
  await tick();
  return res;
};

describe('profile and CV API', () => {
  beforeAll(async () => {
    app = await createTestApp();
  });
  beforeEach(async () => {
    await wipe(prisma);
    await seed(prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('returns an empty profile, saves it and reads it back', async () => {
    expect((await http().get('/api/profile')).body).toEqual({ knowledge: '', contact: {}, updatedAt: null });
    const put = await http()
      .put('/api/profile')
      .send({ knowledge: '# About me', contact: { name: ' Ada ', email: '', links: [{ label: 'Site', url: 'https://ada.dev' }] } });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ knowledge: '# About me', contact: { name: 'Ada', links: [{ label: 'Site', url: 'https://ada.dev' }] } });
    const got = (await http().get('/api/profile')).body;
    expect(got.contact).toEqual({ name: 'Ada', links: [{ label: 'Site', url: 'https://ada.dev' }] });
    expect(typeof got.updatedAt).toBe('string');
    const knowledgeOnly = await http().put('/api/profile').send({ knowledge: 'new' });
    expect(knowledgeOnly.body).toMatchObject({ knowledge: 'new', contact: { name: 'Ada' } });
  });

  it('refuses a save based on an older profile instead of overwriting it', async () => {
    const first = (await http().put('/api/profile').send({ knowledge: 'a', expectedUpdatedAt: null })).body;
    expect((await http().put('/api/profile').send({ knowledge: 'stale', expectedUpdatedAt: null })).status).toBe(409);
    await new Promise((r) => setTimeout(r, 5)); // distinct updatedAt
    const second = await http().put('/api/profile').send({ knowledge: 'a\n- fact from chat', expectedUpdatedAt: first.updatedAt });
    expect(second.status).toBe(200);
    expect((await http().put('/api/profile').send({ knowledge: 'stale', expectedUpdatedAt: first.updatedAt })).status).toBe(409);
    expect((await http().get('/api/profile')).body.knowledge).toBe('a\n- fact from chat');
  });

  it('rejects an invalid contact or oversized knowledge', async () => {
    expect((await http().put('/api/profile').send({ contact: { links: [{ label: 'x', url: 'ftp://a.dev' }] } })).status).toBe(400);
    expect((await http().put('/api/profile').send({ contact: { name: 'a'.repeat(201) } })).status).toBe(400);
    expect((await http().put('/api/profile').send({ knowledge: 'a'.repeat(100_001) })).status).toBe(400);
  });

  it('uploads a text CV, reads it, and makes the first one default', async () => {
    const res = await txt('first', 'Hello from a text CV');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ label: 'first', fileName: 'first.txt', mimeType: 'text/plain', textStatus: 'read', textLength: 20, isDefault: true });
    const detail = await http().get(`/api/cvs/${res.body.id}`);
    expect(detail.body).toMatchObject({ id: res.body.id, text: 'Hello from a text CV' });
  });

  it('handles defaults across uploads, makeDefault switches and ordering', async () => {
    const a = (await txt('a', 'aaa', { makeDefault: false })).body;
    const b = (await txt('b', 'bbb', { makeDefault: false })).body;
    expect([a.isDefault, b.isDefault]).toEqual([true, false]);
    const c = (await txt('c', 'ccc')).body;
    expect(c.isDefault).toBe(true);
    expect((await http().get('/api/cvs')).body.items.map((x: { label: string; isDefault: boolean }) => [x.label, x.isDefault])).toEqual([['c', true], ['b', false], ['a', false]]);
    const patched = await http().patch(`/api/cvs/${a.id}`).send({ makeDefault: true });
    expect(patched.body.isDefault).toBe(true);
    const items = (await http().get('/api/cvs')).body.items;
    expect(items.filter((x: { isDefault: boolean }) => x.isDefault).map((x: { label: string }) => x.label)).toEqual(['a']);
    expect(items[0].label).toBe('a');
  });

  it('accepts a PDF upload (extension in any case) and flags one with no readable text', async () => {
    const res = await upload({ label: 'pdf', fileName: 'My CV.PDF', data: b64('not really a pdf') });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ mimeType: 'application/pdf', textStatus: 'no_text', textLength: 0 });
  });

  it('keeps formats it cannot read as unsupported', async () => {
    const res = await upload({ label: 'w', fileName: 'w.docx', data: b64('PK fake') });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ textStatus: 'unsupported', textLength: 0, mimeType: expect.stringContaining('wordprocessingml') });
  });

  it('edits the label and the text, marking the text as edited', async () => {
    const id = (await txt('a', 'old')).body.id;
    const res = await http().patch(`/api/cvs/${id}`).send({ label: 'Renamed', text: 'new text' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ label: 'Renamed', textStatus: 'edited', textLength: 8 });
    expect((await http().get(`/api/cvs/${id}`)).body.text).toBe('new text');
    expect((await http().patch(`/api/cvs/${id}`).send({ text: 'a'.repeat(60_001) })).status).toBe(400);
    expect((await http().patch(`/api/cvs/${id}`).send({ makeDefault: false })).status).toBe(400);
  });

  it('serves the stored bytes with type and file name', async () => {
    const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x10]);
    const id = (await upload({ label: 'f', fileName: 'my "cv".pdf', data: b64(bytes) })).body.id;
    const res = await http().get(`/api/cvs/${id}/file`).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('inline; filename="my _cv_.pdf"');
    expect(Buffer.compare(res.body as Buffer, bytes)).toBe(0);
  });

  it('archives on delete, moves the default and keeps the row', async () => {
    const a = (await txt('a', 'aaa')).body;
    const b = (await txt('b', 'bbb', { makeDefault: false })).body;
    const del = await http().delete(`/api/cvs/${a.id}`);
    expect(del.status).toBe(204);
    expect(await prisma.cv.count()).toBe(2);
    const items = (await http().get('/api/cvs')).body.items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: b.id, isDefault: true });
    expect((await http().get(`/api/cvs/${a.id}`)).status).toBe(404);
    expect((await http().get(`/api/cvs/${a.id}/file`)).status).toBe(404);
    expect((await http().delete(`/api/cvs/${a.id}`)).status).toBe(404);
  });

  it('rejects oversized, empty and wrongly named uploads', async () => {
    const big = await upload({ label: 'big', fileName: 'big.txt', data: b64(Buffer.alloc(10 * 1024 * 1024 + 1, 97)) });
    expect(big.status).toBe(400);
    expect(big.body.message).toBe('The CV is larger than 10 MB.');
    expect((await upload({ label: 'e', fileName: 'e.txt', data: '' })).status).toBe(400);
    expect((await upload({ label: 'e', fileName: 'e.txt', data: '!!!!' })).status).toBe(400);
    expect((await upload({ label: 'x', fileName: 'x.exe', data: b64('MZ') })).status).toBe(400);
    expect((await upload({ label: 'x', fileName: 'noext', data: b64('hi') })).status).toBe(400);
    expect((await upload({ label: '  ', fileName: 'x.txt', data: b64('hi') })).status).toBe(400);
    expect((await upload({ label: 'x'.repeat(81), fileName: 'x.txt', data: b64('hi') })).status).toBe(400);
    expect((await http().get('/api/cvs')).body.items).toEqual([]);
  });

  it('answers 404 for unknown or malformed ids', async () => {
    expect((await http().get('/api/cvs/not-a-uuid')).status).toBe(404);
    expect((await http().get('/api/cvs/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await http().patch('/api/cvs/not-a-uuid').send({ label: 'x' })).status).toBe(404);
    expect((await http().delete('/api/cvs/not-a-uuid')).status).toBe(404);
  });
});
