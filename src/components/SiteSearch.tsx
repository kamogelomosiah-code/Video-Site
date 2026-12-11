import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Hash, LayoutGrid, Search, X, UserRound } from 'lucide-react';
import type { PublicVideo } from '../../shared/types';
import { api } from '../lib/api';
import { useDebounced } from '../lib/utils';
import { actorPath, categoryPath, tagPath, videoPath } from '../../shared/seo';
import { Thumb } from './Media';
import { cx } from './ui';

type Suggest = { videos: PublicVideo[]; tags: { tag: string; count: number }[]; categories: { slug: string; name: string }[]; actors?: { slug: string; name: string; count: number }[] };
type Option = { key: string; to: string; kind: 'search' | 'video' | 'tag' | 'category' | 'actor'; label: string; video?: PublicVideo; extra?: string };
type Browse = {
  categories: { slug: string; name: string; count?: number }[];
  actors: { slug: string; name: string; count: number; cover?: string; coverFocus?: any }[];
};

/** Loaded once per visit: the categories and performers the search offers before anything is typed. */
let browseLoad: Promise<Browse> | null = null;
const loadBrowse = () => {
  browseLoad ||= Promise.all([
    api.get<Browse['categories']>('/categories'),
    api.get<{ items: Browse['actors'] }>('/actors?limit=16'),
  ])
    .then(([categories, a]) => ({ categories, actors: a.items }))
    .catch((e) => { browseLoad = null; throw e; });
  return browseLoad;
};

