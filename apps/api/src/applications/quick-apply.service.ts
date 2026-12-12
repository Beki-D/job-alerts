import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { BrowserPreparation, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { applicationRoutes, publicHttps } from './apply-routes';
import { AFRIWORK_APP_ORIGIN, afriworkLaunch, TELEGRAM_WEB_ORIGIN } from './telegram-apply';

const TTL = 5 * 60_000;
const MAX_TICKETS = 25;
const SESSION_TTL = 24 * 60 * 60_000;
const LEASE_TTL = 60_000;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

export function preparationStatus(run: Pick<BrowserPreparation, 'status' | 'phase' | 'updatedAt'>) {
  return run.phase && Date.now() - run.updatedAt.getTime() >= LEASE_TTL ? 'interrupted' : run.status;
}

interface Ticket {
  userId: string;
  applicationId: string;
  destination: string;
  attachCv: boolean;
  applicationVersion: number;
  expiresAt: number;
  guided: boolean;
  launch: boolean;
  miniApp?: boolean;
}

export type RouteUpdate = { automatic?: boolean } & (
  | { kind: 'link'; from: string; destination: string }
  | { kind: 'connect'; from: string; destination: string }
  | { kind: 'checkpoint'; from: string; reason: 'select_form' | 'choose_apply_link' | 'route_not_found' | 'sign_in' | 'form_link_changed' | 'submission_confirmation'
    | 'telegram_sign_in' | 'open_mini_app' | 'select_mini_app_job' | 'open_mini_app_form' });

export type BrowserEvent =
  | { kind: 'filled'; result: 'next' | 'review' | 'blocked'; reason: string; filled: string[]; missing: string[]; cvAttached: boolean }
  | { kind: 'advance'; stepKey: string }
  | { kind: 'arrived'; destination: string }
  | { kind: 'stop'; reason: string; uncertain: boolean };

const event = (tx: Prisma.TransactionClient, preparationId: string, action: string, detail: Prisma.InputJsonObject = {}, stepKey?: string) =>
  tx.browserPreparationEvent.create({ data: { preparationId, action, detail, stepKey } });

export async function reportBrowserApplied(tx: Prisma.TransactionClient, applicationId: string) {
  const prep = await tx.browserPreparation.findUnique({ where: { applicationId } });
  if (!prep || prep.status === 'reported_applied') return;
  await tx.browserPreparation.update({
    where: { id: prep.id }, data: { status: 'reported_applied', phase: null, lease: null, tokenHash: null, tokenUntil: null, inputVersion: null },
  });
  await event(tx, prep.id, 'reported_applied');
}

const safeLabel = (text: string) => text
  .replace(/https?:\/\/\S+/gi, '[link]').replace(/\b\S+@\S+\b/g, '[email]')
  .replace(/\b\d[\d\s-]{7,}\d\b/g, '[number]').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 140);

function webDestination(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* handled below */ }
  throw new BadRequestException('Use the exact HTTPS address of the application form.');
}

/** Volatile, one-use browser handoffs. A ticket binds the selected job, form and application revision. */
@Injectable()
export class QuickApplyService {
  private readonly tickets = new Map<string, Ticket>();
  constructor(private readonly prisma: PrismaService) {}

  async routes(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({ where: { id, userId }, select: { job: { select: {
      title: true, applyUrl: true, sightings: { take: 8, orderBy: { rawPost: { postedAt: 'desc' } }, select: { rawPost: { select: {
        url: true, postId: true, text: true, links: true, html: true, _count: { select: { sightings: true } },
        source: { select: { label: true, handle: true, type: true } },
      } } } },
    } } } });
    if (!app) throw new NotFoundException('No such application.');
    return applicationRoutes(app.job, app.job.sightings.map(sighting => sighting.rawPost));
  }

  async prepareLaunch(userId: string, id: string, destination: string, attachCv: boolean) {
    const route = (await this.routes(userId, id)).find(route => route.url === destination && ['website', 'telegram-mini-app'].includes(route.kind));
    if (!route) {
      throw new ConflictException('Choose an application route listed for this job.');
    }
    const miniApp = route.kind === 'telegram-mini-app' ? afriworkLaunch(destination) : null;
    const target = miniApp ? `${TELEGRAM_WEB_ORIGIN}/a/#?${new URLSearchParams({ tgaddr: miniApp.deepLink })}` : destination;
    return this.prepare(userId, id, target, attachCv, true, true, Boolean(miniApp));
  }

