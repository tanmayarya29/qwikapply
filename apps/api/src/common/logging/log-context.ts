import { AsyncLocalStorage } from 'async_hooks';

const store = new AsyncLocalStorage<Record<string, unknown>>();

/** Fields merged into every log line emitted (by any logger) inside `fn`, e.g. { applicationId } for an apply run. */
export function withLogContext<T>(ctx: Record<string, unknown>, fn: () => T): T {
  return store.run({ ...store.getStore(), ...ctx }, fn);
}

/** pino `mixin`: called per log line. */
export const logContextMixin = (): Record<string, unknown> => store.getStore() ?? {};
