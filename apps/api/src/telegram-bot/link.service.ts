import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Links a Telegram chat to a user by the one-time code shown in the app (`/start <code>`). */
@Injectable()
export class LinkService {
  constructor(private readonly prisma: PrismaService) {}

  async link(code: string, chatId: string): Promise<boolean> {
    const clean = code.trim();
    if (!clean) return false;
    const { count } = await this.prisma.telegramLink.updateMany({ where: { linkCode: clean }, data: { chatId, linkedAt: new Date() } });
    return count > 0;
  }
}
