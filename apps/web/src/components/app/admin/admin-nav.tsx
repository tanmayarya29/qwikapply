'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/admin', label: 'Overview' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/ai', label: 'AI routing' },
  { href: '/admin/audit', label: 'Audit log' },
];

export function AdminNav() {
  const path = usePathname();
  return (
    <nav aria-label="Admin" className="-mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-border pb-2">
      {TABS.map((t) => {
        const active = t.href === '/admin' ? path === '/admin' : path.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? 'page' : undefined}
            className={cn('shrink-0 rounded-lg px-3 py-2 text-sm font-medium hover:bg-muted', active && 'bg-accent text-accent-foreground')}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
