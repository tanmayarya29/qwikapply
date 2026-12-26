'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Bot, Briefcase, Building2, Cpu, Globe, Home, Inbox, KanbanSquare, Landmark, LogOut, Network, Plug, Settings, ShieldCheck, User, Users } from 'lucide-react';
import { api } from '@/lib/api';
import { keys, useInboxCounts } from '@/lib/queries';
import { useRealtime } from '@/lib/realtime';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/card';
import { ThemeToggle } from './theme-toggle';
import { TermsGate } from './terms-gate';
import { useAutoSetup } from './auto-setup';

const NAV = [
  { href: '/', label: 'Home', icon: Home },
  { href: '/agents', label: 'Agents', icon: Bot },
  { href: '/jobs', label: 'Jobs', icon: Briefcase },
  { href: '/gov-jobs', label: 'Government jobs', icon: Landmark },
  { href: '/applications', label: 'Applications', icon: KanbanSquare },
  { href: '/inbox', label: 'Inbox', icon: Inbox },
  { href: '/linkedin', label: 'LinkedIn', icon: Network },
  { href: '/job-sites', label: 'Job sites', icon: Globe },
  { href: '/outreach', label: 'Referrals', icon: Users },
  { href: '/companies', label: 'Companies', icon: Building2 },
  { href: '/insights', label: 'Insights', icon: BarChart3 },
  { href: '/profile', label: 'Profile', icon: User },
  { href: '/connections', label: 'Connections', icon: Plug },
  { href: '/settings', label: 'Settings', icon: Settings },
];

/** The bottom bar on phones has room for six. Referrals is reached from the LinkedIn page there. */
const PHONE_BAR = ['/', '/jobs', '/applications', '/inbox', '/linkedin', '/profile'];

/** Sidebar grouping. */
const GROUPS: { label: string; hrefs: string[] }[] = [
  { label: 'Workspace', hrefs: ['/', '/agents', '/jobs', '/gov-jobs', '/applications', '/inbox', '/linkedin', '/job-sites', '/outreach', '/companies'] },
  { label: 'Insight', hrefs: ['/insights'] },
  { label: 'Account', hrefs: ['/profile', '/connections', '/models', '/settings', '/admin'] },
];

/**
 * Slots in the top bar. Feature pages render <PageActions> (right side: buttons, filters) and
 * <LiveActivitySlot> (left side: a live status, running-now counter, sync indicator) anywhere inside the shell;
 * the content is portalled into the bar. On phones both appear in a strip under the header.
 */
interface Slots {
  actions: HTMLElement[];
  live: HTMLElement[];
  register: (delta: number) => () => void;
}
const SlotsContext = createContext<Slots>({ actions: [], live: [], register: () => () => {} });

function SlotPortal({ kind, children }: { kind: 'actions' | 'live'; children: React.ReactNode }) {
  const slots = useContext(SlotsContext);
  const { register } = slots;
  useEffect(() => register(1), [register]);
  return <>{slots[kind].map((el, i) => createPortal(children, el, `${kind}-${i}`))}</>;
}

/** Page-level actions shown in the top bar (right). */
export function PageActions({ children }: { children: React.ReactNode }) {
  return <SlotPortal kind="actions">{children}</SlotPortal>;
}

/** Empty slot in the top bar (left) for live activity: what is running now, last sync, etc. Pages fill it. */
export function LiveActivitySlot({ children }: { children?: React.ReactNode }) {
  return <SlotPortal kind="live">{children}</SlotPortal>;
}

/** A pulsing dot + label for use inside LiveActivitySlot. Static when the user prefers reduced motion. */
export function LiveDot({ label, className }: { label: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-xs font-medium text-muted-foreground', className)}>
      <span aria-hidden className="size-2 rounded-full bg-success-solid text-success-solid motion-safe:animate-[qa-live-pulse_2s_ease-out_infinite]" />
      {label}
    </span>
  );
}

const ADMIN_NAV = [
  { href: '/models', label: 'AI models', icon: Cpu },
  { href: '/admin', label: 'Admin', icon: ShieldCheck },
];

const isActive = (path: string, href: string) => (href === '/' ? path === '/' : path.startsWith(href));

