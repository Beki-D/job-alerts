import { Body, Controller, Delete, ForbiddenException, Get, Header, Headers, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ApplicationsService, outcomes } from '../applications/applications.service';
import { QuickApplyService } from '../applications/quick-apply.service';
import { loadSettings } from '../config/settings';
import { CurrentUser } from './current-user';
import { parseBody } from './validate';

const uuid = z.uuid();
const listQuery = z.object({
  status: z.enum(['SAVED', 'DRAFT', 'APPLIED']).optional(),
  view: z.enum(['saved', 'due', 'needs-you']).optional(),
  q: z.string().trim().max(200).optional(),
});
/** cvId: a CV to use, null for none, omitted for the default CV. */
const draftBody = z.object({ instruction: z.string().max(1000).optional(), cvId: uuid.nullable().optional() });
const patchBody = z.object({
  coverLetter: z.string().max(20000).optional(),
  status: z.enum(['DRAFT', 'APPLIED']).optional(),
  cvId: uuid.nullable().optional(),
  bookmarked: z.boolean().optional(),
  notes: z.string().max(8000).optional(),
  outcome: z.enum(outcomes).nullable().optional(),
  followUp: z.iso.date().nullable().optional(),
  expectedUpdatedAt: z.iso.datetime().optional(),
  answers: z.array(z.object({ question: z.string().trim().min(1).max(400), answer: z.string().trim().max(4000) })).max(32).optional(),
});
const address = z.string().max(2000);
const stepReason = z.enum(['required_fields', 'navigation_manual', 'final_review', 'sign_in', 'no_form', 'ambiguous_form', 'page_not_ready',
  'different_site', 'unconfirmed_navigation', 'selection_changed', 'step_limit', 'browser_error', 'recovery_check', 'cv_manual', 'safe_next', 'google_continue', 'user_pause']);
const browserEvent = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('filled'), lease: uuid, result: z.enum(['next', 'review', 'blocked']),
    reason: stepReason, filled: z.array(z.string().max(140)).max(40), missing: z.array(z.string().max(140)).max(30), cvAttached: z.boolean() }),
  z.object({ kind: z.literal('advance'), lease: uuid, stepKey: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.object({ kind: z.literal('arrived'), lease: uuid, destination: address }),
  z.object({ kind: z.literal('stop'), lease: uuid, reason: stepReason, uncertain: z.boolean() }),
]);

