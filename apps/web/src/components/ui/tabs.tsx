'use client';
import * as React from 'react';
import { cn } from '@/lib/utils';
import { onTabListKeyDown } from './tablist';

export interface TabItem {
  id: string;
  label: string;
  /** Optional count shown as a small tabular pill. */
  count?: number;
  icon?: React.ComponentType<{ className?: string }>;
}

/** DOM ids a Tabs instance uses, so the panel can point back at its tab: <div role="tabpanel" id={tabIds(p, id).panel} aria-labelledby={tabIds(p, id).tab}>. */
export const tabIds = (prefix: string, id: string) => ({ tab: `${prefix}-tab-${id}`, panel: `${prefix}-panel-${id}` });

/**
 * Accessible tab list (automatic activation, arrow/Home/End keys) with optional counts.
 * Renders only the tabs; the caller renders the matching role="tabpanel".
 */
export function Tabs({
  tabs,
  value,
  onChange,
  label,
  idPrefix = 'tabs',
  className,
}: {
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  idPrefix?: string;
  className?: string;
}) {
  const list = React.useRef<HTMLDivElement>(null);
  // On a phone the open tab can sit past the edge, for example when a link leads to it.
  React.useEffect(() => {
    const open = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (list.current && open) list.current.scrollLeft = open.offsetLeft - list.current.offsetLeft - (list.current.clientWidth - open.offsetWidth) / 2;
  }, [value, tabs.length]);
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      onKeyDown={onTabListKeyDown}
      className={cn('flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]', className)}
    >
      {tabs.map(({ id, label: text, count, icon: Icon }) => {
        const selected = id === value;
        const ids = tabIds(idPrefix, id);
        return (
          <button
            key={id}
            type="button"
            role="tab"
            id={ids.tab}
            aria-selected={selected}
            aria-controls={ids.panel}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(id)}
            className={cn(
              '-mb-px inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-medium',
              selected ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="size-4" aria-hidden />}
            {text}
            {count != null && (
              <span
                className={cn(
                  'num rounded-full px-1.5 text-xs leading-5',
                  selected ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground',
                )}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
