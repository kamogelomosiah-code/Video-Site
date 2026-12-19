import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, Clock, Search as SearchIcon, SearchX, Tags, UserRound } from 'lucide-react';
import type { Category, PublicVideo } from '../../shared/types';
import { api } from '../lib/api';
import { useSeo } from '../lib/seo';
import { actorPath, categoryPath } from '../../shared/seo';
import { useFetch } from '../lib/utils';
import { GridSkeleton, Thumb, VideoGrid, VideoRow } from '../components/Media';
import SiteSearch from '../components/SiteSearch';
import { places, rememberPlace } from '../lib/track';
import { Alert, Empty, cx } from '../components/ui';

/** A performer or category a search points at, with a few of its most viewed videos. */
type Entry = { slug: string; name: string; count: number; videos: PublicVideo[] };
type Performer = Entry & { cover?: string; coverFocus?: any };
type ExternalVideo = { id: string; title: string; url: string; thumbnail: string; duration: string; views: number; categories: string[]; performers: string[] };
type Browse = {
  q: string;
  performers: { total: number; items: Performer[] };
  categories: { total: number; items: Entry[] };
  eporner: { items: ExternalVideo[]; unavailable: boolean };
};
type Tab = 'performer' | 'category';

const plural = (n: number) => `${n} video${n === 1 ? '' : 's'}`;

/**
 * The search page (/search?q=…). A search asks first whether the words are a performer or a
 * category: two tabs, each listing its matches with a row of their videos and a "See all" link.
 */
export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') || '').trim();
  const asked = params.get('type');
  const { data, loading, error } = useFetch<Browse | null>(
    () => (q ? api.get<Browse>(`/search/browse?q=${encodeURIComponent(q)}`) : Promise.resolve(null)),
    [q],
  );
  const { data: categories } = useFetch(() => api.get<Category[]>('/categories').catch(() => [] as Category[]), []);

  // Performers first, unless the words match only a category (or the visitor chose one).
  const people = data?.performers.total ?? 0;
  const cats = data?.categories.total ?? 0;
  const tab: Tab = asked === 'category' || asked === 'performer' ? asked : people || !cats ? 'performer' : 'category';

  const choose = (t: Tab) => {
    const next = new URLSearchParams(params);
    next.set('type', t);
    setParams(next, { replace: true });
  };

  useEffect(() => {
    if (q && data) rememberPlace({ kind: 'search', label: q, path: `/search?q=${encodeURIComponent(q)}` });
  }, [q, data]);

  useSeo({ title: q ? `${q} – search` : 'Search', noindex: true });

  return (
    <div>
      <div className="mx-auto mb-6 max-w-2xl">
        <SiteSearch variant="hero" />
      </div>

      {!q ? (
        <Start categories={categories ?? undefined} />
      ) : loading && !data ? (
        <Loading />
      ) : error ? (
        <Alert>{error}</Alert>
      ) : data && people + cats === 0 ? (
        <>
          <header className="mb-5">
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Results for “{q}”</h1>
          </header>
          <VideoMatches q={q} external={data.eporner} />
        </>
      ) : data ? (
        <>
          <header className="mb-5">
            <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Results for “{q}”</h1>
          </header>
          <div role="tablist" aria-label="Search for" className="mb-6 flex flex-wrap gap-2">
            <TabButton on={tab === 'performer'} onClick={() => choose('performer')} icon={<UserRound className="h-4 w-4" />} label="Performers" count={people} />
            <TabButton on={tab === 'category'} onClick={() => choose('category')} icon={<Tags className="h-4 w-4" />} label="Categories" count={cats} />
          </div>
          <div role="tabpanel" aria-label={tab === 'performer' ? 'Performers' : 'Categories'}>
            {tab === 'performer' ? <Performers q={q} total={people} items={data.performers.items} /> : <CategoryMatches q={q} total={cats} items={data.categories.items} />}
          </div>
          <VideoMatches q={q} external={data.eporner} />
        </>
      ) : null}
    </div>
  );
}

