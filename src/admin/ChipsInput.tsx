import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import { cx } from '../components/ui';

export type Named = { name: string; count: number };
export type NamesInUse = { actors: Named[]; tags: Named[]; studios: Named[] };

let cached: Promise<NamesInUse> | null = null;
let cachedAt = 0;
/** The performers, tags and studios already used on the site (fetched once a minute at most). */
export function useNames(): NamesInUse | null {
  const [names, setNames] = useState<NamesInUse | null>(null);
  useEffect(() => {
    if (!cached || Date.now() - cachedAt > 60_000) {
      cachedAt = Date.now();
      cached = api.get<NamesInUse>('/admin/videos/names').catch(() => ({ actors: [], tags: [], studios: [] }));
    }
    let alive = true;
    cached.then((n) => alive && setNames(n));
    return () => { alive = false; };
  }, []);
  return names;
}
/** Forget the cached names (after an edit added new ones). */
export const refreshNames = () => { cached = null; };

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * A list of short values (tags, names) as removable chips. Type and press Enter or comma to add;
 * suggestions come from what's already used on the site, most used first.
 */
export function ChipsInput({ value, onChange, suggestions = [], placeholder, label, testId, max = 30 }: {
  value: string[];
  onChange: (v: string[]) => void;
  suggestions?: Named[];
  placeholder?: string;
  label: string;
  testId?: string;
  max?: number;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const have = useMemo(() => new Set(value.map(fold)), [value]);

  const matches = useMemo(() => {
    const t = fold(text);
    if (!t) return [];
    const starts: Named[] = [], inside: Named[] = [];
    for (const s of suggestions) {
      const f = fold(s.name);
      if (have.has(f) || f === t) continue;
      if (f.startsWith(t) || f.includes(` ${t}`)) starts.push(s);
      else if (f.includes(t)) inside.push(s);
      if (starts.length >= 8) break;
    }
    return [...starts, ...inside].slice(0, 8);
  }, [text, suggestions, have]);

  const add = (raw: string | string[]) => {
    const next = [...value];
    const seen = new Set(have);
    for (const part of (Array.isArray(raw) ? raw : raw.split(','))) {
      const v = part.replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!v || seen.has(fold(v)) || next.length >= max) continue;
      // Use the spelling already used on the site ("jane doe" → "Jane Doe").
      const known = suggestions.find((s) => fold(s.name) === fold(v));
      next.push(known ? known.name : v);
      seen.add(fold(v));
    }
    onChange(next);
    setText('');
    setHi(0);
  };
  const removeAt = (i: number) => onChange(value.filter((_, j) => j !== i));

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' && matches.length) { e.preventDefault(); setOpen(true); setHi((h) => (h + 1) % matches.length); }
    else if (e.key === 'ArrowUp' && matches.length) { e.preventDefault(); setHi((h) => (h - 1 + matches.length) % matches.length); }
    else if (e.key === 'Enter' || e.key === ',' || (e.key === 'Tab' && text.trim())) {
      if (!text.trim() && e.key !== ',') return;
      e.preventDefault();
      add(open && matches[hi] ? matches[hi].name : text);
    } else if (e.key === 'Backspace' && !text && value.length) removeAt(value.length - 1);
    else if (e.key === 'Escape') setOpen(false);
  };

  return (
    <div className="relative" data-testid={testId}>
      <div
        className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1.5 focus-within:border-brand-500"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((v, i) => (
          <span key={v + i} className="inline-flex items-center gap-1 rounded-full bg-zinc-800 py-0.5 pl-2.5 pr-1 text-xs text-zinc-100" data-testid="chip">
            {v}
            <button type="button" onClick={(e) => { e.stopPropagation(); removeAt(i); }} className="rounded-full p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-white" aria-label={`Remove ${v}`}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => { setText(e.target.value); setOpen(true); setHi(0); }}
          onKeyDown={onKey}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text');
            if (t.includes(',')) { e.preventDefault(); add(t); }
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => { setTimeout(() => setOpen(false), 150); if (text.trim()) add(text); }}
          placeholder={value.length ? '' : placeholder}
          aria-label={label}
          className="min-w-[8rem] flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-zinc-500"
        />
      </div>
      {open && matches.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-40 mt-1 max-h-60 overflow-auto rounded-xl border border-zinc-800 bg-zinc-950 p-1 shadow-2xl" role="listbox">
          {matches.map((m, i) => (
            <li key={m.name}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => add(m.name)}
                className={cx('flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm', i === hi ? 'bg-zinc-800' : 'hover:bg-zinc-900')}
                role="option"
                aria-selected={i === hi}
              >
                {m.name}<span className="text-xs text-zinc-500">{m.count}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
