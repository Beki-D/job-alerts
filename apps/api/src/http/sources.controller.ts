import { Body, ConflictException, Controller, Get, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { parseBody } from './validate';

/** Accepts "sample_jobs", "@sample_jobs" or a t.me link. Telegram usernames: 5–32 letters, digits, underscores. */
const handle = z
  .string()
  .trim()
  .transform((h) => h.replace(/^https?:\/\/t\.me\/(s\/)?/i, '').replace(/^@/, '').replace(/\/.*$/, ''))
  .pipe(z.string().regex(/^[A-Za-z0-9_]{5,32}$/, 'not a Telegram channel username'));

@Controller('sources')
export class SourcesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list() {
    const sources = await this.prisma.source.findMany({ orderBy: { label: 'asc' }, include: { _count: { select: { posts: true } } } });
    return { items: sources.map(({ _count, ...s }) => ({ ...s, posts: _count.posts })) };
  }

  @Post()
  async create(@Body() raw: unknown) {
    const input = parseBody(z.object({ handle, label: z.string().trim().min(1).max(80).optional() }), raw);
    if (await this.prisma.source.findFirst({ where: { handle: { equals: input.handle, mode: 'insensitive' } } })) {
      throw new ConflictException(`@${input.handle} is already a source.`);
    }
    return this.prisma.source.create({ data: { handle: input.handle, label: input.label ?? input.handle } });
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() raw: unknown) {
    const input = parseBody(z.object({ enabled: z.boolean().optional(), label: z.string().trim().min(1).max(80).optional() }), raw);
    const { count } = await this.prisma.source.updateMany({ where: { id }, data: input });
    if (!count) throw new NotFoundException('No such source.');
    return this.prisma.source.findUniqueOrThrow({ where: { id } });
  }
}