/** Nothing matches a performer or a category: fall back to the videos whose titles, tags or text match. */
function VideoMatches({ q, external }: { q: string; external: Browse['eporner'] }) {
  const { data, loading } = useFetch(() => api.get<{ items: PublicVideo[]; total: number; loose?: boolean }>(`/videos?q=${encodeURIComponent(q)}&limit=24`), [q]);
  if (loading && !data && !external.items.length) return <GridSkeleton />;
  if (!data?.items.length && !external.items.length) {
    return (
      <section className="mt-8" aria-labelledby="video-results-title">
        <h2 id="video-results-title" className="mb-3 text-lg font-bold">Videos</h2>
        {external.unavailable && <p className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200" role="status">Videos from the external catalog are temporarily unavailable. Your site search is still working.</p>}
        <Empty title={`Nothing matches “${q}”`} icon={<SearchX className="h-10 w-10" />}>
          Try a different word or check the spelling. You can also browse the{' '}
          <Link to="/actors" className="text-brand-300 hover:underline">performers</Link> or the{' '}
          <Link to="/" className="text-brand-300 hover:underline">categories</Link>.
        </Empty>
      </section>
    );
  }
  return (
    <section className="mt-8 space-y-8" aria-label="Video search results" data-testid="search-videos">
      {external.unavailable && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200" role="status">Videos from the external catalog are temporarily unavailable. Your site search is still working.</p>}
      {data?.items.length ? (
        <div>
          <h2 className="mb-3 text-lg font-bold">Videos on this site</h2>
          <p className="mb-4 text-sm text-zinc-400">
            {data.loose ? `No video matches every word of “${q}”. Here are the closest matches.` : `${data.total.toLocaleString()} matching videos on this site.`}
          </p>
          <VideoGrid items={data.items} />
        </div>
      ) : null}
      {external.items.length > 0 && (
        <div>
          <h2 className="mb-3 text-lg font-bold">More videos from Eporner</h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" data-testid="external-search-videos">
            {external.items.map((video) => (
              <li key={video.id}>
                <a href={video.url} target="_blank" rel="noopener noreferrer" className="group block min-h-11 rounded-2xl outline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400">
                  <div className="relative aspect-video overflow-hidden rounded-2xl bg-zinc-900">
                    <Thumb src={video.thumbnail} alt={video.title} className="h-full w-full" />
                    {video.duration && <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-xs">{video.duration}</span>}
                  </div>
                  <h3 className="mt-2 line-clamp-2 text-sm font-semibold group-hover:text-brand-300">{video.title}</h3>
                  <p className="mt-1 truncate text-xs text-zinc-500">
                    {[...video.categories, ...video.performers].slice(0, 3).join(' · ') || `${video.views.toLocaleString()} views`}
                  </p>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function TabButton({ on, onClick, icon, label, count }: { on: boolean; onClick: () => void; icon: ReactNode; label: string; count: number }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={cx(
        'ripple inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-colors sm:min-h-10',
        on ? 'border-transparent bg-brand-500/20 text-brand-200' : 'border-zinc-800 text-zinc-300 hover:bg-white/[.05]',
      )}
    >
      {icon} {label} <span className="text-xs font-normal opacity-70">{count}</span>
    </button>
  );
}

/** One match: its picture (or icon), name, video count and "See all", then a row of its videos. */
function MatchHeader({ name, count, to, cover, coverFocus, icon }: { name: string; count: number; to: string; cover?: string; coverFocus?: any; icon: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-3">
      <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-800 text-zinc-500">
        {cover ? <Thumb src={cover} focus={coverFocus} alt="" className="h-full w-full" /> : icon}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-bold sm:text-lg">{name}</h2>
        <p className="text-xs text-zinc-500">{plural(count)}</p>
      </div>
      <Link to={to} className="ripple flex h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-semibold text-brand-300 hover:bg-white/[.05] sm:h-9">
        See all <ChevronRight className="h-4 w-4" />
      </Link>
    </div>
  );
}

function Performers({ q, total, items }: { q: string; total: number; items: Performer[] }) {
  if (!total) {
    return (
      <Empty title={`No performers called “${q}”`} icon={<UserRound className="h-10 w-10" />}>
        Try just a first or last name, or look at the categories.
      </Empty>
    );
  }
  return (
    <div>
      {total > items.length && <p className="mb-6 text-sm text-zinc-500">Showing {items.length} of {total}. Open a performer to see all of their videos.</p>}
      {items.map((p) => (
        <section key={p.slug} className="mb-10" aria-label={p.name} data-testid="search-performer">
          <MatchHeader name={p.name} count={p.count} to={actorPath(p.name)} cover={p.cover} coverFocus={p.coverFocus} icon={<UserRound className="h-6 w-6" />} />
          {p.videos.length ? <VideoRow items={p.videos} /> : <p className="text-sm text-zinc-500">No videos yet.</p>}
        </section>
      ))}
    </div>
  );
}

function CategoryMatches({ q, total, items }: { q: string; total: number; items: Entry[] }) {
  if (!total) {
    return (
      <Empty title={`No categories match “${q}”`} icon={<Tags className="h-10 w-10" />}>
        Try another word, or search for a performer.
      </Empty>
    );
  }
  return (
    <div>
      {items.map((c) => (
        <section key={c.slug} className="mb-10" aria-label={c.name} data-testid="search-category">
          <MatchHeader name={c.name} count={c.count} to={categoryPath(c.slug)} icon={<Tags className="h-6 w-6" />} />
          {c.videos.length ? <VideoRow items={c.videos} /> : <p className="text-sm text-zinc-500">No videos yet.</p>}
        </section>
      ))}
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Searching">
      {[0, 1].map((i) => (
        <div key={i}>
          <div className="skeleton mb-3 h-12 w-64 rounded-full" />
          <GridSkeleton count={4} />
        </div>
      ))}
    </div>
  );
}

/** Before anything is typed: recent searches and the categories to pick from. */
function Start({ categories }: { categories: Category[] | undefined }) {
  const [recent] = useState(() => places().filter((p) => p.kind === 'search').slice(0, 8));
  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold tracking-tight sm:text-3xl">Search</h1>
      <p className="mb-8 text-sm text-zinc-400">Type a performer’s name or a category. Then choose which one to look at.</p>
      {recent.length > 0 && (
        <section className="mb-8" aria-labelledby="recent-searches">
          <h2 id="recent-searches" className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
            <Clock className="h-3.5 w-3.5" /> Recent searches
          </h2>
          <div className="flex flex-wrap gap-2">
            {recent.map((p) => (
              <Link key={p.path} to={p.path} className="ripple inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-zinc-800 px-3.5 text-sm text-zinc-200 hover:bg-white/[.05] sm:min-h-10">
                <SearchIcon className="h-4 w-4 text-zinc-500" /> {p.label}
              </Link>
            ))}
          </div>
        </section>
      )}
      {!!categories?.length && (
        <section aria-labelledby="browse-categories">
          <h2 id="browse-categories" className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">Categories</h2>
          <div className="flex flex-wrap gap-2">
            {categories.filter((c) => c.slug !== 'all').map((c) => (
              <Link key={c.slug} to={categoryPath(c.slug)} className="ripple inline-flex min-h-11 items-center rounded-xl border border-zinc-800 px-3.5 text-sm text-zinc-200 hover:bg-white/[.05] sm:min-h-10">
                {c.name}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
