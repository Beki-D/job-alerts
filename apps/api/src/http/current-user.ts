import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** v1 has one local user and no login; every query still goes through a user id, ready for accounts. */
@Injectable()
export class CurrentUser {
  constructor(private readonly prisma: PrismaService) {}

  async id(): Promise<string> {
    const user = await this.prisma.user.findFirst({ orderBy: { createdAt: 'asc' } });
    if (!user) throw new NotFoundException('No user yet: run the seed (pnpm --filter api seed).');
    return user.id;
  }
}
