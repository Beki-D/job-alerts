import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

export const postUrl = (handle: string, postId: number) => `https://t.me/${handle}/${postId}`;

/** Where a collected post can be read: a website page's own address, or the channel post on t.me. */
export const postLink = (source: { handle: string }, post: { postId: number; url: string | null }) => post.url ?? postUrl(source.handle, post.postId);
