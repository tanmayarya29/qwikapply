import { checkEligibility } from '../shared/eligibility';
import { roleFit } from '../shared/rules';
import type { AnswerResult, FieldDescriptor } from '../shared/types';
import type { SiteFacts, SiteResult } from '../shared/sites';
import { runAutofill } from './autofill';
import { collectFields, hasValue } from './dom';
import { appliedCompanies, appliedNoticeTexts, closeJob, closePopups, findTab, modalShowsApplied, nextPage, questionsWindow, readCards, readOpenJob, savedSearches, sendAnswers, siteWall, type Card, type OpenJob } from './instahyre';

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'all', 'any', 'new', 'job', 'jobs']);
const titleTokens = (roles: string[]) =>
  [...new Set(roles.flatMap((r) => r.toLowerCase().split(/[^a-z0-9]+/)).filter((t) => t.length >= 2 && !STOP_WORDS.has(t)))];

/**
 * Loose title match: passes if exact roleFit matches OR any meaningful word from the user's target roles appears in the title.
 * If the user has no roles configured, passes all titles.
 */
export function looseTitleMatches(title: string, facts: SiteFacts): boolean {
  const roles = facts.profile?.roles ?? [];
  if (!roles.length) return true;
  if (roleFit(title, roles) >= 1) return true;
  const words = new Set(title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  return titleTokens(roles).some((t) => words.has(t));
}

/** Loose experience check: only checks maxYearsRequired when the user set one and enough description text exists. */
export function looseExperienceMatches(title: string, description: string, facts: SiteFacts): boolean {
  if (facts.rules.maxYearsRequired == null) return true;
  const body = description.replace(/^Experience:[^.]+\.\s*/, '').trim();
  if (body.length < 40 && !/^Experience:/i.test(description)) return true;
  return checkEligibility({ title, description }, { ...facts.rules, graduationYears: [] }).eligible;
}

/** Jobs opened in one run, and pages looked at in one list, before it rests. */
export const MAX_OPENED = 25;
const MAX_PAGES = 5;
/** Pages of the list of applications, which Instahyre does not show newest first. */
const MAX_APPLIED_PAGES = 60;
const jobId = (url: string | null) => url?.match(/\/job-(\d+)/)?.[1] ?? null;

export interface Deps {
  facts: SiteFacts;
  seen: string[];
  sleep: (ms: number) => Promise<void>;
  saw: (key: string) => Promise<unknown>;
  jobUrl: () => Promise<string | null>;
  /** The addresses of the jobs in the list, in its order. */
  listed: () => Promise<(string | null)[]>;
  /** Throws when the server refuses this job. */
  start: (job: { url: string; title: string; company: string; location?: string }) => Promise<string>;
  /** Whether another job may start at all. */
  allowed: () => Promise<boolean>;
  submit: (applicationId: string) => Promise<unknown>;
  report: (applicationId: string, result: SiteResult) => Promise<unknown>;
  answers: (fields: FieldDescriptor[]) => Promise<AnswerResult[]>;
  say: (text: string) => void;
}

export type FlowEnd = 'done' | 'empty' | { wall: 'login_wall' | 'captcha' | 'warning'; reported: boolean };

/** Looks through the jobs Instahyre recommends and then the user's saved searches there, and applies to the first that fits. */
export async function workInstahyre(doc: Document, d: Deps): Promise<FlowEnd> {
  let wall: ReturnType<typeof siteWall> = null;
  const until = async <T>(read: () => T | null | undefined | false, tries = 20): Promise<T | null> => {
    for (let i = 0; i < tries; i++) {
      await d.sleep(500);
      wall = siteWall(doc);
      if (wall) return null;
      const got = read();
      if (got) return got;
    }
    return null;
  };
  /** Presses something that changes the list, and waits for the new one. */
  const list = async (press: HTMLElement, settleMs = 0): Promise<Card[]> => {
    const beforeCards = readCards(doc);
    const before = beforeCards.map((c) => c.key).join('|');
    press.click();
    if (settleMs > 0) await d.sleep(settleMs);
    const changed = await until(() => {
      const cards = readCards(doc);
      return cards.length > 0 && cards.map((c) => c.key).join('|') !== before && cards;
    });
    if (changed) return changed;
    // If the tab was already showing openable jobs, keep them instead of dropping them as empty.
    const now = readCards(doc);
    return now.some((c) => c.open) ? now : [];
  };

  d.say('Looking at what you already applied to…');
  // It opens on the jobs already applied to. An account without any shows none.
  const applied = (await until(() => readCards(doc).some((c) => c.applied) && readCards(doc), 16)) ?? [];
  if (wall) return { wall, reported: false };
  const mine = (d.facts.unfinished ?? []).filter((u) => u.site === 'instahyre');
  const unsure = new Map(mine.filter((u) => u.pressed).flatMap((u) => (jobId(u.url) ? [[jobId(u.url)!, u.applicationId] as const] : [])));
  if (unsure.size && applied.length) {
    d.say('Checking earlier applications in your list on Instahyre…');
    const total = Number(findTab(doc, /^applied jobs/i)?.textContent?.replace(/\D/g, '') || NaN);
    let cards = applied;
    let read = 0;
    for (let page = 0; page < MAX_APPLIED_PAGES && cards.length; page++) {
      const urls = await d.listed();
      read += urls.length;
      for (const url of urls) {
        const id = jobId(url);
        const app = id && unsure.get(id);
        if (!app) continue;
        unsure.delete(id);
        await d.report(app, { outcome: 'submitted' });
      }
      const next = unsure.size ? nextPage(doc) : null;
      if (!next) {
        // The whole list was read and these are not in it.
        if (read >= total) for (const app of unsure.values()) await d.report(app, { outcome: 'stopped', reason: 'not_sent' });
        break;
      }
      cards = await list(next, 1000);
      if (wall) return { wall, reported: false };
    }
  }
  // Nothing went out for these, so they may be opened once more.
  const again = new Set(mine.filter((u) => !u.pressed).map((u) => `${u.company} - ${u.title}`));
  const skip = { seen: new Set(d.seen.filter((k) => !again.has(k))), companies: appliedCompanies(applied) };
  let opened = 0;

  /** null: nothing here, go on with the next list. */
  const look = async (cards: Card[], recommended: boolean): Promise<FlowEnd | null> => {
    for (let page = 0; ; page++) {
      const candidates = cards.filter((c) => c.open && !skip.seen.has(c.key) && !skip.companies.has(c.company.trim().toLowerCase()) && looseTitleMatches(c.title, d.facts));
      for (const key of candidates.map((c) => c.key)) {
        if (opened >= MAX_OPENED) return 'empty';
        // Clear any leftover popup/dialog before opening the next job card, waiting 1s between pops.
        for (let k = 0; k < 4 && !questionsWindow(doc) && closePopups(doc); k++) await d.sleep(1000);
        // Read again: the page may have drawn its list anew since.
        const card = readCards(doc).find((c) => c.key === key);
        if (!card?.open) continue;
        opened++;
        d.say(`Opening ${card.title} at ${card.company}…`);
        card.open.scrollIntoView?.({ block: 'center' });
        card.open.click();
        await d.sleep(1500);
        // Wait for the modal AND its Apply button to render (don't reject minor title/company suffix differences).
        const cardComp = card.company.trim().toLowerCase();
        const firstComp = cardComp.split(/\s+/).find((w) => w.length > 3 && !STOP_WORDS.has(w));
        const companyMatches = (jCompRaw: string) => {
          const jComp = jCompRaw.trim().toLowerCase();
          if (!jComp || !cardComp) return false;
          if (jComp === cardComp || jComp.includes(cardComp) || cardComp.includes(jComp)) return true;
          return !!firstComp && jComp.includes(firstComp);
        };
        const job = await until(() => {
          const j = readOpenJob(doc, { title: card.title });
          if (!j || !j.apply) return null;
          return companyMatches(j.company) ? j : null;
        }, 14);
        if (wall) return { wall, reported: false };
        if (!job) {
          d.say(`No job modal with Apply button opened for ${card.title} at ${card.company}; skipping…`);
          await d.sleep(800);
        } else if (!job.apply) {
          d.say(`No in-site Apply button on ${card.title} at ${card.company}; skipping…`);
        } else if (!looseTitleMatches(job.title, d.facts)) {
          d.say(`Skipped ${job.title} at ${job.company} (title outside target roles)…`);
        } else if (!looseExperienceMatches(job.title, job.text, d.facts)) {
          d.say(`Skipped ${job.title} at ${job.company} (experience above limit)…`);
        } else {
          const end = await apply(card, job);
          if (end) return end;
        }
        skip.seen.add(key);
        await d.saw(key);
        for (let k = 0; k < 4 && closePopups(doc); k++) await d.sleep(1000);
        await until(() => !readOpenJob(doc, { title: card.title, company: card.company }), 6);
        if (wall) return { wall, reported: false };
      }
      const next = page + 1 < MAX_PAGES ? nextPage(doc) : null;
      if (!next) return null;
      d.say(recommended ? 'Checking next page of recommended jobs…' : 'Moving to next page…');
      cards = await list(next, 3000);
      if (wall) return { wall, reported: false };
      if (!cards.length) return null;
    }
  };

  /** null: this job is not for them after all. */
  const apply = async (card: Card, job: OpenJob): Promise<FlowEnd | null> => {
    let url = await d.jobUrl();
    if (!url) {
      await d.sleep(500);
      url = await d.jobUrl();
    }
    if (!url) {
      d.say(`Could not read job link for ${job.title} at ${job.company}; skipping…`);
      await d.sleep(1000);
      return null;
    }
    let id: string;
    try {
      id = await d.start({ url, title: job.title, company: job.company, ...(job.location ? { location: job.location } : {}) });
    } catch {
      return (await d.allowed()) ? null : 'done';
    }
    d.say(`Applying to ${job.title} at ${job.company}…`);
    // Check live button inside the active modal before claiming submit, and re-query AFTER async round-trips in case AngularJS re-rendered it.
    const preBtn = readOpenJob(doc, { title: card.title, company: card.company })?.apply ?? null;
    if (!preBtn || !preBtn.isConnected) {
      await d.saw(card.key);
      await d.report(id, { outcome: 'stopped', reason: 'form_changed' });
      return 'done';
    }
    await d.submit(id); // recorded before the press, so it is never pressed twice
    await d.saw(card.key);
    const liveBtn = readOpenJob(doc, { title: card.title, company: card.company })?.apply ?? (preBtn.isConnected ? preBtn : null);
    if (!liveBtn) {
      await d.report(id, { outcome: 'stopped', reason: 'form_changed' });
      return 'done';
    }
    const priorNotices = appliedNoticeTexts(doc);
    liveBtn.scrollIntoView?.({ block: 'center' });
    liveBtn.focus?.();
    liveBtn.click();
    await d.sleep(2000);
    let confirmedInModal = modalShowsApplied(doc, priorNotices);
    const step = confirmedInModal
      ? { applied: true as const }
      : await until<{ asked: HTMLElement } | { applied: true }>(() => {
          const q = questionsWindow(doc);
          if (q) return { asked: q };
          if (modalShowsApplied(doc, priorNotices)) return { applied: true };
          return false;
        }, 6);
    if (wall) {
      await d.report(id, { outcome: 'stopped', reason: wall });
      return { wall, reported: true };
    }
    if (step && 'applied' in step) confirmedInModal = true;
    const asked = step && 'asked' in step ? step.asked : null;
    if (modalShowsApplied(doc, priorNotices)) confirmedInModal = true;
    if (asked) {
      await runAutofill(asked, { seen: new WeakSet(), groupChoices: true, url, fetchAnswers: (_u, fields) => d.answers(fields) });
      const fields = collectFields(asked, { groupChoices: true });
      const open = fields.filter((t) => !t.elements.some((e) => ((e as HTMLInputElement).type === 'radio' || (e as HTMLInputElement).type === 'checkbox' ? (e as HTMLInputElement).checked : hasValue(e))));
      const send = open.length ? null : sendAnswers(asked);
      if (!send) {
        // Nothing was sent: Instahyre waits for these answers first.
        await d.report(id, { outcome: 'stopped', reason: open.length ? 'question_unanswered' : 'form_changed', questions: open.map((t) => t.descriptor) });
        return 'done';
      }
      send.click();
      await d.sleep(1500);
      await until(() => !questionsWindow(doc) || modalShowsApplied(doc, priorNotices), 10);
      if (modalShowsApplied(doc, priorNotices)) confirmedInModal = true;
    }
    if (!wall) {
      if (!confirmedInModal && modalShowsApplied(doc, priorNotices)) confirmedInModal = true;
      // Close any stacked post-apply confirmation/upsell popouts, waiting 1s between each.
      if (!questionsWindow(doc)) for (let k = 0; k < 4 && closePopups(doc); k++) await d.sleep(1000);
      const sent = confirmedInModal ? true : await confirm(card.key, priorNotices);
      await d.report(id, sent ? { outcome: 'submitted' } : { outcome: 'stopped', reason: wall ?? 'unconfirmed' });
    }
    else await d.report(id, { outcome: 'stopped', reason: wall });
    return wall ? { wall, reported: true } : 'done';
  };

  /** Instahyre's own list of applications says whether it went out (case-insensitive match). */
  const confirm = async (key: string, priorNotices?: ReadonlySet<string>): Promise<boolean> => {
    const normStr = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    const keyLower = normStr(key);
    const cut = keyLower.indexOf(' - ');
    const cardComp = cut >= 1 ? keyLower.slice(0, cut).trim() : '';
    const cardTitle = cut >= 1 ? keyLower.slice(cut + 3).trim() : '';
    const matchesCard = (c: Card) => {
      if (!c.applied) return false;
      if (normStr(c.key) === keyLower) return true;
      if (!cardComp || !cardTitle) return false;
      const cc = normStr(c.company);
      const ct = normStr(c.title);
      return (cc === cardComp || cc.includes(cardComp) || cardComp.includes(cc)) && (ct === cardTitle || ct.includes(cardTitle) || cardTitle.includes(ct));
    };
    for (let i = 0; i < 3 && !wall; i++) {
      if (modalShowsApplied(doc, priorNotices)) return true;
      closeJob(doc);
      await until(() => !readOpenJob(doc), 4);
      // From another list, as pressing the open one again does not read it anew.
      if (i) {
        findTab(doc, /^recommended jobs/i)?.click();
        await d.sleep(1000);
      }
      const appliedTab = findTab(doc, /^applied jobs/i);
      if (!appliedTab) continue;
      appliedTab.click();
      await d.sleep(800);
      if (await until(() => readCards(doc).some(matchesCard), 16)) return true;
      // The newest application is not always on the first page.
      for (let page = 0; i === 2 && page < MAX_APPLIED_PAGES && !wall; page++) {
        const next = nextPage(doc);
        if (!next) break;
        const cards = await list(next, 1000);
        if (cards.some(matchesCard)) return true;
        if (!cards.length) break;
      }
    }
    return false;
  };

  d.say('Checking Recommended jobs…');
  const recommended = await until(() => findTab(doc, /^recommended jobs/i), 24);
  if (!recommended) return wall ? { wall, reported: false } : 'empty';
  const recCards = await list(recommended);
  d.say(recCards.length ? `Checking ${recCards.length} recommended jobs…` : 'No recommended jobs shown; checking saved searches…');
  const first = await look(recCards, true);
  if (first) return first;
  if (wall) return { wall, reported: false };
  const done = new Set<string>();
  for (;;) {
    const search = savedSearches(doc).find((s) => !done.has(s.name));
    if (!search) break;
    done.add(search.name);
    d.say(`Checking saved search: ${search.name || 'next'}…`);
    const end = await look(await list(search.el), false);
    if (end) return end;
    if (wall) return { wall, reported: false };
  }
  return 'empty';
}