function Badge({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="num ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-danger-solid px-1.5 text-xs font-bold text-primary-foreground max-lg:absolute max-lg:right-1 max-lg:top-1 max-lg:ml-0 max-lg:min-w-4 max-lg:px-1 max-lg:text-[10px]">
      <span aria-hidden>{n > 99 ? '99+' : n}</span>
      <span className="sr-only">{n} waiting</span>
    </span>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const counts = useInboxCounts();
  const inbox = counts.data?.total ?? 0;
  useRealtime();

  // First-time users (no resume and no followed companies) start in the setup wizard.
  const setup = useQuery({
    queryKey: ['setup-check'],
    queryFn: async () => {
      const [resumes, follows] = await Promise.all([api.resumes.list(), api.discovery.follows()]);
      return resumes.length === 0 && follows.length === 0;
    },
    staleTime: Infinity,
  });
  useEffect(() => {
    let skipped = false;
    try {
      skipped = localStorage.getItem('qa-onboarding-skipped') === '1';
    } catch {
      /* ignore */
    }
    if (setup.data && !skipped) router.replace('/onboarding');
  }, [setup.data, router]);

  // Settings the resume already answers are filled for the user, once per account.
  useAutoSetup();

  const me = useQuery({ queryKey: keys.me, queryFn: api.me, staleTime: 60_000 });

  const nav = me.data?.role === 'admin' ? [...NAV, ...ADMIN_NAV] : NAV;
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const [liveEl, setLiveEl] = useState<HTMLElement | null>(null);
  const [used, setUsed] = useState(0);
  const register = useCallback((d: number) => {
    setUsed((n) => n + d);
    return () => setUsed((n) => n - d);
  }, []);
  const slots: Slots = { actions: actionsEl ? [actionsEl] : [], live: liveEl ? [liveEl] : [], register };

  async function signOut() {
    await fetch('/api/session', { method: 'DELETE' });
    window.location.assign('/login');
  }

  const iconBtn = 'flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground';

  return (
    <SlotsContext.Provider value={slots}>
      <div className="min-h-dvh md:grid md:grid-cols-[4rem_1fr] lg:grid-cols-[14.5rem_1fr]">
        <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-surface px-2 py-3 md:flex lg:px-3">
          <div className="mb-4 flex items-center gap-2 px-1.5 lg:px-2">
            <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">Q</span>
            <span className="hidden text-base font-semibold tracking-tight lg:inline">QwikApply</span>
            <span className="sr-only lg:hidden">QwikApply</span>
          </div>
          <nav aria-label="Main" className="flex flex-1 flex-col gap-4 overflow-y-auto">
            {GROUPS.map((g) => {
              const items = nav.filter((n) => g.hrefs.includes(n.href));
              if (!items.length) return null;
              return (
                <div key={g.label} className="flex flex-col gap-0.5">
                  <p className="mb-1 hidden px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground lg:block">{g.label}</p>
                  <div className="mx-2 mb-1 border-t border-border lg:hidden" aria-hidden />
                  {items.map(({ href, label, icon: Icon }) => {
                    const active = isActive(path, href);
                    return (
                      <Link
                        key={href}
                        href={href}
                        title={label}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex min-h-9 items-center justify-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground lg:justify-start',
                          active && 'bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground',
                        )}
                      >
                        {active && <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-primary" />}
                        <Icon className="size-[18px] shrink-0" aria-hidden />
                        <span className="sr-only lg:not-sr-only">{label}</span>
                        {href === '/inbox' && <Badge n={inbox} />}
                      </Link>
                    );
                  })}
                </div>
              );
            })}
          </nav>
          <div className="flex flex-col items-center gap-1 border-t border-border pt-3 lg:flex-row lg:justify-between">
            <div className="hidden min-w-0 flex-1 px-1 text-xs text-muted-foreground lg:block">
              {me.data ? <span className="block truncate">{me.data.email}</span> : <Skeleton className="h-4 w-28" />}
            </div>
            <ThemeToggle />
            <button onClick={signOut} aria-label="Sign out" title="Sign out" className={iconBtn}>
              <LogOut className="size-[18px]" />
            </button>
          </div>
        </aside>

        <div className="min-w-0 pb-24 md:pb-0">
          <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-2 md:hidden">
            <span className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <span aria-hidden className="flex size-7 items-center justify-center rounded-lg bg-primary text-xs font-bold text-primary-foreground">Q</span>
              QwikApply
            </span>
            <div className="flex items-center">
              {me.data?.role === 'admin' && (
                <Link href="/admin" aria-label="Admin" className="rounded-lg p-2 hover:bg-muted">
                  <ShieldCheck className="size-5" />
                </Link>
              )}
              <Link href="/connections" aria-label="Connections" className="rounded-lg p-2 hover:bg-muted">
                <Plug className="size-5" />
              </Link>
              <Link href="/settings" aria-label="Settings" className="rounded-lg p-2 hover:bg-muted">
                <Settings className="size-5" />
              </Link>
              <ThemeToggle />
              <button onClick={signOut} aria-label="Sign out" className="rounded-lg p-2 hover:bg-muted">
                <LogOut className="size-5" />
              </button>
            </div>
          </header>
          {/* Top bar slots (sticky strip under the header on phones). Hidden entirely when no page has filled them. */}
          <div
            className={cn(
              'sticky top-0 z-20 items-center justify-between gap-3 border-b border-border bg-background/85 px-4 py-2 backdrop-blur md:px-8',
              used > 0 ? 'flex' : 'hidden',
            )}
          >
            <div ref={setLiveEl} className="flex min-w-0 items-center gap-3 empty:hidden" data-slot="live-activity" />
            <div ref={setActionsEl} className="ml-auto flex flex-wrap items-center justify-end gap-2" data-slot="page-actions" />
          </div>
          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl px-4 py-5 md:px-8 md:py-7">
            {children}
          </main>
        </div>

        <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
          {NAV.filter((n) => PHONE_BAR.includes(n.href)).map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={isActive(path, href) ? 'page' : undefined}
              className={cn(
                'relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted-foreground',
                isActive(path, href) && 'text-primary',
              )}
            >
              {isActive(path, href) && <span aria-hidden className="absolute inset-x-6 top-0 h-0.5 rounded-full bg-primary" />}
              <Icon className="size-5" aria-hidden />
              {label === 'Applications' ? 'Applied' : label}
              {href === '/inbox' && inbox > 0 && (
                <span className="num absolute right-[22%] top-1.5 rounded-full bg-danger-solid px-1.5 text-[11px] font-bold text-primary-foreground">
                  <span aria-hidden>{inbox > 99 ? '99+' : inbox}</span>
                  <span className="sr-only">{inbox} waiting</span>
                </span>
              )}
            </Link>
          ))}
        </nav>
        <TermsGate me={me.data} />
      </div>
    </SlotsContext.Provider>
  );
}
