'use client';
import { useState } from 'react';
import { X } from 'lucide-react';
import { Input } from '@/components/ui/form';

/** Type a value and press Enter or comma to add it; Backspace on an empty box removes the last one. */
export function ChipInput({
  id,
  values,
  onChange,
  placeholder,
  max = 30,
  'aria-describedby': describedBy,
}: {
  id: string;
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  max?: number;
  'aria-describedby'?: string;
}) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    const have = new Set(values.map((v) => v.toLowerCase()));
    const next = [...values];
    for (const p of parts) if (!have.has(p.toLowerCase()) && next.length < max) { next.push(p); have.add(p.toLowerCase()); }
    onChange(next);
    setText('');
  };
  return (
    <div>
      {values.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label="Added">
          {values.map((v) => (
            <li key={v} className="inline-flex items-center gap-1 rounded-full bg-accent py-1 pl-3 pr-1 text-sm text-accent-foreground">
              {v}
              <button type="button" aria-label={`Remove ${v}`} className="rounded-full p-1 hover:bg-card/60" onClick={() => onChange(values.filter((x) => x !== v))}>
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        value={text}
        placeholder={placeholder}
        aria-describedby={describedBy}
        onChange={(e) => (e.target.value.endsWith(',') ? add(e.target.value) : setText(e.target.value))}
        onBlur={() => add(text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); add(text); }
          else if (e.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
        }}
      />
    </div>
  );
}
