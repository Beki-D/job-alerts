import { ConflictException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';

const short = z.string().trim().max(200);
const url = z
  .string()
  .trim()
  .max(200)
  .refine((v) => {
    try {
      const p = new URL(v).protocol;
      return p === 'http:' || p === 'https:';
    } catch {
      return false;
    }
  }, 'must be an http(s) link');

/** Contact details printed on applications; empty strings are dropped. */
export const contactSchema = z
  .object({
    name: short.optional(),
    firstName: short.optional(),
    lastName: short.optional(),
    email: short.optional(),
    phone: short.optional(),
    location: short.optional(),
    links: z.array(z.object({ label: short, url })).max(20).optional(),
  })
  .transform((c) => {
    const out: Contact = {};
    for (const key of ['name', 'firstName', 'lastName', 'email', 'phone', 'location'] as const) if (c[key]) out[key] = c[key];
    const links = (c.links ?? []).filter((l) => l.url);
    if (links.length) out.links = links;
    return out;
  });

export type Contact = { name?: string; firstName?: string; lastName?: string; email?: string; phone?: string; location?: string; links?: { label: string; url: string }[] };

export interface ProfileData {
  knowledge: string;
  contact: Contact;
  updatedAt: Date | null;
}

/** The applicant's profile: free-form knowledge (markdown) and contact details. */
@Injectable()
export class ProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async get(userId: string): Promise<ProfileData> {
    const row = await this.prisma.profile.findUnique({ where: { userId } });
    if (!row) return { knowledge: '', contact: {}, updatedAt: null };
    return { knowledge: row.knowledge, contact: readContact(row.contact), updatedAt: row.updatedAt };
  }

  /** Saves what is given and keeps the rest; the contact is replaced as a whole. */
  async update(userId: string, input: { knowledge?: string; contact?: Contact; expectedUpdatedAt?: string | null }): Promise<ProfileData> {
    const data: { knowledge?: string; contact?: Contact } = {};
    if (input.knowledge !== undefined) data.knowledge = input.knowledge;
    if (input.contact !== undefined) data.contact = input.contact;
    const row = await this.prisma.$transaction(async (tx) => {
      if (input.expectedUpdatedAt !== undefined) {
        const current = await tx.profile.findUnique({ where: { userId }, select: { updatedAt: true } });
        if ((current?.updatedAt.toISOString() ?? null) !== input.expectedUpdatedAt) {
          throw new ConflictException('Your profile changed since you opened it (maybe from chat). Reload to see the latest, then save again.');
        }
      }
      return tx.profile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    });
    return { knowledge: row.knowledge, contact: readContact(row.contact), updatedAt: row.updatedAt };
  }
}

/** Stored contact JSON, read defensively. */
function readContact(raw: unknown): Contact {
  const r = contactSchema.safeParse(raw);
  return r.success ? r.data : {};
}
