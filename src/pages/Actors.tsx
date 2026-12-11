import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, UserRound } from 'lucide-react';
import type { Focus } from '../../shared/image';
import { api } from '../lib/api';
import { useSettings } from '../lib/settings';
import { useSeo } from '../lib/seo';
import { useDebounced } from '../lib/utils';
import { Thumb } from '../components/Media';
import { Alert, Button, Empty, Input, cx } from '../components/ui';

export type Actor = { slug: string; name: string; count: number; views: number; cover?: string; coverFocus?: Focus | null };
type Page = { items: Actor[]; total: number; page: number; pages: number };

/** A performer as a picture card with their name and number of videos. */
export function ActorCard({ a, className }: { a: Actor; className?: string }) {
  return (
    <Link to={`/actor/${a.slug}`} className={cx('on-media ripple group relative block aspect-[4/3] overflow-hidden rounded-2xl bg-zinc-900', className)} data-testid="actor-card">
      {a.cover ? (
        <Thumb src={a.cover} focus={a.coverFocus} alt="" className="absolute inset-0 h-full w-full transition-transform duration-300 group-hover:scale-105" sizes="(min-width: 1024px) 16vw, 45vw" />
      ) : (
        <span className="absolute inset-0 grid place-items-center text-zinc-700"><UserRound className="h-12 w-12" /></span>
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
      <span className="absolute inset-x-0 bottom-0 p-3">
        <span className="block truncate text-sm font-bold">{a.name}</span>
        <span className="block text-xs text-zinc-300">{a.count} video{a.count === 1 ? '' : 's'}</span>
      </span>
    </Link>
  );
}

/** /actors: every performer on the site, searchable, most videos first (or A–Z). */
export default function ActorsPage() {
  const { settings } = useSettings();
  const [params, setParams] = useSearchParams();
  const [box, setBox] = useState(params.get('name') || '');
  const q = useDebounced(box, 250).trim();
  const sort = params.get('sort') === 'name' ? 'name' : 'videos';
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Actor[]>([]);
  const [meta, setMeta] = useState({ total: 0, pages: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useSeo({ title: 'Performers', description: `Browse ${meta.total || ''} performers on ${settings.siteName} and watch their videos.`.replace('  ', ' '), path: '/actors', noindex: !!q });

  useEffect(() => setPage(1), [q, sort]);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({ page: String(page), limit: '60', sort });
    if (q) qs.set('q', q);
    api
      .get<Page>(`/actors?${qs}`)
      .then((r) => {
        if (!alive) return;
        setItems((prev) => (page === 1 ? r.items : [...prev, ...r.items]));
        setMeta({ total: r.total, pages: r.pages });
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [q, sort, page]);
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (q) next.set('name', q); else next.delete('name');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div data-testid="actors-page">
      <header className="mb-6">
        <nav className="mb-2 text-xs text-zinc-500" aria-label="Breadcrumb"><Link to="/" className="hover:text-zinc-300">Home</Link> <span aria-hidden>›</span> <span className="text-zinc-400">Performers</span></nav>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Performers</h1>
        {!loading && <p className="mt-1 text-sm text-zinc-400">{meta.total.toLocaleString()} performer{meta.total === 1 ? '' : 's'}{q ? ` matching “${q}”` : ''}</p>}
      </header>
      <div className="mb-5 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <Input value={box} onChange={(e) => setBox(e.target.value)} placeholder="Find a performer…" className="pl-9" type="search" aria-label="Find a performer" data-testid="actor-search" />
        </div>
        <div className="inline-flex shrink-0 rounded-full border border-zinc-800 p-1" role="radiogroup" aria-label="Order">
          {[['videos', 'Most videos'], ['name', 'A–Z']].map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={sort === k} onClick={() => { const n = new URLSearchParams(params); if (k === 'name') n.set('sort', 'name'); else n.delete('sort'); setParams(n, { replace: true }); }}
              className={cx('h-11 rounded-full px-4 text-sm sm:h-9', sort === k ? 'bg-brand-500 font-semibold text-[var(--on-accent)]' : 'text-zinc-400 hover:text-white')}>{label}</button>
          ))}
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      {loading && page === 1 ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">{Array.from({ length: 12 }, (_, i) => <div key={i} className="skeleton aspect-[4/3] rounded-2xl" />)}</div>
      ) : !items.length ? (
        <Empty title={q ? 'No performer by that name' : 'No performers yet'} icon={<UserRound className="h-10 w-10" />}>{q ? 'Try another spelling, or search the videos.' : 'Performers appear here once videos name them.'}</Empty>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6" data-testid="actor-grid">
          {items.map((a) => <ActorCard key={a.slug} a={a} />)}
        </div>
      )}
      {page < meta.pages && (
        <div className="mt-6 flex justify-center"><Button variant="secondary" loading={loading} onClick={() => setPage((p) => p + 1)}>Show more</Button></div>
      )}
    </div>
  );
}
