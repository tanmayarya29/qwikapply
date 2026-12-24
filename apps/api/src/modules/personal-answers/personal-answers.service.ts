import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AppStatus } from '../applications/statuses';
import { AuditAction, AuditService } from '../audit/audit.service';
import { countriesIn } from '../matching/places';
import { PrismaService } from '../prisma/prisma.service';
import { questionIdentity } from '../profile/answer-resolver';
import type { PersonalAnswersDto, SavePersonalAnswersDto } from './dto/personal-answers.dto';
import { lacksSponsorship, type PlacedJob } from './abroad';
import { DECLINE, NO_USE, TRAIT_VALUES, canSettle, type ExactAnswer, type PersonalContext, type PersonalUse, type SavedPersonal, type TraitKey } from './personal-answers';

const ALL_ON: PersonalUse = { eligibility: true, legal: true, traits: true, privacyNotices: true };
const exactId = (e: Pick<ExactAnswer, 'question' | 'country'>) =>
  createHash('sha256').update(`${questionIdentity(e.question, null)}|${e.country ?? ''}`).digest('hex').slice(0, 16);

/** Keeps the user's own work permit, legal and personal answers: encrypted, never sent to AI, deletable at any time. */
@Injectable()
export class PersonalAnswersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  private async open(userId: string): Promise<{ use: PersonalUse; saved: SavedPersonal; savedAt: Date | null }> {
    const row = await this.prisma.personalAnswers.findUnique({ where: { userId } });
    if (!row) return { use: NO_USE, saved: {}, savedAt: null };
    return {
      use: { eligibility: row.useEligibility, legal: row.useLegal, traits: row.useTraits, privacyNotices: row.privacyNotices },
      saved: row.data ? this.encryption.decryptJson<SavedPersonal>(row.data) : {},
      savedAt: row.updatedAt,
    };
  }

  async context(userId: string, jobLocation?: string | null, homeCountry?: string | null): Promise<PersonalContext> {
    const { use, saved } = await this.open(userId);
    return { use, saved, jobLocation: jobLocation ?? null, homeCountry: homeCountry ?? null };
  }

  /** Whether autopilot should leave this job alone because the user needs a visa sponsor and none is known. */
  async sponsorshipCheck(userId: string): Promise<(job: PlacedJob) => boolean> {
    const { use, saved } = await this.open(userId);
    return use.eligibility ? (job) => lacksSponsorship(job, saved) : () => false;
  }

  async get(userId: string): Promise<PersonalAnswersDto> {
    const [{ use, saved, savedAt }, waiting] = await Promise.all([this.open(userId), this.waitingItems(userId, ALL_ON)]);
    return {
      use,
      work: Object.entries(saved.work ?? {}).map(([country, w]) => ({ country, ...w })),
      elsewhere: saved.elsewhere ?? null,
      facts: saved.facts ?? {},
      traits: saved.traits ?? {},
      exact: (saved.exact ?? []).map((e) => ({ id: exactId(e), ...e })),
      savedAt,
      waiting: waiting.length,
    };
  }

  async save(userId: string, dto: SavePersonalAnswersDto): Promise<{ resumed: number }> {
    const work: NonNullable<SavedPersonal['work']> = {};
    for (const { country, authorized, sponsorship } of dto.work) {
      const known = countriesIn(country);
      if (known.size !== 1) throw new BadRequestException(`We don’t know the country "${country}"`);
      work[[...known][0]] = { authorized, sponsorship };
    }
    const traits: Partial<Record<TraitKey, string>> = {};
    for (const key of Object.keys(TRAIT_VALUES) as TraitKey[]) {
      const value = dto.traits[key]?.trim();
      if (!value) continue;
      const allowed = TRAIT_VALUES[key];
      if (allowed && value !== DECLINE && !allowed.includes(value)) throw new BadRequestException(`"${value}" is not one of the choices for ${key}`);
      traits[key] = value;
    }
    const { exact } = (await this.open(userId)).saved;
    const { over18, restrictedCountry, boundByAgreement, publicOfficial, recording } = dto.facts;
    await this.write(
      userId,
      {
        work,
        elsewhere: dto.elsewhere ? { authorized: dto.elsewhere.authorized, sponsorship: dto.elsewhere.sponsorship } : null,
        facts: { over18, restrictedCountry, boundByAgreement, publicOfficial, recording },
        traits,
        exact,
      },
      dto.use,
    );
    await this.audit.record({ userId, actor: userId, action: AuditAction.PersonalAnswersSaved, meta: { ...dto.use } });
    return { resumed: await this.resumeWaiting(userId, dto.use) };
  }

  /** Keeps answers given one by one in the Inbox. The newest answer to a question wins. */
  async saveExact(userId: string, answers: ExactAnswer[]): Promise<void> {
    if (!answers.length) return;
    const { saved } = await this.open(userId);
    const byId = new Map((saved.exact ?? []).map((e) => [exactId(e), e]));
    for (const a of answers) byId.set(exactId(a), a);
    await this.write(userId, { ...saved, exact: [...byId.values()].slice(-300) });
  }

  async forgetExact(userId: string, id: string): Promise<void> {
    const { saved } = await this.open(userId);
    if (saved.exact?.some((e) => exactId(e) === id)) await this.write(userId, { ...saved, exact: saved.exact.filter((e) => exactId(e) !== id) });
  }

  async forget(userId: string): Promise<void> {
    await this.prisma.personalAnswers.deleteMany({ where: { userId } });
    await this.audit.record({ userId, actor: userId, action: AuditAction.PersonalAnswersForgotten });
  }

  private async write(userId: string, saved: SavedPersonal, use?: PersonalUse) {
    const data = this.encryption.encryptJson(saved);
    const flags = use && { useEligibility: use.eligibility, useLegal: use.legal, useTraits: use.traits, privacyNotices: use.privacyNotices, consentAt: new Date() };
    await this.prisma.personalAnswers.upsert({ where: { userId }, create: { userId, data, ...flags }, update: { data, ...flags } });
  }

  /** Applications stopped only by questions that can be settled in the app with these permissions. */
  private async waitingItems(userId: string, use: PersonalUse) {
    const items = await this.prisma.inboxItem.findMany({
      where: { userId, status: 'open', kind: 'login', applicationId: { not: null }, payload: { path: ['reason'], equals: 'user_only_questions' } },
      select: { id: true, applicationId: true, payload: true },
    });
    return items.filter((i) => {
      const labels = (i.payload as { onlyYou?: string[] } | null)?.onlyYou ?? [];
      return labels.length > 0 && labels.every((l) => canSettle(l, use));
    });
  }

  /** Hands those applications back to autopilot, which sends them within the user's own limits and hours. */
  private async resumeWaiting(userId: string, use: PersonalUse): Promise<number> {
    let resumed = 0;
    for (const item of await this.waitingItems(userId, use)) {
      const moved = await this.prisma.application.updateMany({
        where: { id: item.applicationId!, userId, status: AppStatus.NEEDS_INPUT, submitAttemptedAt: null, archivedAt: null },
        data: { status: AppStatus.MATCHED, stateMachineState: 'IDLE', lastError: null, nextRetryAt: null, needsYouCheckedAt: null },
      });
      if (!moved.count) continue;
      resumed++;
      await this.prisma.inboxItem.update({ where: { id: item.id }, data: { status: 'answered', response: { savedAnswers: true }, resolvedAt: new Date() } });
      await this.prisma.applicationTimeline.create({
        data: { applicationId: item.applicationId!, status: 'USER', details: 'You saved your answers, so autopilot can try this one again', automated: false },
      });
    }
    return resumed;
  }
}
