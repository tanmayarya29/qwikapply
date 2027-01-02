import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AppStatus } from '../applications/statuses';
import { AuditAction, AuditService } from '../audit/audit.service';
import { countriesIn } from '../matching/places';
import { PrismaService } from '../prisma/prisma.service';
import { questionIdentity } from '../profile/answer-resolver';
import type { PersonalAnswersDto, SavePersonalAnswersDto } from './dto/personal-answers.dto';
import { lacksSponsorship, type PlacedJob } from './abroad';
import { TERMS_OPTIONS, type TermsAnswer } from './terms';
import { STANDING_KEYS, STANDING_QUESTIONS, type StandingKey } from './standing';
import { DECLINE, NO_USE, TRAIT_VALUES, answerPersonal, canSettle, clashesWithSaved, inEffect, standingOf, withLearned, type ExactAnswer, type PersonalContext, type PersonalField, type PersonalUse, type SavedPersonal, type TraitKey } from './personal-answers';

interface AskedQuestion {
  key: string;
  label: string;
  fieldType: PersonalField['fieldType'];
  options?: string[];
  required?: boolean;
  personal?: boolean;
  country?: string | null;
}

const ALL_ON: PersonalUse = { eligibility: true, legal: true, traits: true, privacyNotices: true, surveyConsent: true, jobContact: true, noAiInterviews: true, truthful: true, askTerms: true, handsFree: false };
const exactId = (e: Pick<ExactAnswer, 'question' | 'country'>) =>
  createHash('sha256').update(`${questionIdentity(e.question, null)}|${e.country ?? ''}`).digest('hex').slice(0, 16);

/** Answers given once for every employer, listed with the others so the user can see and remove them. Recording is a fact with its own switch. */
const standingRows = ({ standing }: SavedPersonal) =>
  STANDING_KEYS.flatMap((k) => {
    const said = k === 'recording' ? undefined : standing?.[k];
    if (said === undefined) return [];
    const { label, options } = STANDING_QUESTIONS[k];
    return [{ id: `once-${k}`, question: label, country: null, answer: options[said ? 0 : 1] }];
  });

/** Keeps the user's own work permit, legal and personal answers: encrypted, never sent to AI, deletable at any time. */
/** When the rules for filling forms last changed in a way that lets stopped forms go on. Move it with such a change, never past the release. */
const RULES_AS_OF = new Date('2027-01-02T15:30:00Z');
const RETRY_REASONS = ['user_only_questions', 'fill_failed'];