  async prepare(userId: string, applicationId: string, destination: string, attachCv: boolean, guided = false, launch = false, miniApp?: Ticket['miniApp']) {
    const target = webDestination(destination);
    const application = await this.prisma.application.findFirst({
      where: { id: applicationId, userId },
      include: { job: { select: { status: true, deadline: true } }, cv: { select: { archivedAt: true, label: true } } },
    });
    if (!application) throw new NotFoundException('No such application.');
    const today = new Date(new Date().toISOString().slice(0, 10));
    if (application.status === 'APPLIED' || application.job.status !== 'OPEN' || (application.job.deadline && application.job.deadline < today)) {
      throw new ConflictException('This job is closed or already marked applied.');
    }
    if (attachCv && (!application.cv || application.cv.archivedAt)) throw new ConflictException('Select an active CV before attaching it.');
    const now = Date.now();
    for (const [code, draft] of this.tickets) {
      if (draft.expiresAt <= now || (draft.userId === userId && draft.applicationId === applicationId)) this.tickets.delete(code);
    }
    if (this.tickets.size >= MAX_TICKETS) throw new ConflictException('Too many Quick Apply codes. Try again after one expires.');
    const code = randomBytes(24).toString('base64url');
    const expiresAt = now + TTL;
    this.tickets.set(code, { userId, applicationId, destination: target, attachCv, expiresAt, applicationVersion: application.updatedAt.getTime(), guided, launch, miniApp });
    return { code, destination: target, expiresAt: new Date(expiresAt).toISOString() };
  }

  async redeem(code: string, destination?: string) {
    const ticket = this.tickets.get(code);
    if (!ticket || ticket.expiresAt <= Date.now()) {
      this.tickets.delete(code);
      throw new NotFoundException('This Quick Apply code expired or was already used.');
    }
    if (ticket.launch ? destination !== undefined : destination === undefined || webDestination(destination) !== ticket.destination) {
      throw new ConflictException('Use the matching browser handoff for this code.');
    }
    this.tickets.delete(code);
    if (ticket.guided) {
      return this.prisma.$transaction(async tx => {
        const app = await tx.application.findFirst({ where: { id: ticket.applicationId, userId: ticket.userId },
          include: { job: { select: { title: true, company: true, status: true, deadline: true } } } });
        const today = new Date(new Date().toISOString().slice(0, 10));
        if (!app || app.status === 'APPLIED' || app.updatedAt.getTime() !== ticket.applicationVersion || app.job.status !== 'OPEN'
          || (app.job.deadline && app.job.deadline < today)) {
          throw new ConflictException('The saved application changed. Create a new Quick Apply code.');
        }
        const current = await tx.browserPreparation.findUnique({ where: { applicationId: app.id } });
        if (current && this.isActive(current)) throw new ConflictException('Preparation is running. Pause it before pairing again.');
        const token = randomBytes(24).toString('base64url');
        const data = {
          origin: new URL(ticket.destination).origin, status: current?.phase || current?.status === 'interrupted' ? 'interrupted' : 'ready',
          phase: null, lease: null, inputVersion: null,
          tokenHash: sha(token), tokenUntil: new Date(Date.now() + SESSION_TTL), attachCv: ticket.attachCv, cvId: app.cvId,
        };
        const run = await tx.browserPreparation.upsert({
          where: { applicationId: app.id }, create: { applicationId: app.id, ...data }, update: data,
        });
        if (current?.phase) await event(tx, run.id, 'interrupted', { reason: 'repaired' });
        await event(tx, run.id, ticket.launch ? 'launch_requested' : current ? 'repaired' : 'paired',
          { origin: run.origin, ...(ticket.miniApp ? { provider: 'afriwork' } : {}) });
        return { guided: true, token, destination: ticket.destination, origin: run.origin,
          application: [app.job.title, app.job.company].filter(Boolean).join(' · '), applicationId: app.id,
          jobTitle: app.job.title, company: app.job.company,
          ...(ticket.miniApp ? { miniApp: { origin: AFRIWORK_APP_ORIGIN } } : {}) };
      });
    }
    return this.payload(this.prisma, ticket.userId, ticket.applicationId, ticket.destination, ticket.attachCv, ticket.applicationVersion);
  }