/** Categories and performers, to browse from the search (shown when it's open and empty). */
function BrowsePanel({ onPick }: { onPick: () => void }) {
  const [data, setData] = useState<Browse | null>(null);
  useEffect(() => {
    let alive = true;
    loadBrowse().then((d) => alive && setData(d)).catch(() => {});
    return () => { alive = false; };
  }, []);
  return (
    <div className="p-3 sm:p-4" data-testid="search-browse">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Categories</p>
      <div className="flex flex-wrap gap-2">
        {data
          ? data.categories.map((c) => (
            <Link key={c.slug} to={categoryPath(c.slug)} onClick={onPick} className="ripple inline-flex h-11 items-center gap-1.5 rounded-xl border border-zinc-800 px-3.5 text-sm text-zinc-200 hover:bg-white/[.05]">
              {c.name}
              {!!c.count && <span className="text-xs text-zinc-500">{c.count}</span>}
            </Link>
          ))
          : Array.from({ length: 6 }, (_, i) => <span key={i} className="skeleton h-11 w-24 rounded-xl" />)}
      </div>
      {!!data?.actors.length && (
        <>
          <p className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-zinc-500">Performers</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {data.actors.slice(0, 12).map((a) => (
              <Link key={a.slug} to={actorPath(a.name)} onClick={onPick} className="on-media ripple group relative block aspect-[4/3] overflow-hidden rounded-xl bg-zinc-900">
                {a.cover && <Thumb src={a.cover} focus={a.coverFocus} alt="" className="absolute inset-0 h-full w-full transition-transform duration-500 ease-emphasized group-hover:scale-105" />}
                <span className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-transparent" />
                <span className="absolute inset-x-0 bottom-0 p-2">
                  <span className="block truncate text-xs font-bold">{a.name}</span>
                  <span className="text-[10px] text-zinc-300">{a.count} video{a.count === 1 ? '' : 's'}</span>
                </span>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The site search. Closed, it is just the search field. Open (tapped, focused or autofocused), the search
 * takes the whole page: a full-screen layer with the field at the top, a Cancel button, the categories and
 * performers to browse, and as you type, suggestions for videos, tags and categories. Enter (or the button)
 * shows every result. Works with the keyboard (↑ ↓ Enter Esc) and with touch.
 */
export default function SiteSearch({ variant = 'header', autoFocus, onDone }: { variant?: 'header' | 'hero'; autoFocus?: boolean; onDone?: () => void }) {
  const nav = useNavigate();
  const loc = useLocation();
  const listId = useId();
  const [q, setQ] = useState(() => new URLSearchParams(loc.search).get('q') || '');
  const [open, setOpen] = useState(!!autoFocus); // the phone's search opens already showing the browse panel
  const [active, setActive] = useState(-1);
  const [data, setData] = useState<Suggest | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const typed = useDebounced(q.trim(), 180);

  // Keep the field in step with the address (?q=…), e.g. after Back.
  useEffect(() => setQ(new URLSearchParams(loc.search).get('q') || ''), [loc.search]);
  useEffect(() => {
    if (typed.length < 2) return setData(null);
    let alive = true;
    api.get<Suggest>(`/search/suggest?q=${encodeURIComponent(typed)}`).then((r) => alive && setData(r)).catch(() => {});
    return () => { alive = false; };
  }, [typed]);
  // Opening moves the field into the full-page layer (a new element), so put the keyboard focus back in it.
  useLayoutEffect(() => { if (open) input.current?.focus(); }, [open]);
  // While the search covers the page, the page behind it doesn't scroll.
  useEffect(() => {
    if (!open) return;
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = was; };
  }, [open]);

  const options: Option[] = [];
  if (q.trim()) options.push({ key: 's', to: `/search?q=${encodeURIComponent(q.trim())}`, kind: 'search', label: `Search for “${q.trim()}”` });
  if (data && q.trim().length >= 2) {
    // Performers and categories first: they lead to whole lists of videos.
    (data.actors || []).forEach((a) => options.push({ key: `a${a.slug}`, to: `/actor/${a.slug}`, kind: 'actor', label: a.name, extra: `Performer · ${a.count} video${a.count === 1 ? '' : 's'}` }));
    data.videos.forEach((v) => options.push({ key: `v${v.id}`, to: videoPath(v), kind: 'video', label: v.title, video: v }));
    data.tags.forEach((t) => options.push({ key: `t${t.tag}`, to: tagPath(t.tag), kind: 'tag', label: `#${t.tag}`, extra: `${t.count} video${t.count === 1 ? '' : 's'}` }));
    data.categories.forEach((c) => options.push({ key: `c${c.slug}`, to: categoryPath(c.slug), kind: 'category', label: c.name, extra: 'Category' }));
  }
  const show = open && q.trim().length >= 2 && options.length > 1;

  const close = () => {
    setOpen(false);
    setActive(-1);
    onDone?.();
  };
  const go = (to: string) => {
    setOpen(false);
    setActive(-1);
    input.current?.blur();
    nav(to);
    onDone?.();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (show && active >= 0 && options[active]) return go(options[active].to);
    go(q.trim() ? `/search?q=${encodeURIComponent(q.trim())}` : '/');
  };

  const hero = variant === 'hero';
  const form = (
    <form onSubmit={submit} role="search" className="relative">
      <Search className={cx('pointer-events-none absolute top-1/2 -translate-y-1/2 text-zinc-500', hero ? 'left-4 h-5 w-5' : 'left-3.5 h-4 w-4')} />
      <input
        ref={input}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && show) { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
          else if (e.key === 'ArrowUp' && show) { e.preventDefault(); setActive((a) => Math.max(-1, a - 1)); }
          else if (e.key === 'Escape') close();
        }}
        placeholder="Search videos…"
        aria-label="Search the site"
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show && active >= 0 ? `${listId}-${active}` : undefined}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoFocus={autoFocus}
        className={cx(
          'w-full rounded-full border bg-zinc-900 text-white placeholder:text-zinc-500 transition-colors duration-200 ease-standard focus:border-brand-500/70 focus:outline-none [&::-webkit-search-cancel-button]:hidden',
          hero ? 'h-12 border-zinc-800 pl-12 pr-24 text-base focus:ring-2 focus:ring-brand-500/25' : 'h-11 border-transparent pl-10 pr-20 text-sm hover:bg-zinc-800/80',
        )}
      />
      {q && (
        <button type="button" onClick={() => { setQ(''); setData(null); input.current?.focus(); }} aria-label="Clear search" className={cx('ripple absolute top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-zinc-400 hover:text-white sm:h-8 sm:w-8', hero ? 'right-12' : 'right-10')}>
          <X className="h-4 w-4" />
        </button>
      )}
      <button type="submit" aria-label="Search" className={cx('ripple absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center justify-center rounded-full bg-brand-500 text-[var(--on-accent)] transition-colors hover:bg-brand-400', hero ? 'h-10 w-10 sm:h-9 sm:w-9' : 'h-10 w-10 sm:h-8 sm:w-8')}>
        <Search className={hero ? 'h-[18px] w-[18px]' : 'h-4 w-4'} strokeWidth={2.4} />
      </button>
    </form>
  );

  if (!open) {
    return (
      <div className="relative w-full" data-testid={`site-search-${variant}`}>
        {form}
      </div>
    );
  }

  // Open: the search takes the whole page. It's portalled to the body, so the header's blur can't pin it in place.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search the site"
      data-testid={`site-search-${variant}`}
      className="fixed inset-0 z-[150] overflow-y-auto overscroll-contain bg-zinc-950 text-white animate-fade-in"
    >
      <div className="sticky top-0 z-10 border-b border-zinc-900 bg-zinc-950/95 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 py-3 sm:px-6">
          <div className="min-w-0 flex-1">{form}</div>
          <button type="button" onClick={close} className="ripple min-h-11 shrink-0 rounded-full px-3 text-sm font-semibold text-zinc-300 hover:text-white">
            Cancel
          </button>
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl px-3 pb-12 sm:px-6">
        {q.trim().length < 2 && (
          <div className="mt-2 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
            <BrowsePanel onPick={close} />
          </div>
        )}
        {show && (
          <ul id={listId} role="listbox" aria-label="Suggestions" className="mt-2 rounded-2xl border border-zinc-800 bg-zinc-950 p-1.5 shadow-2xl shadow-black/60 animate-fade-in" data-testid="search-suggestions">
            {options.map((o, i) => (
              <li key={o.key} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onPointerDown={(e) => e.preventDefault()} // keep the field focused until the tap lands
                  onClick={() => go(o.to)}
                  onMouseEnter={() => setActive(i)}
                  className={cx('ripple flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm', i === active ? 'bg-white/[.07]' : 'hover:bg-white/[.04]')}
                >
                  {o.kind === 'video' && o.video ? (
                    <Thumb src={o.video.thumbnailUrl} focus={o.video.thumbFocus} alt="" className="h-9 w-16 shrink-0 rounded-md" />
                  ) : (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-zinc-400">
                      {o.kind === 'search' ? <Search className="h-4 w-4" /> : o.kind === 'tag' ? <Hash className="h-4 w-4" /> : o.kind === 'actor' ? <UserRound className="h-4 w-4" /> : <LayoutGrid className="h-4 w-4" />}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cx('line-clamp-1', o.kind === 'search' ? 'font-semibold text-white' : 'text-zinc-200')}>{o.label}</span>
                    {(o.extra || o.video?.creatorName) && <span className="block truncate text-xs text-zinc-500">{o.extra || o.video?.creatorName}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>,
    document.body,
  );
}
