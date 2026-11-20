import { Injectable, Logger } from '@nestjs/common';
import { CollectorService } from '../collector/collector.service';
import { ExtractService } from '../extract/extract.service';
import type { Prisma } from '../generated/prisma/client';
import { MatcherService } from '../matching/matcher.service';
import { PrismaService } from '../prisma/prisma.service';

export type Trigger = 'schedule' | 'manual' | 'startup';

export interface RunSummary {
  trigger: Trigger;
  startedAt: Date;
  finishedAt: Date;
  ok: boolean;
  stages: { kind: string; counts: unknown; error?: string }[];
}

/** Safety stop: extraction runs in batches of 50 posts; at most this many batches per pipeline run. */
const MAX_EXTRACT_BATCHES = 20;

/** collect → extract → match, one at a time. A run requested while one is going joins it. */
@Injectable()
export class PipelineService {
  private readonly log = new Logger('pipeline');
  private current: Promise<RunSummary> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly collector: CollectorService,
    private readonly extract: ExtractService,
    private readonly matcher: MatcherService,
  ) {}

  isRunning(): boolean {
    return this.current !== null;
  }

  run(trigger: Trigger): Promise<RunSummary> {
    if (!this.current) {
      this.current = this.execute(trigger).finally(() => {
        this.current = null;
      });
    }
    return this.current;
  }

  private async execute(trigger: Trigger): Promise<RunSummary> {
    const startedAt = new Date();
    const stages: RunSummary['stages'] = [];

    await this.stage('COLLECT', trigger, stages, () => this.collector.collect());
    await this.stage('EXTRACT', trigger, stages, async () => {
      const total = { posts: 0, byPattern: 0, byAi: 0, notJobs: 0, closures: 0, pendingAi: 0, unparsed: 0 };
      for (let i = 0; i < MAX_EXTRACT_BATCHES; i++) {
        const r = await this.extract.extractPending();
        for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k];
        // Stop when nothing was read or every post left is waiting for AI.
        if (r.posts === 0 || r.posts === r.pendingAi) break;
      }
      return total;
    });
    await this.stage('MATCH', trigger, stages, async () => {
      const users = await this.prisma.user.findMany({ select: { id: true } });
      const byUser: Record<string, unknown> = {};
      for (const u of users) byUser[u.id] = await this.matcher.matchPending(u.id);
      return byUser;
    });

    const summary = { trigger, startedAt, finishedAt: new Date(), ok: stages.every((s) => !s.error), stages };
    this.log.log(`run ${trigger} finished ok=${summary.ok}`);
    return summary;
  }

  private async stage(kind: string, trigger: Trigger, stages: RunSummary['stages'], work: () => Promise<unknown>): Promise<void> {
    const run = await this.prisma.run.create({ data: { kind, trigger } });
    try {
      const counts = await work();
      await this.prisma.run.update({ where: { id: run.id }, data: { finishedAt: new Date(), counts: counts as Prisma.InputJsonValue } });
      stages.push({ kind, counts });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.log.error(`stage ${kind} failed: ${error}`);
      await this.prisma.run.update({ where: { id: run.id }, data: { finishedAt: new Date(), errors: [error] } });
      stages.push({ kind, counts: null, error });
    }
  }
}