  async updateRoute(token: string, update: RouteUpdate) {
    return this.prisma.$transaction(async tx => {
      const run = await this.session(tx, token);
      this.assertOrigin(run, webDestination(update.from));
      if (update.automatic && run.status === 'paused') throw new ConflictException('Preparation is paused. Use Continue in the application tab.');
      if (run.phase || run.status === 'interrupted') throw new ConflictException('Check the interrupted browser step before changing routes.');
      const launch = await tx.browserPreparationEvent.findFirst({ where: { preparationId: run.id, action: { in: ['launch_requested', 'paired', 'repaired'] } },
        orderBy: { id: 'desc' }, select: { id: true, action: true, detail: true } });
      if (launch?.action !== 'launch_requested') throw new ConflictException('Open the job through the Job Alerts browser connection first.');
      if (update.kind === 'checkpoint') {
        const last = await tx.browserPreparationEvent.findFirst({ where: { preparationId: run.id }, orderBy: { id: 'desc' } });
        if (run.status === 'needs_you' && last?.action === 'needs_you' && (last.detail as { reason?: string }).reason === update.reason) return { origin: run.origin };
        if (update.reason === 'submission_confirmation' && run.status !== 'review') throw new ConflictException('Review the application before recording a confirmation.');
        await tx.browserPreparation.update({ where: { id: run.id }, data: { status: 'needs_you' } });
        await event(tx, run.id, 'needs_you', { reason: update.reason });
        return { origin: run.origin };
      }
      const target = publicHttps(update.destination);
      if (!target || /^(?:www\.)?(?:t\.me|telegram\.me)$/i.test(target.hostname)) throw new BadRequestException('Choose an HTTPS employer form.');
      if (update.kind === 'connect') {
        const telegramLaunch = run.origin === TELEGRAM_WEB_ORIGIN && (launch.detail as { provider?: string }).provider === 'afriwork';
        if (telegramLaunch && target.origin !== AFRIWORK_APP_ORIGIN) throw new ConflictException('Open the Afriwork Mini App for this job first.');
        await tx.browserPreparation.update({ where: { id: run.id }, data: { origin: target.origin, status: 'ready' } });
        await event(tx, run.id, telegramLaunch ? 'mini_app_connected' : 'site_connected', { origin: target.origin });
        return { origin: target.origin };
      }
      const stepKey = sha(`link:${launch.id}:${target.href}`);
      const existing = await tx.browserPreparationEvent.findUnique({ where: { preparationId_stepKey: { preparationId: run.id, stepKey } }, select: { id: true } });
      if (existing) throw new ConflictException('This application link was already opened or offered. Check the browser before continuing.');
      const crossSite = target.origin !== run.origin;
      await tx.browserPreparation.update({ where: { id: run.id }, data: { status: crossSite ? 'needs_you' : 'ready' } });
      await event(tx, run.id, 'application_link_found', { origin: target.origin, ...(crossSite ? { reason: 'form_link_changed' } : {}) }, stepKey);
      return { origin: run.origin, crossSite };
    });
  }

  async preparation(userId: string, applicationId: string, before?: number) {
    const run = await this.prisma.browserPreparation.findFirst({
      where: { applicationId, application: { userId } },
      include: { events: { where: before === undefined ? {} : { id: { lt: before } }, orderBy: { id: 'desc' }, take: 41,
        select: { id: true, action: true, at: true, detail: true } } },
    });
    if (!run) return null;
    const events = run.events.slice(0, 40);
    return {
      origin: run.origin, status: preparationStatus(run),
      updatedAt: run.updatedAt, events, before: run.events.length > 40 ? events.at(-1)!.id : null,
    };
  }

