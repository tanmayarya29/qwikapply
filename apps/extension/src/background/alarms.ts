export interface Alarms {
  get(name: string): Promise<{ periodInMinutes?: number } | undefined>;
  create(name: string, info: { periodInMinutes: number }): unknown;
}

/**
 * A timer that keeps its time. Chrome runs the background script anew each time something wakes it, such as any page
 * loading, and creating an alarm that exists starts its wait over: while the user browses it would never go off.
 */
export async function keepAlarm(alarms: Alarms, name: string, periodInMinutes: number): Promise<void> {
  if ((await alarms.get(name))?.periodInMinutes !== periodInMinutes) await alarms.create(name, { periodInMinutes });
}
