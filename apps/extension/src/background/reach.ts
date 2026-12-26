/** The app runs on the user's own computer and is gone for a moment when it restarts. */
export const NOT_ANSWERING = 'QwikApply on your computer is not answering. Check that it is running, then try again.';

/** Asking twice does no harm here: these only read, or start or record what is already started. Never what sends an application. */
const REPEATABLE_POSTS = /^\/extension\/(?:answers|linkedin\/job|easy-apply\/start|easy-apply\/[^/]+\/result)$/;
export const mayRepeat = (method: string, path: string): boolean => method === 'GET' || (method === 'POST' && REPEATABLE_POSTS.test(path));

/** Tries again while nothing answers, for up to about 25 seconds. An answer, also a refusal, is final. */
export async function reach<T>(ask: () => Promise<T>, repeat: boolean, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await ask();
    } catch (e) {
      if (!(e instanceof TypeError)) throw e; // fetch throws this one when there was no answer
      if (!repeat || i >= 10) throw new Error(NOT_ANSWERING);
      await sleep(2500);
    }
  }
}