@Injectable()
export class PersonalAnswersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
  ) {}

  private open(userId: string): Promise<{ use: PersonalUse; saved: SavedPersonal; savedAt: Date | null }> {
    return this.openWith(this.prisma, userId);
  }

  private async openWith(
    db: Pick<Prisma.TransactionClient, 'personalAnswers'>,
    userId: string,
  ): Promise<{ use: PersonalUse; saved: SavedPersonal; savedAt: Date | null }> {
    const row = await db.personalAnswers.findUnique({ where: { userId } });
    if (!row) return { use: NO_USE, saved: {}, savedAt: null };
    return {
      use: { eligibility: row.useEligibility, legal: row.useLegal, traits: row.useTraits, privacyNotices: row.privacyNotices, surveyConsent: row.surveyConsent, jobContact: row.jobContact, noAiInterviews: row.noAiInterviews, truthful: row.truthful, askTerms: row.askTerms, handsFree: row.handsFree },
      saved: row.data ? this.encryption.decryptJson<SavedPersonal>(row.data) : {},
      savedAt: row.updatedAt,
    };
  }

  private async withLock<T>(userId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`personal-answers:${userId}`}))`;
      return fn(tx);
    });
  }

  async context(userId: string, job?: { location?: string | null; countries?: string[]; company?: { name: string } | null } | null, homeCountry?: string | null, signAs?: string | null): Promise<PersonalContext> {
    const { use, saved } = await this.open(userId);
    return { use: inEffect(use), saved: withLearned(saved), signAs: signAs?.trim() || null, jobLocation: job?.location ?? null, jobCountries: job?.countries ?? [], homeCountry: homeCountry ?? null, company: job?.company?.name ?? null };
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
      exact: [...standingRows(saved), ...(saved.terms ?? []).map((t) => ({ id: `terms-${t.id}`, question: `${t.company}: ${t.question}`, country: null, answer: TERMS_OPTIONS[t.agreed ? 0 : 1] })), ...(saved.exact ?? []).map((e) => ({ id: exactId(e), ...e }))],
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
    const { over18, restrictedCountry, boundByAgreement, publicOfficial, recording } = dto.facts;
    await this.withLock(userId, async (tx) => {
      const { exact, standing, terms } = (await this.openWith(tx, userId)).saved;
      await this.writeWith(
        tx,
        userId,
        {
          work,
          elsewhere: dto.elsewhere ? { authorized: dto.elsewhere.authorized, sponsorship: dto.elsewhere.sponsorship } : null,
          facts: { over18, restrictedCountry, boundByAgreement, publicOfficial, recording },
          traits,
          exact,
          standing,
          terms,
        },
        dto.use,
      );
    });
    await this.audit.record({ userId, actor: userId, action: AuditAction.PersonalAnswersSaved, meta: { ...dto.use } });
    // Forms set aside because only the user could finish them may be ready now, so autopilot opens them again.
    await this.prisma.application.updateMany({ where: { userId, status: AppStatus.MATCHED, needsYouCheckedAt: { not: null } }, data: { needsYouCheckedAt: null } });
    return { resumed: (await this.resumeWaiting(userId, inEffect(dto.use))) + (await this.settleQuestions(userId)) };
  }

  /** Keeps answers given one by one in the Inbox. The newest answer to a question wins. */
  async saveExact(userId: string, answers: ExactAnswer[]): Promise<void> {
    if (!answers.length) return;
    await this.withLock(userId, async (tx) => {
      const { saved } = await this.openWith(tx, userId);
      const byId = new Map((saved.exact ?? []).map((e) => [exactId(e), e]));
      for (const { question, country, answer } of answers) byId.set(exactId({ question, country }), { question, country, answer });
      await this.writeWith(tx, userId, { ...saved, exact: [...byId.values()].slice(-300) });
    });
  }

  /** What the user said to employers' terms, word for word what they read. The newest answer wins. */
  async saveTerms(userId: string, given: Omit<TermsAnswer, 'at'>[]): Promise<void> {
    if (!given.length) return;
    await this.withLock(userId, async (tx) => {
      const { saved } = await this.openWith(tx, userId);
      const at = new Date().toISOString();
      const kept = (saved.terms ?? []).filter((t) => !given.some((g) => g.id === t.id));
      await this.writeWith(tx, userId, { ...saved, terms: [...kept, ...given.map((g) => ({ ...g, at }))].slice(-300) });
    });
  }

  /** The questions whose answer contradicts what the user saved about working in that country. */
  async clashes(userId: string, given: { question: AskedQuestion; answer: string }[]): Promise<AskedQuestion[]> {
    const ctx = await this.context(userId);
    return given
      .filter(({ question: q, answer }) => clashesWithSaved({ key: q.key, label: q.label, fieldType: q.fieldType, required: !!q.required, options: q.options }, answer, { ...ctx, jobLocation: q.country ?? null }))
      .map(({ question }) => question);
  }

  /** Whether the app answers and agrees for this user without asking first. */
  async handsFree(userId: string): Promise<boolean> {
    return !!(await this.prisma.personalAnswers.findUnique({ where: { userId }, select: { handsFree: true } }))?.handsFree;
  }

  /** What the user has said once for every employer, and which personal details are saved. */
  async known(userId: string): Promise<{ standing: Partial<Record<StandingKey, boolean>>; traits: TraitKey[]; handsFree?: boolean }> {
    const opened = await this.open(userId);
    const saved = withLearned(opened.saved);
    return { handsFree: !!opened.use.handsFree, standing: standingOf(saved), traits: Object.keys(saved.traits ?? {}) as TraitKey[] };
  }

  async saveStanding(userId: string, given: Partial<Record<StandingKey, boolean>>): Promise<void> {
    await this.withLock(userId, async (tx) => {
      const { saved } = await this.openWith(tx, userId);
      const { recording, ...standing } = given;
      await this.writeWith(tx, userId, {
        ...saved,
        standing: { ...saved.standing, ...standing },
        ...(recording === undefined ? {} : { facts: { ...saved.facts, recording } }),
      });
    });
  }

  async forgetExact(userId: string, id: string): Promise<void> {
    await this.withLock(userId, async (tx) => {
      const { saved } = await this.openWith(tx, userId);
      const once = STANDING_KEYS.find((k) => id === `once-${k}`);
      if (once && once !== 'recording' && saved.standing) {
        const { [once]: _gone, ...standing } = saved.standing;
        await this.writeWith(tx, userId, { ...saved, standing });
        return;
      }
      if (saved.terms?.some((t) => `terms-${t.id}` === id)) {
        await this.writeWith(tx, userId, { ...saved, terms: saved.terms.filter((t) => `terms-${t.id}` !== id) });
        return;
      }
      if (saved.exact?.some((e) => exactId(e) === id)) await this.writeWith(tx, userId, { ...saved, exact: saved.exact.filter((e) => exactId(e) !== id) });
    });
  }

  async forget(userId: string): Promise<void> {
    await this.withLock(userId, (tx) => tx.personalAnswers.deleteMany({ where: { userId } }));
    await this.audit.record({ userId, actor: userId, action: AuditAction.PersonalAnswersForgotten });
  }

  private async writeWith(db: Pick<Prisma.TransactionClient, 'personalAnswers'>, userId: string, saved: SavedPersonal, use?: PersonalUse) {
    const data = this.encryption.encryptJson(saved);
    const flags = use && { useEligibility: use.eligibility, useLegal: use.legal, useTraits: use.traits, privacyNotices: use.privacyNotices, surveyConsent: use.surveyConsent, jobContact: use.jobContact, noAiInterviews: use.noAiInterviews, truthful: use.truthful, askTerms: use.askTerms, handsFree: use.handsFree, consentAt: new Date() };
    await db.personalAnswers.upsert({ where: { userId }, create: { userId, data, ...flags }, update: { data, ...flags } });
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
    for (const item of await this.waitingItems(userId, use)) if (await this.release(userId, item)) resumed++;
    return resumed;
  }

  /**
   * Opens forms again that stopped before the app learned to do what stopped them: a question it can settle by now, or a
   * box it could not fill. Only cards from before RULES_AS_OF, so a form that stops again is not opened over and over.
   */
  async retryAfterUpdate(): Promise<number> {
    const items = await this.prisma.inboxItem.findMany({
      where: { status: 'open', createdAt: { lt: RULES_AS_OF }, applicationId: { not: null }, OR: RETRY_REASONS.map((equals) => ({ payload: { path: ['reason'], equals } })) },
      select: { id: true, userId: true, applicationId: true, payload: true },
      take: 500,
    });
    const uses = new Map<string, PersonalUse>();
    let released = 0;
    for (const item of items) {
      const labels = (item.payload as { onlyYou?: string[] } | null)?.onlyYou;
      if (labels) {
        const use = uses.get(item.userId) ?? inEffect((await this.open(item.userId)).use);
        uses.set(item.userId, use);
        if (!labels.length || !labels.every((l) => canSettle(l, use))) continue;
      }
      if (await this.release(item.userId, item, 'The app can do more on forms now, so autopilot can try this one again')) released++;
    }
    return released;
  }

  /** Takes what the saved answers settle out of the questions asked in the Inbox, and releases a form with none left. */
  private async settleQuestions(userId: string): Promise<number> {
    const ctx = await this.context(userId);
    const items = await this.prisma.inboxItem.findMany({
      where: { userId, status: 'open', kind: 'question', applicationId: { not: null } },
      select: { id: true, applicationId: true, payload: true },
    });
    let released = 0;
    for (const item of items) {
      const payload = (item.payload ?? {}) as { questions?: AskedQuestion[] };
      const all = payload.questions ?? [];
      const left = all.filter(
        (q) => !q.personal || answerPersonal({ key: q.key, label: q.label, fieldType: q.fieldType, required: !!q.required, options: q.options }, { ...ctx, jobLocation: q.country ?? null }) === null,
      );
      if (left.length === all.length) continue;
      if (!left.some((q) => q.required)) {
        if (await this.release(userId, item)) released++;
        continue;
      }
      await this.prisma.inboxItem.updateMany({ where: { id: item.id, status: 'open' }, data: { payload: { ...payload, questions: left } as unknown as Prisma.InputJsonValue } });
    }
    return released;
  }

  private async release(userId: string, item: { id: string; applicationId: string | null }, details = 'You saved your answers, so autopilot can try this one again'): Promise<boolean> {
    const moved = await this.prisma.application.updateMany({
      where: { id: item.applicationId!, userId, status: AppStatus.NEEDS_INPUT, submitAttemptedAt: null, archivedAt: null },
      data: { status: AppStatus.MATCHED, stateMachineState: 'IDLE', lastError: null, nextRetryAt: null, needsYouCheckedAt: null },
    });
    if (!moved.count) return false;
    await this.prisma.inboxItem.updateMany({ where: { id: item.id, userId, status: 'open' }, data: { status: 'answered', response: { savedAnswers: true }, resolvedAt: new Date() } });
    await this.prisma.applicationTimeline.create({
      data: { applicationId: item.applicationId!, status: 'USER', details, automated: false },
    });
    return true;
  }
}
