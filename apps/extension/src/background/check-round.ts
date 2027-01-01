/**
 * The checks that wait for the user, one form after another in one tab of their own browser. QwikApply fills each form
 * and presses Submit; the human check is always the user's. Nothing starts without their press, and closing the tab ends it.
 */
import type { CheckRound, Task } from '../shared/types';

const KEY = 'checkRound';

interface Round {
  tabId: number;
  current: { applicationId: string; url: string };
  queue: { applicationId: string; url: string }[];
  sent: number;
}

export interface CheckRoundDeps {
  memory: { get: (key: string) => Promise<Record<string, any>>; set: (v: Record<string, unknown>) => Promise<unknown>; remove: (key: string) => Promise<unknown> };
  tasks: () => Promise<Task[]>;
  openTab: (url: string) => Promise<number>;
  goTo: (tabId: number, url: string) => Promise<unknown>;
  /** Puts the form filler in the tab and starts it. */
  fill: (tabId: number, round: CheckRound) => Promise<unknown>;
  say: (tabId: number, text: string) => Promise<unknown>;
  sleep: (ms: number) => Promise<unknown>;
}

export function createCheckRound(d: CheckRoundDeps) {
  const read = async (): Promise<Round | null> => (await d.memory.get(KEY))[KEY] ?? null;
  const save = (r: Round) => d.memory.set({ [KEY]: r });
  const end = () => d.memory.remove(KEY);

  return {
    async start() {
      const queue = (await d.tasks()).flatMap((t) => (t.checkUrl ? [{ applicationId: t.applicationId, url: t.checkUrl }] : []));
      const first = queue.shift();
      if (!first) throw new Error('No checks are waiting.');
      // Chrome can report the page as loaded before the round is saved, so the address comes second.
      const tabId = await d.openTab('about:blank');
      await save({ tabId, current: first, queue, sent: 0 });
      await d.goTo(tabId, first.url);
      return { total: queue.length + 1 };
    },

    /** Whether this tab belongs to the round. */
    has: async (tabId: number) => (await read())?.tabId === tabId,

    async loaded(tabId: number) {
      const r = await read();
      if (r?.tabId === tabId) await d.fill(tabId, { applicationId: r.current.applicationId, left: r.queue.length });
    },

    /** One form is settled: on to the next, unless it was not the one that is open. */
    async next(tabId: number | undefined, applicationId: string, sent: boolean) {
      const r = await read();
      if (!r || r.tabId !== tabId || r.current.applicationId !== applicationId) return;
      const now = { ...r, sent: r.sent + (sent ? 1 : 0) };
      const following = now.queue.shift();
      if (!following) {
        await end();
        await d.say(r.tabId, `That was the last one. ${now.sent} sent.`);
        return;
      }
      await save({ ...now, current: following });
      if (sent) await d.sleep(1500); // so the user sees that it was sent
      if ((await read())?.current.applicationId === following.applicationId) await d.goTo(r.tabId, following.url);
    },

    async stop(tabId?: number) {
      if (tabId === undefined || (await read())?.tabId === tabId) await end();
    },
  };
}
