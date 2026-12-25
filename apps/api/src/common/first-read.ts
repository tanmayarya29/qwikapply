/**
 * Runs an upsert that creates a user's row on first read. Two requests that arrive
 * together on a new account can both try to create it; the slower one gets a unique
 * error (P2002), and by then the row exists, so a second run finds it.
 */
export async function firstRead<T>(upsert: () => PromiseLike<T>): Promise<T> {
  try {
    return await upsert();
  } catch (e) {
    if ((e as { code?: string } | null)?.code !== 'P2002') throw e;
    return upsert();
  }
}