  async pause(userId: string, applicationId: string) {
    return this.prisma.$transaction(async tx => {
      const run = await tx.browserPreparation.findFirst({ where: { applicationId, application: { userId } } });
      if (!run) throw new NotFoundException('No browser preparation exists.');
      return this.pauseRun(tx, run);
    });
  }

  async pauseSession(token: string, address: string) {
    const destination = webDestination(address);
    return this.prisma.$transaction(async tx => {
      const run = await this.session(tx, token);
      this.assertOrigin(run, destination);
      return this.pauseRun(tx, run);
    });
  }

  private async pauseRun(tx: Prisma.TransactionClient, run: BrowserPreparation) {
    if (['reported_applied', 'paused', 'interrupted'].includes(run.status) && !run.phase) return { status: run.status };
    const status = run.phase === 'advance' || run.phase === 'fill' ? 'interrupted' : 'paused';
    await tx.browserPreparation.update({ where: { id: run.id }, data: { status, phase: null, lease: null, inputVersion: null } });
    await event(tx, run.id, status, { reason: 'user_pause' });
    return { status };
  }

  async begin(token: string, address: string, automatic: boolean) {
    const destination = webDestination(address);
    return this.prisma.$transaction(async tx => {
      const run = await this.session(tx, token);
      this.assertOrigin(run, destination);
      if (run.origin === TELEGRAM_WEB_ORIGIN) throw new ConflictException('Open the Afriwork Mini App for this job first.');
      if (this.isActive(run)) throw new ConflictException('A browser step is already running.');
      if (automatic && run.status !== 'ready') throw new ConflictException('Open the extension to continue this page.');
      const app = await tx.application.findUniqueOrThrow({ where: { id: run.applicationId }, include: { job: true } });
      const today = new Date(new Date().toISOString().slice(0, 10));
      if (app.status === 'APPLIED' || app.job.status !== 'OPEN' || (app.job.deadline && app.job.deadline < today)) {
        throw new ConflictException('This job is closed or marked applied.');
      }
      if (run.attachCv && run.cvId !== app.cvId) throw new ConflictException('The selected CV changed. Pair again to attach it.');
      const payload = await this.payload(tx, app.userId, app.id, destination, run.attachCv, app.updatedAt.getTime(), true);
      const lease = randomUUID();
      const allowAdvance = !run.phase && run.status !== 'interrupted';
      if (run.phase) await event(tx, run.id, 'interrupted', { reason: 'previous_step_unconfirmed' });
      await tx.browserPreparation.update({ where: { id: run.id }, data: {
        lease, status: 'working', phase: 'fill', inputVersion: app.updatedAt.toISOString(),
        tokenUntil: new Date(Date.now() + SESSION_TTL),
      } });
      await event(tx, run.id, 'fill_started', { origin: run.origin });
      return { ...payload, lease, allowAdvance };
    });
  }

  async report(token: string, lease: string, report: BrowserEvent) {
    return this.prisma.$transaction(async tx => {
      const run = await this.session(tx, token);
      if (run.lease !== lease || !this.isActive(run)) throw new ConflictException('This browser step is no longer current.');
      let status = 'working';
      let phase: string | null = null;
      let action: string = report.kind;
      let detail: Prisma.InputJsonObject = {};
      switch (report.kind) {
        case 'filled':
          if (run.phase !== 'fill') throw new ConflictException('This fill was already recorded.');
          if (report.result === 'next' && (report.missing.length || report.reason !== 'safe_next')) {
            throw new ConflictException('Resolve the pending form fields before advancing.');
          }
          status = report.result === 'next' ? 'working' : report.result === 'review' ? 'review' : 'needs_you';
          phase = report.result === 'next' ? 'next' : null;
          detail = { result: report.result, reason: report.reason,
            filled: report.filled.map(safeLabel).filter(Boolean), missing: report.missing.map(safeLabel).filter(Boolean), cvAttached: report.cvAttached };
          break;
        case 'advance': {
          if (run.phase !== 'next') throw new ConflictException('No verified next step is pending.');
          const attempted = await tx.browserPreparationEvent.findUnique({
            where: { preparationId_stepKey: { preparationId: run.id, stepKey: report.stepKey } }, select: { id: true },
          });
          if (attempted) throw new ConflictException('This step already received a Next action. Check it directly in the browser.');
          const app = await tx.application.findUniqueOrThrow({ where: { id: run.applicationId }, select: {
            status: true, updatedAt: true, job: { select: { status: true, deadline: true } },
          } });
          const today = new Date(new Date().toISOString().slice(0, 10));
          if (app.status === 'APPLIED' || app.job.status !== 'OPEN' || (app.job.deadline && app.job.deadline < today) || app.updatedAt.toISOString() !== run.inputVersion) {
            throw new ConflictException('The application changed. Pause and check the page before continuing.');
          }
          phase = 'advance';
          action = 'advance_requested';
          break;
        }
        case 'arrived':
          if (run.phase !== 'advance') throw new ConflictException('No navigation is pending.');
          this.assertOrigin(run, webDestination(report.destination));
          status = 'ready';
          break;
        case 'stop':
          status = report.uncertain ? 'interrupted' : 'needs_you';
          action = status;
          detail = { reason: report.reason };
          break;
      }
      await tx.browserPreparation.update({
        where: { id: run.id }, data: { status, phase, lease: phase ? lease : null, inputVersion: phase ? run.inputVersion : null },
      });
      await event(tx, run.id, action, detail, report.kind === 'advance' ? report.stepKey : undefined);
      return { status };
    });
  }

