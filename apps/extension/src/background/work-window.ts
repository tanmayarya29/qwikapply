/**
 * Scan lanes and Easy Apply runs work in a small window of their own. A background tab (`active: false`) is hidden, and
 * Chrome does not run requestAnimationFrame / IntersectionObserver in hidden tabs and throttles their timers, so
 * LinkedIn's virtualised job list never fills. A window's only tab is active and visible even when the window is not
 * focused. chrome.windows needs no manifest permission for create / remove / getAll.
 */
export const WORK_WINDOWS_KEY = 'workWindows';
const WORK_WINDOW_IDS_KEY = 'workWindowIds';
const WORK_W = 1024;
const WORK_H = 768;
const CASCADE_PX = 40;
const CASCADE_SLOTS = 8;

/** Where the nth open work window goes: a 40 px diagonal cascade that wraps after a few. */
export function cascadePosition(openCount: number): { left: number; top: number } {
  const k = Math.max(0, openCount) % CASCADE_SLOTS;
  return { left: 40 + k * CASCADE_PX, top: 40 + k * CASCADE_PX };
}

/** Own-window mode is on unless the user turned it off in the popup (default on). */
export async function workWindowsOn(): Promise<boolean> {
  const v = (await chrome.storage.local.get(WORK_WINDOWS_KEY))[WORK_WINDOWS_KEY];
  return v !== false;
}

async function openWindowIds(): Promise<number[]> {
  const stored = ((await chrome.storage.local.get(WORK_WINDOW_IDS_KEY))[WORK_WINDOW_IDS_KEY] as number[] | undefined) ?? [];
  try {
    const live = new Set<number>(((await chrome.windows.getAll()) as { id?: number }[]).map((w) => w.id as number));
    return stored.filter((id) => live.has(id));
  } catch {
    return stored;
  }
}

export interface WorkTab {
  tabId: number;
  /** Set only when the tab lives in a window made for it (so closing the window is right); undefined for a plain background tab. */
  windowId?: number;
}

/** Opens `url` in a new unfocused normal window (or, with the setting off, a background tab as before). */
export async function openWorkTab(url: string): Promise<WorkTab> {
  if (await workWindowsOn()) {
    try {
      const open = await openWindowIds();
      const { left, top } = cascadePosition(open.length);
      const win = await chrome.windows.create({ url, focused: false, type: 'normal', state: 'normal', width: WORK_W, height: WORK_H, left, top });
      const tabId = win?.tabs?.[0]?.id;
      if (win?.id != null && tabId != null) {
        await chrome.storage.local.set({ [WORK_WINDOW_IDS_KEY]: [...open, win.id] });
        return { tabId, windowId: win.id };
      }
      if (win?.id != null) await chrome.windows.remove(win.id).catch(() => undefined);
    } catch {
      /* no window support here: fall back to a background tab */
    }
  }
  const tab = await chrome.tabs.create({ url, active: false });
  return { tabId: tab.id as number };
}

/** Closes a work tab: its whole window when it has one (so no empty window is left), else just the tab. */
export async function closeWorkTab(tabId: number | null | undefined, windowId?: number | null): Promise<void> {
  if (windowId != null) {
    await chrome.windows.remove(windowId).catch(() => undefined);
    try {
      const ids = ((await chrome.storage.local.get(WORK_WINDOW_IDS_KEY))[WORK_WINDOW_IDS_KEY] as number[] | undefined) ?? [];
      await chrome.storage.local.set({ [WORK_WINDOW_IDS_KEY]: ids.filter((id) => id !== windowId) });
    } catch {
      /* the list is pruned against live windows on the next open anyway */
    }
    return;
  }
  if (tabId != null) await chrome.tabs.remove(tabId).catch(() => undefined);
}