/** Application drafts: a cover letter per job, written by the configured AI from the person's profile and CV. */
@Controller()
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService, private readonly user: CurrentUser, private readonly quickApply: QuickApplyService) {}

  @Get('applications')
  async list(@Query() raw: Record<string, string>) {
    const q = parseBody(listQuery, raw);
    return { items: await this.applications.list(await this.user.id(), q.status, q.view, q.q) };
  }

  @Get('applications/review-queue')
  async reviewQueue() {
    return { items: await this.applications.reviewQueue(await this.user.id()) };
  }

  @Get('applications/submitted-answers')
  @Header('Cache-Control', 'no-store')
  async submittedAnswers(@Query() raw: Record<string, string>) {
    const { q, page } = parseBody(z.object({ q: z.string().trim().max(200).default(''), page: z.coerce.number().int().min(0).max(10_000).default(0) }), raw);
    return this.applications.submittedAnswers(await this.user.id(), q, page);
  }

  @Get('applications/:id')
  async get(@Param('id') id: string) {
    this.assertId(id, 'application');
    return this.applications.get(await this.user.id(), id);
  }

  /** Writes the draft for a job, or redrafts it (with an instruction, the current letter is revised). */
  @Post('jobs/:jobId/application')
  @HttpCode(200)
  async draft(@Param('jobId') jobId: string, @Body() raw: unknown) {
    this.assertId(jobId, 'job');
    const body = parseBody(draftBody, raw ?? {});
    return this.applications.draft(await this.user.id(), jobId, body);
  }

  @Post('jobs/:jobId/application/start')
  @HttpCode(200)
  async start(@Param('jobId') jobId: string, @Headers('origin') origin?: string) {
    this.assertId(jobId, 'job');
    this.assertDashboard(origin);
    return this.applications.start(await this.user.id(), jobId);
  }

  @Get('applications/:id/routes')
  @Header('Cache-Control', 'no-store')
  async routes(@Param('id') id: string) {
    this.assertId(id, 'application');
    return { items: await this.quickApply.routes(await this.user.id(), id) };
  }

  @Post('applications/:id/launch')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async launch(@Param('id') id: string, @Body() raw: unknown, @Headers('origin') origin?: string) {
    this.assertId(id, 'application');
    this.assertDashboard(origin);
    const { destination, attachCv } = parseBody(z.object({ destination: address, attachCv: z.boolean().default(false) }), raw);
    return this.quickApply.prepareLaunch(await this.user.id(), id, destination, attachCv);
  }

  @Patch('applications/:id')
  async update(@Param('id') id: string, @Body() raw: unknown) {
    this.assertId(id, 'application');
    const body = parseBody(patchBody, raw ?? {});
    return this.applications.update(await this.user.id(), id, body);
  }

  @Delete('applications/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    this.assertId(id, 'application');
    await this.applications.remove(await this.user.id(), id);
  }

  @Post('applications/:id/quick-apply')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async prepareBrowser(@Param('id') id: string, @Body() raw: unknown, @Headers('origin') origin?: string) {
    this.assertId(id, 'application');
    this.assertDashboard(origin);
    const { destination, attachCv, guided } = parseBody(z.object({ destination: address, attachCv: z.boolean().default(false), guided: z.boolean().default(false) }), raw);
    return this.quickApply.prepare(await this.user.id(), id, destination, attachCv, guided);
  }

  @Get('applications/:id/preparation')
  @Header('Cache-Control', 'no-store')
  async preparation(@Param('id') id: string, @Query() raw: Record<string, string>) {
    this.assertId(id, 'application');
    const { before } = parseBody(z.object({ before: z.coerce.number().int().positive().optional() }), raw);
    return { preparation: await this.quickApply.preparation(await this.user.id(), id, before) };
  }

  @Post('applications/:id/preparation/pause')
  @HttpCode(200)
  async pauseBrowser(@Param('id') id: string, @Headers('origin') origin?: string) {
    this.assertId(id, 'application');
    this.assertDashboard(origin);
    return this.quickApply.pause(await this.user.id(), id);
  }

  @Post('quick-apply/session/begin')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  beginBrowser(@Body() raw: unknown, @Headers('authorization') authorization?: string) {
    const token = this.browserToken(authorization);
    const { destination, automatic } = parseBody(z.object({ destination: address, automatic: z.boolean().default(false) }), raw);
    return this.quickApply.begin(token, destination, automatic);
  }

  @Post('quick-apply/session/event')
  @HttpCode(200)
  reportBrowser(@Body() raw: unknown, @Headers('authorization') authorization?: string) {
    const token = this.browserToken(authorization);
    const { lease, ...report } = parseBody(browserEvent, raw);
    return this.quickApply.report(token, lease, report);
  }

  @Post('quick-apply/session/pause')
  @HttpCode(200)
  pausePairedBrowser(@Body() raw: unknown, @Headers('authorization') authorization?: string) {
    const { destination } = parseBody(z.object({ destination: address }), raw);
    return this.quickApply.pauseSession(this.browserToken(authorization), destination);
  }

  @Post('quick-apply/connect')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  connect(@Headers('authorization') authorization?: string) {
    return this.quickApply.redeem(this.browserToken(authorization));
  }

  @Post('quick-apply/session/route')
  @HttpCode(200)
  updateRoute(@Body() raw: unknown, @Headers('authorization') authorization?: string) {
    const update = parseBody(z.discriminatedUnion('kind', [
      z.object({ kind: z.enum(['link', 'connect']), from: address, destination: address, automatic: z.boolean().optional() }),
      z.object({ kind: z.literal('checkpoint'), from: address, reason: z.enum(['select_form', 'choose_apply_link', 'route_not_found', 'sign_in', 'form_link_changed', 'submission_confirmation',
        'telegram_sign_in', 'open_mini_app', 'select_mini_app_job', 'open_mini_app_form']), automatic: z.boolean().optional() }),
    ]), raw);
    return this.quickApply.updateRoute(this.browserToken(authorization), update);
  }

  private assertDashboard(origin: string | undefined) {
    const web = new URL(loadSettings().webOrigin);
    const dashboardOrigins = [web.origin];
    if (web.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(web.hostname)) {
      web.hostname = web.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
      dashboardOrigins.push(web.origin);
    }
    if (!origin || !dashboardOrigins.includes(origin)) throw new ForbiddenException('Open Quick Apply from the local Job Alerts dashboard.');
  }

  @Post('quick-apply/redeem')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  redeemBrowser(@Body() raw: unknown, @Headers('authorization') authorization?: string) {
    const code = this.browserToken(authorization);
    const { destination } = parseBody(z.object({ destination: address }), raw);
    return this.quickApply.redeem(code, destination);
  }

  private browserToken(authorization: string | undefined) {
    const token = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(authorization ?? '')?.[1];
    if (!token) throw new ForbiddenException('A Quick Apply code is required.');
    return token;
  }

  private assertId(id: string, what: string) {
    if (!uuid.safeParse(id).success) throw new NotFoundException(`No such ${what}.`);
  }
}