  private isActive(run: BrowserPreparation) {
    return run.status === 'working' && Date.now() - run.updatedAt.getTime() < LEASE_TTL;
  }

  private async session(tx: Prisma.TransactionClient, token: string) {
    const run = await tx.browserPreparation.findUnique({ where: { tokenHash: sha(token) } });
    if (!run?.tokenUntil || run.tokenUntil.getTime() <= Date.now()) throw new NotFoundException('Pair this tab again from Applications.');
    return run;
  }

  private assertOrigin(run: BrowserPreparation, destination: string) {
    if (new URL(destination).origin !== run.origin) throw new ConflictException('The tab moved to a different site. Pair the new form explicitly.');
  }

  private async payload(db: Prisma.TransactionClient, userId: string, applicationId: string, destination: string,
    attachCv: boolean, applicationVersion: number, guided = false) {
    const [app, profile] = await Promise.all([
      db.application.findFirst({ where: { id: applicationId, userId } }),
      db.profile.findUnique({ where: { userId }, select: { contact: true } }),
    ]);
    if (!app || app.status === 'APPLIED' || app.updatedAt.getTime() !== applicationVersion) {
      throw new ConflictException('The saved application changed. Create a new Quick Apply code.');
    }
    const contact = profile?.contact;
    const fields: Record<string, string> = {};
    if (contact && typeof contact === 'object' && !Array.isArray(contact)) {
      for (const key of ['name', 'firstName', 'lastName', 'email', 'phone', 'location', 'linkedin', 'portfolio', 'github']) {
        const value = contact[key];
        if (typeof value === 'string' && value.trim()) fields[key] = value;
      }
      for (const link of Array.isArray(contact.links) ? contact.links : []) {
        if (!link || typeof link !== 'object' || Array.isArray(link) || typeof link.url !== 'string' || !link.url.startsWith('https://')) continue;
        const label = typeof link.label === 'string' ? link.label.toLowerCase() : '';
        if (!fields.linkedin && label.includes('linkedin')) fields.linkedin = link.url;
        if (!fields.portfolio && /portfolio|personal website/.test(label)) fields.portfolio = link.url;
        if (!fields.github && label.includes('github')) fields.github = link.url;
      }
    }
    if (app.coverLetter.trim()) fields.coverLetter = app.coverLetter;
    const cv = attachCv && app.cvId ? await db.cv.findFirst({
      where: { userId, id: app.cvId, archivedAt: null },
      select: { fileName: true, mimeType: true, data: true },
    }) : null;
    if (attachCv && !cv) throw new ConflictException('The selected CV changed. Create a new Quick Apply code.');
    return { destination, fields, ...(guided ? { answers: Array.isArray(app.answers) ? app.answers : [] } : {}),
      cv: cv ? { fileName: cv.fileName, mimeType: cv.mimeType, data: Buffer.from(cv.data).toString('base64') } : null };
  }
}
