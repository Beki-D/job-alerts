import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { MAX_CV_TEXT } from '../profile/cv-text';
import { CvService } from '../profile/cv.service';
import { CurrentUser } from './current-user';
import { parseBody } from './validate';

const createBody = z.object({
  label: z.string().trim().min(1).max(80),
  fileName: z.string().min(1).max(255),
  data: z.string().min(1),
  makeDefault: z.boolean().default(true),
});
const updateBody = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  makeDefault: z.literal(true).optional(),
  text: z.string().max(MAX_CV_TEXT).optional(),
});

/** A header-safe file name: no quotes, slashes or control characters, plain ASCII. */
function safeFileName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f"\\/]/g, '_').replace(/[^\x20-\x7e]/g, '_');
}

/** The CV library: uploaded files and the text read from them. */
@Controller('cvs')
export class CvsController {
  constructor(
    private readonly cvs: CvService,
    private readonly user: CurrentUser,
  ) {}

  @Get()
  async list() {
    return { items: await this.cvs.list(await this.user.id()) };
  }

  @Post()
  async create(@Body() raw: unknown) {
    const input = parseBody(createBody, raw);
    return this.cvs.create(await this.user.id(), input);
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.cvs.get(await this.user.id(), id);
  }

  @Get(':id/file')
  async file(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const file = await this.cvs.file(await this.user.id(), id);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `inline; filename="${safeFileName(file.fileName)}"; filename*=UTF-8''${encodeURIComponent(file.fileName).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`,
    });
    return new StreamableFile(file.data);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() raw: unknown) {
    const input = parseBody(updateBody, raw);
    return this.cvs.update(await this.user.id(), id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.cvs.archive(await this.user.id(), id);
  }
}
