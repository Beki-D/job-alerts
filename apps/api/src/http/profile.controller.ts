import { Body, Controller, Get, Put } from '@nestjs/common';
import { z } from 'zod';
import { contactSchema, ProfileService } from '../profile/profile.service';
import { CurrentUser } from './current-user';
import { parseBody } from './validate';

const updateBody = z.object({
  knowledge: z.string().max(100_000).optional(),
  contact: contactSchema.optional(),
  /** The updatedAt the editor started from (null: never saved); a newer save is refused instead of overwritten. */
  expectedUpdatedAt: z.iso.datetime().nullable().optional(),
});

/** The applicant's profile: knowledge notes and contact details. */
@Controller('profile')
export class ProfileController {
  constructor(
    private readonly profile: ProfileService,
    private readonly user: CurrentUser,
  ) {}

  @Get()
  async get() {
    return this.profile.get(await this.user.id());
  }

  @Put()
  async update(@Body() raw: unknown) {
    const input = parseBody(updateBody, raw ?? {});
    return this.profile.update(await this.user.id(), input);
  }
}
