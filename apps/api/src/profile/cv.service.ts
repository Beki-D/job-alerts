import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { cleanText, extractCvText, MAX_CV_TEXT, mimeTypeFor } from './cv-text';

/** Largest CV file, in bytes after decoding. */
export const MAX_CV_BYTES = 10 * 1024 * 1024;

const uuid = z.uuid();

export interface CvItem {
  id: string;
  label: string;
  fileName: string;
  mimeType: string;
  size: number;
  textStatus: string;
  textLength: number;
  isDefault: boolean;
  createdAt: Date;
}

type CvRow = { id: string; label: string; fileName: string; mimeType: string; size: number; textStatus: string; text: string; isDefault: boolean; createdAt: Date };

const toItem = (r: CvRow): CvItem => ({
  id: r.id,
  label: r.label,
  fileName: r.fileName,
  mimeType: r.mimeType,
  size: r.size,
  textStatus: r.textStatus,
  textLength: r.text.length,
  isDefault: r.isDefault,
  createdAt: r.createdAt,
});

/** The applicant's CV library: files with the text models read. Removing a CV archives it, because applications point at it. */
@Injectable()
export class CvService {
  constructor(private readonly prisma: PrismaService) {}

  /** Live CVs: default first, then newest first. */
  async list(userId: string): Promise<CvItem[]> {
    const rows = await this.prisma.cv.findMany({
      where: { userId, archivedAt: null },
      select: { id: true, label: true, fileName: true, mimeType: true, size: true, textStatus: true, text: true, isDefault: true, createdAt: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(toItem);
  }

  async get(userId: string, id: string): Promise<CvItem & { text: string }> {
    const row = await this.live(userId, id);
    return { ...toItem(row), text: row.text };
  }

  /** The file itself, for download. */
  async file(userId: string, id: string): Promise<{ fileName: string; mimeType: string; data: Uint8Array }> {
    const row = await this.live(userId, id, true);
    return { fileName: row.fileName, mimeType: row.mimeType, data: row.data };
  }

  /** The CV used when none is chosen, with the text models read. */
  async defaultCv(userId: string): Promise<{ id: string; label: string; text: string } | null> {
    const row = await this.prisma.cv.findFirst({
      where: { userId, archivedAt: null, isDefault: true },
      select: { id: true, label: true, text: true },
    });
    return row;
  }

  /** Adds a CV from base64 content; the first one is always the default. */
  async create(userId: string, input: { label: string; fileName: string; data: string; makeDefault: boolean }): Promise<CvItem> {
    const mimeType = mimeTypeFor(input.fileName);
    if (!mimeType) throw new BadRequestException('Use a PDF, Word, ODT, RTF, text or Markdown file.');
    // Rough size check first, so an oversized upload is not decoded.
    if (Math.floor((input.data.length * 3) / 4) > MAX_CV_BYTES + 3) throw new BadRequestException('The CV is larger than 10 MB.');
    const bytes = Buffer.from(input.data, 'base64');
    if (bytes.length === 0) throw new BadRequestException('The CV file is empty.');
    if (bytes.length > MAX_CV_BYTES) throw new BadRequestException('The CV is larger than 10 MB.');
    const { text, textStatus } = await extractCvText(input.fileName, bytes);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.cv.count({ where: { userId, archivedAt: null } });
      const isDefault = existing === 0 || input.makeDefault;
      if (isDefault) await tx.cv.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      const row = await tx.cv.create({
        data: { userId, label: input.label, fileName: input.fileName, mimeType, size: bytes.length, data: bytes, text, textStatus, isDefault },
        select: { id: true, label: true, fileName: true, mimeType: true, size: true, textStatus: true, text: true, isDefault: true, createdAt: true },
      });
      return toItem(row);
    });
  }

  /** Renames, makes default and/or replaces the text (which marks it as edited). */
  async update(userId: string, id: string, input: { label?: string; makeDefault?: true; text?: string }): Promise<CvItem> {
    await this.live(userId, id);
    return this.prisma.$transaction(async (tx) => {
      if (input.makeDefault) await tx.cv.updateMany({ where: { userId, isDefault: true }, data: { isDefault: false } });
      const row = await tx.cv.update({
        where: { id },
        data: {
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.makeDefault ? { isDefault: true } : {}),
          ...(input.text !== undefined ? { text: cleanText(input.text).slice(0, MAX_CV_TEXT), textStatus: 'edited' } : {}),
        },
        select: { id: true, label: true, fileName: true, mimeType: true, size: true, textStatus: true, text: true, isDefault: true, createdAt: true },
      });
      return toItem(row);
    });
  }

  /** Archives a CV; when it was the default, the newest remaining one takes over. */
  async archive(userId: string, id: string): Promise<void> {
    const row = await this.live(userId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.cv.update({ where: { id }, data: { archivedAt: new Date(), isDefault: false } });
      if (!row.isDefault) return;
      const next = await tx.cv.findFirst({ where: { userId, archivedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (next) await tx.cv.update({ where: { id: next.id }, data: { isDefault: true } });
    });
  }

  private async live(userId: string, id: string, withData?: false): Promise<CvRow>;
  private async live(userId: string, id: string, withData: true): Promise<CvRow & { data: Uint8Array }>;
  private async live(userId: string, id: string, withData = false): Promise<CvRow & { data?: Uint8Array }> {
    const row = uuid.safeParse(id).success
      ? await this.prisma.cv.findFirst({ where: { id, userId, archivedAt: null }, ...(withData ? {} : { omit: { data: true } }) })
      : null;
    if (!row) throw new NotFoundException('No such CV.');
    return row;
  }
}
