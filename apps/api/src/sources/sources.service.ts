import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CriteriaSetConflict, CriteriaSetNotFound, CriteriaSetService } from '../criteria/criteria-sets.service';
import { bareHost } from '../extract/patterns';
import type { Source } from '../generated/prisma/client';
import { CurrentUser } from '../http/current-user';
import { parseBody } from '../http/validate';
import { PrismaService } from '../prisma/prisma.service';
import { SourceCheckService } from './source-check.service';

/** Accepts "sample_jobs", "@sample_jobs" or a t.me link. Telegram usernames: 5–32 letters, digits, underscores. */
export const handle = z
  .string()
  .trim()
  .transform((h) => h.replace(/^https?:\/\/(www\.)?t(elegram)?\.me\/(s\/)?/i, '').replace(/^@/, '').replace(/[/?#].*$/, ''))
  .pipe(z.string().regex(/^[A-Za-z0-9_]{5,32}$/, 'not a Telegram channel username or t.me link'));

/** A web page address; "example.com/jobs" gets https:// added. The #fragment is dropped. */
export const pageUrl = z
  .string()
  .trim()
  .transform((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`))
  .pipe(z.url({ protocol: /^https?$/, message: 'not a web address' }))
  .transform((u) => {
    const url = new URL(u);
    url.hash = '';
    return url.toString();
  });

export const label = z.string().trim().min(1).max(80);
export const jobHost = z.string().trim().max(120).transform((h) => (h ? bareHost(h) : null)).nullable();
export const linkPattern = z.string().trim().max(200).transform((p) => p || null).nullable();
/** The criteria set the source's jobs are scored by; the first set when not given. */
export const criteriaSetId = z.uuid().nullable();

export const addChannel = z.object({ type: z.literal('telegram_channel').default('telegram_channel'), handle, label: label.optional(), jobHost: jobHost.optional(), titleFirstLine: z.boolean().optional(), companyAfterDivider: z.boolean().optional(), criteriaSetId: criteriaSetId.optional() });
export const addWebsite = z.object({ type: z.literal('website'), url: pageUrl, label: label.optional(), linkPattern: linkPattern.optional(), criteriaSetId: criteriaSetId.optional() });

/** Maps criteria-set errors to HTTP statuses. */
export async function setErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof CriteriaSetNotFound) throw new BadRequestException(err.message);
    if (err instanceof CriteriaSetConflict) throw new ConflictException(err.message);
    throw err;
  }
}

/** Adding sources, shared by the Sources page and changes applied from chat. */
@Injectable()
export class SourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly check: SourceCheckService,
    private readonly user: CurrentUser,
    private readonly sets: CriteriaSetService,
  ) {}

  /**
   * Validates, checks that the channel or page can be read, and saves a new source.
   * Body: { type: 'telegram_channel', handle, ... } or { type: 'website', url, ... }.
   * Throws BadRequestException (invalid or unreadable) or ConflictException (already a source).
   */
  async add(raw: unknown): Promise<Source> {
    const kind = (raw as { type?: string } | null)?.type;
    if (kind === 'website') {
      const input = parseBody(addWebsite, raw);
      await this.assertNew(input.url, input.url);
      const setId = await this.setFor(input.criteriaSetId);
      const check = await this.check.website(input.url, input.linkPattern ?? null);
      if (!check.ok) throw new BadRequestException(check.message ?? 'The page could not be read.');
      return this.prisma.source.create({
        data: { type: 'website', handle: input.url, label: input.label ?? check.title, linkPattern: input.linkPattern ?? null, criteriaSetId: setId },
      });
    }
    const input = parseBody(addChannel, raw);
    await this.assertNew(input.handle, `@${input.handle}`);
    const setId = await this.setFor(input.criteriaSetId);
    const check = await this.check.channel(input.handle);
    if (!check.ok) throw new BadRequestException(check.message);
    return this.prisma.source.create({
      data: {
        handle: input.handle,
        label: input.label ?? check.title ?? input.handle,
        jobHost: input.jobHost !== undefined ? input.jobHost : check.jobHost,
        titleFirstLine: input.titleFirstLine ?? false,
        companyAfterDivider: input.companyAfterDivider ?? false,
        criteriaSetId: setId,
      },
    });
  }

  private async setFor(requested: string | null | undefined): Promise<string> {
    const userId = await this.user.id();
    return setErrors(() => this.sets.setForNewSource(userId, requested));
  }

  private async assertNew(handleValue: string, shown: string) {
    // Compared in code: case-insensitive equality is not portable across databases.
    const handles = await this.prisma.source.findMany({ select: { handle: true } });
    if (handles.some((s) => s.handle.toLowerCase() === handleValue.toLowerCase())) {
      throw new ConflictException(`${shown} is already a source.`);
    }
  }
}
