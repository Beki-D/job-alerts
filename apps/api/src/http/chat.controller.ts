import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ChatService } from '../chat/chat.service';
import { CurrentUser } from './current-user';
import { parseBody } from './validate';

const id = z.uuid();
const threadQuery = z.object({ thread: id.optional() });
const sendBody = z.object({ text: z.string().trim().min(1).max(4000), thread: id.optional() });

/** The central chat: talk to the AI model; it may propose changes that only apply when the person presses Apply. */
@Controller('chat')
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly user: CurrentUser,
  ) {}

  @Get()
  async list(@Query() raw: Record<string, string>) {
    const { thread } = parseBody(threadQuery, raw);
    return { messages: await this.chat.list(await this.user.id(), thread) };
  }

  @Get('pending')
  async pending() {
    return { items: await this.chat.pendingOverview(await this.user.id()) };
  }

  @Post()
  @HttpCode(200)
  async send(@Body() raw: unknown) {
    const { text, thread } = parseBody(sendBody, raw);
    return { messages: await this.chat.send(await this.user.id(), text, thread) };
  }

  @Delete()
  @HttpCode(204)
  async clear(@Query() raw: Record<string, string>) {
    const { thread } = parseBody(threadQuery, raw);
    await this.chat.clear(await this.user.id(), thread);
  }

  @Get('threads')
  async threads() {
    return { items: await this.chat.threads(await this.user.id()) };
  }

  @Post('threads')
  async openThread(@Body() raw: unknown) {
    const { jobId } = parseBody(z.object({ jobId: id.optional() }), raw ?? {});
    return this.chat.openThread(await this.user.id(), jobId);
  }

  @Post('proposals/:id/apply')
  @HttpCode(200)
  async apply(@Param('id') proposalId: string) {
    this.assertId(proposalId);
    return this.chat.apply(await this.user.id(), proposalId);
  }

  @Post('proposals/:id/dismiss')
  @HttpCode(200)
  async dismiss(@Param('id') proposalId: string) {
    this.assertId(proposalId);
    return this.chat.dismiss(await this.user.id(), proposalId);
  }

  private assertId(proposalId: string) {
    if (!id.safeParse(proposalId).success) throw new NotFoundException('No such proposal.');
  }
}
