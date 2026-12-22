import { Injectable, Logger } from '@nestjs/common';
import { CollectorService, type SourceReport } from '../collector/collector.service';
import { ExtractService } from '../extract/extract.service';
import type { DiscoveryRun, Prisma } from '../generated/prisma/client';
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

const STAGES = ['COLLECT', 'EXTRACT', 'MATCH'] as const;
type Stage = typeof STAGES[number];
type CompletedSource = SourceReport & { id: string; label: string };
type Progress = { source?: { id: string; label: string }; totalSources?: number; batches?: number; posts?: number; scoredUsers?: number; totalUsers?: number };
type ActiveRun = { id?: string; stop: boolean; promise: Promise<RunSummary> };

/** Safety stop: extraction runs in batches of 50 posts; at most this many batches per pipeline run. */
const MAX_EXTRACT_BATCHES = 20;

/** collect → extract → match, one at a time. A run requested while one is going joins it. */
@Injectable()
export class PipelineService {
  private readonly log = new Logger('pipeline');
  private current: ActiveRun | null = null;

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
    return this.current?.promise ?? this.start(trigger);
  }

  runSource(sourceId: string): boolean {
    if (this.current) return false;
    void this.start('manual', sourceId).catch(error => this.log.error('Source check failed', error));
    return true;
  }

  private latest() {
    return this.prisma.discoveryRun.findFirst({ orderBy: [{ startedAt: 'desc' }, { id: 'desc' }] });
  }

  async status() {
    const current = this.current;
    const row = current?.id ? await this.prisma.discoveryRun.findUnique({ where: { id: current.id } }) : await this.latest();
    if (!row) return null;
    const status = row.status === 'running'
      ? current?.id === row.id ? current.stop ? 'stopping' : 'running' : 'interrupted'
      : row.status;
    return { ...row, status };
  }

  /**
   * Scheduled and startup runs. A run left 'running' by a crash or restart (no in-process run) is resumed from its
   * checkpoint, so collection never stalls waiting for someone to press Resume. A run the user cancelled is left alone.
   */
  async runAutomatic(trigger: 'startup' | 'schedule') {
    if (this.current) {
      await this.current.promise;
      return;
    }
    const latest = await this.latest();
    if (latest?.status === 'cancelled') return;
    if (latest?.status === 'running') {
      await this.start(this.resumeTrigger(latest), latest.sourceId ?? undefined, latest);
      return;
    }
    await this.run(trigger);
  }

  private resumeTrigger(run: DiscoveryRun): Trigger {
    return run.trigger === 'startup' || run.trigger === 'schedule' ? run.trigger : 'manual';
  }

  cancel(id: string) {
    if (this.current?.id !== id) return false;
    this.current.stop = true;
    return true;
  }

  async resume(id: string) {
    if (this.current) return false;
    const latest = await this.latest();
    if (this.current || latest?.id !== id || !['running', 'cancelled'].includes(latest.status)) return false;
    void this.start(this.resumeTrigger(latest), latest.sourceId ?? undefined, latest).catch(error => this.log.error('Resumed check failed', error));
    return true;
  }

  private start(trigger: Trigger, sourceId?: string, checkpoint?: DiscoveryRun) {
    // Defer execution until the in-process slot is reserved, including while Prisma opens the row.
    const active: ActiveRun = { id: checkpoint?.id, stop: false, promise: Promise.resolve().then(() => this.execute(active, trigger, sourceId, checkpoint)).finally(() => {
      if (this.current === active) this.current = null;
    }) };
    this.current = active;
    return active.promise;
  }

  private async execute(active: ActiveRun, trigger: Trigger, sourceId?: string, checkpoint?: DiscoveryRun): Promise<RunSummary> {
    const run = checkpoint
      ? await this.prisma.discoveryRun.update({ where: { id: checkpoint.id }, data: { status: 'running', progress: {} } })
      : await this.prisma.discoveryRun.create({ data: { trigger, sourceId } });
    active.id = run.id;
    const where = { id: run.id };
    const stages: RunSummary['stages'] = [];
    const saved = Array.isArray(run.sources) ? run.sources as unknown as CompletedSource[] : [];
    const startedAt = run.startedAt;
    const updateProgress = (progress: Progress) => this.prisma.discoveryRun.update({ where, data: { progress } });
    const work: Record<Stage, () => Promise<unknown>> = {
      COLLECT: async () => {
        let totalSources = saved.length;
        const report = await this.collector.collect(sourceId, Boolean(sourceId), {
          completed: new Set(saved.map(source => source.id)), stopped: () => active.stop,
          onStart: async (source, total) => {
            totalSources = total;
            await updateProgress({ source: { id: source.id, label: source.label }, totalSources });
          },
          onResult: async (source, result) => {
            saved.push({ ...result, id: source.id, label: source.label });
            await this.prisma.discoveryRun.update({ where, data: { sources: saved.map(item => ({ ...item })), progress: { totalSources } } });
          },
        });
        return { sources: saved.length ? saved : report.sources };
      },
      EXTRACT: async () => {
        const total = { posts: 0, byPattern: 0, byAi: 0, notJobs: 0, closures: 0, pendingAi: 0, unparsed: 0 };
        for (let i = 0; i < MAX_EXTRACT_BATCHES && !active.stop; i++) {
          const report = await this.extract.extractPending();
          for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += report[k];
          await updateProgress({ batches: i + 1, posts: total.posts });
          if (report.posts === 0 || report.posts === report.pendingAi) break;
        }
        return total;
      },
      MATCH: async () => {
        const users = await this.prisma.user.findMany({ select: { id: true } });
        const byUser: Record<string, unknown> = {};
        let scoredUsers = 0;
        await updateProgress({ totalUsers: users.length, scoredUsers });
        for (const { id } of users) {
          if (active.stop) break;
          byUser[id] = await this.matcher.matchPending(id);
          await updateProgress({ totalUsers: users.length, scoredUsers: ++scoredUsers });
        }
        return byUser;
      },
    };

    for (const kind of STAGES.slice(Math.max(0, STAGES.indexOf(run.stage as Stage)))) {
      if (active.stop) break;
      await this.prisma.discoveryRun.update({ where, data: { stage: kind, progress: {} } });
      await this.stage(kind, trigger, stages, work[kind], () => active.stop);
      const next = STAGES[STAGES.indexOf(kind) + 1];
      if (next && !active.stop) await this.prisma.discoveryRun.update({ where, data: { stage: next, progress: {} } });
    }

    const ok = !active.stop && stages.every(stage => !stage.error);
    await this.prisma.discoveryRun.update({ where, data: { status: active.stop ? 'cancelled' : ok ? 'completed' : 'failed' } });
    this.log.log(`run ${trigger} finished ok=${ok}`);
    return { trigger, startedAt, finishedAt: new Date(), ok, stages };
  }

  private async stage(kind: Stage, trigger: Trigger, stages: RunSummary['stages'], work: () => Promise<unknown>, stopped: () => boolean): Promise<void> {
    const run = await this.prisma.run.create({ data: { kind, trigger } });
    try {
      const counts = await work();
      await this.prisma.run.update({ where: { id: run.id }, data: { finishedAt: new Date(), counts: counts as Prisma.InputJsonValue, note: stopped() ? 'Stopped with progress saved' : undefined } });
      stages.push({ kind, counts });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.log.error(`stage ${kind} failed: ${error}`);
      await this.prisma.run.update({ where: { id: run.id }, data: { finishedAt: new Date(), errors: [error] } });
      stages.push({ kind, counts: null, error });
    }
  }
}
