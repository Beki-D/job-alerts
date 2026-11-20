import { Module } from '@nestjs/common';
import { loadSettings } from '../config/settings';
import { BOT_SETTINGS, BotService } from './bot.service';
import { DIGEST_SENDER, DIGEST_SETTINGS, DigestService } from './digest';
import { DigestScheduler } from './digest.scheduler';
import { LinkService } from './link.service';

@Module({
  providers: [
    LinkService,
    BotService,
    DigestService,
    DigestScheduler,
    { provide: DIGEST_SENDER, useExisting: BotService },
    { provide: BOT_SETTINGS, useFactory: () => loadSettings() },
    { provide: DIGEST_SETTINGS, useFactory: () => loadSettings() },
  ],
  exports: [BotService],
})
export class TelegramModule {}
