'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { keys } from '@/lib/queries';

/** "1:30 PM" today, "Fri, 1:30 PM" on another day. */
export function backAt(at: string | Date, now = new Date()): string {
  const d = new Date(at);
  const sameDay = d.toDateString() === now.toDateString();
  return d.toLocaleString([], { ...(sameDay ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit' });
}

/** Why autopilot is sending nothing by itself when AI has run out for the day. Silent when all is well. */
export function AiWaiting() {
  const q = useQuery({ queryKey: keys.aiStatus, queryFn: api.autopilot.aiStatus, refetchInterval: 5 * 60_000 });
  // A short pause between calls is normal; only a used-up daily limit is worth telling.
  if (!q.data?.availableAt || !q.data.waiting || new Date(q.data.availableAt).getTime() - q.dataUpdatedAt < 10 * 60_000) return null;
  const n = q.data.waiting;
  return (
    <p role="status" className="mt-1 text-sm text-warning">
      Your AI limit is used up until about {backAt(q.data.availableAt)}. {n === 1 ? '1 job is' : `${n} jobs are`} waiting for a score, and autopilot applies by itself only to scored jobs.
    </p>
  );
}
