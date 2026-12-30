'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import type { AppNotification } from './api';
import { keys } from './queries';

/** The latest step an in-progress application reported (agent:status), keyed by application id. */
export interface LiveStep { status: string; message: string; at: string }
let live: Record<string, LiveStep> = {};
const liveListeners = new Set<() => void>();
const EMPTY: Record<string, LiveStep> = {};
const emitLive = () => liveListeners.forEach((l) => l());

/** Records an agent:status event; a finished run (SUCCESS) is dropped so stale text never lingers. */
export function recordLiveStep(e: { applicationId?: string; status?: string; message?: string; timestamp?: string }) {
  if (!e?.applicationId) return;
  const next = { ...live };
  if (e.status === 'SUCCESS' || e.status === 'FAILED' || e.status === 'NEEDS_INPUT' || e.status === 'PAUSED' || e.status === 'CAPTCHA' || e.status === 'RATE_LIMITED' || e.status === 'SKIPPED') {
    delete next[e.applicationId];
  } else next[e.applicationId] = { status: e.status ?? '', message: e.message ?? '', at: e.timestamp ?? new Date().toISOString() };
  live = next;
  emitLive();
}

/** Current live steps for in-progress applications. */
export function useLiveSteps(): Record<string, LiveStep> {
  return useSyncExternalStore(
    (cb) => { liveListeners.add(cb); return () => { liveListeners.delete(cb); }; },
    () => live,
    () => EMPTY,
  );
}

/**
 * Keeps the app live: opens the socket with the session token (fetched from our own server, held in
 * memory only) and turns server events into cache refreshes and friendly toasts.
 */
export function useRealtime(enabled = true) {
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    let socket: Socket | undefined;
    let cancelled = false;

    const refreshAll = () => {
      qc.invalidateQueries({ queryKey: keys.inbox });
      qc.invalidateQueries({ queryKey: keys.notifications });
      qc.invalidateQueries({ queryKey: keys.applications });
      qc.invalidateQueries({ queryKey: keys.stats });
      qc.invalidateQueries({ queryKey: keys.jobs });
      qc.invalidateQueries({ queryKey: ['insights'] });
      qc.invalidateQueries({ queryKey: keys.team });
      qc.invalidateQueries({ queryKey: keys.autopilot });
    };

    (async () => {
      try {
        const res = await fetch('/api/session/realtime', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const { url, token } = (await res.json()) as { url: string; token: string };
        socket = io(url, { auth: { token }, transports: ['websocket', 'polling'], reconnectionDelayMax: 15_000 });
        socket.on('notification:new', (n: AppNotification) => {
          refreshAll();
          if (n?.title) toast(n.title, { description: n.body ?? undefined });
        });
        socket.on('applicationUpdated', refreshAll);
        socket.on('applicationDeleted', refreshAll);
        socket.on('agent:status', (e: Parameters<typeof recordLiveStep>[0]) => {
          recordLiveStep(e);
          // Status text changes constantly; only the lists need a refresh when a run ends or parks.
          if (e?.status === 'SUCCESS' || e?.status === 'FAILED' || e?.status === 'PAUSED' || e?.status === 'CAPTCHA' || e?.status === 'NEEDS_INPUT' || e?.status === 'RATE_LIMITED' || e?.status === 'SKIPPED') refreshAll();
        });
      } catch {
        /* live updates are a nicety; pages still refresh on focus */
      }
    })();

    return () => {
      cancelled = true;
      socket?.disconnect();
    };
  }, [enabled, qc]);
}
