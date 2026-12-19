import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowUp, Check, Film, Flame, Play } from 'lucide-react';
import type { Category, PublicVideo } from '../../shared/types';
import { api } from '../lib/api';
import { useSettings } from '../lib/settings';
import { useSeo } from '../lib/seo';
import { actorPath, categoryPath, tagLabel, tagPath, videoPath } from '../../shared/seo';
import type { Actor } from './Actors';
import { useDebounced, useFetch } from '../lib/utils';
import { AdSlot, GridSkeleton, Thumb, VideoGrid } from '../components/Media';
import SiteSearch from '../components/SiteSearch';
import { rememberPlace } from '../lib/track';
import { Alert, Button, Empty, cx } from '../components/ui';

type Page = { items: PublicVideo[]; total: number; page: number; pages: number; loose?: boolean };
type Trending = { items: PublicVideo[]; tags: string[] };
type ListedCategory = Category & { count: number };
const chunk = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

type ActorDetails = Actor & { related: Actor[]; tags: string[]; categories: string[] };

/** A small round button that appears after scrolling a long way, to jump back to the top. */
function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(window.scrollY > 1600);
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0 })}
      aria-label="Back to top"
      data-testid="back-to-top"
      className="ripple fixed bottom-[calc(96px+env(safe-area-inset-bottom))] right-4 z-[110] flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-800 text-zinc-100 shadow-xl shadow-black/50 animate-dialog hover:bg-zinc-700 md:bottom-8"
    >
      <ArrowUp className="h-5 w-5" />
    </button>
  );
}

/** Admin-managed featured pictures at the top of the home page. */
export type Slide = { id: string; image: string; focus?: any; title: string; text?: string; callout?: string; link?: string; buttonLabel?: string };
const fromVideo = (v: PublicVideo): Slide => ({ id: v.id, image: v.thumbnailUrl || '', focus: v.thumbFocus, title: v.title, text: v.creatorName, link: videoPath(v) });
/** The slide's button: pages on this site open in place, other websites in a new tab. */
function SlideButton({ s }: { s: Slide }) {
  const cls = 'ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-4 text-sm font-bold sm:h-10 text-zinc-950 shadow-lg transition-colors hover:bg-zinc-200';
  const label = s.buttonLabel || 'Watch now';
  if (!s.link) return null;
  if (/^https?:\/\//i.test(s.link)) return <a href={s.link} target="_blank" rel="noopener noreferrer" className={cls} data-testid="hero-watch"><Play className="h-4 w-4 fill-current" /> {label}</a>;
  return <Link to={s.link} className={cls} data-testid="hero-watch"><Play className="h-4 w-4 fill-current" /> {label}</Link>;
}

function Slides({ items, callout }: { items: Slide[]; callout: string }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const touch = useRef<number | null>(null);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const n = items.length;
  const go = (k: number) => setI(((k % n) + n) % n);
  useEffect(() => {
    if (n < 2 || paused || reduce) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') setI((x) => (x + 1) % n);
    }, 5500);
    return () => clearInterval(t);
  }, [n, paused, reduce]);
  const cur = items[i] || items[0];
  return (
    <section
      className="on-media relative mb-4 overflow-hidden rounded-3xl bg-zinc-900"
      aria-roledescription="carousel"
      aria-label="Featured videos"
      data-testid="hero-slides"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; setPaused(true); }}
      onTouchEnd={(e) => {
        const start = touch.current;
        touch.current = null;
        setPaused(false);
        if (start == null) return;
        const dx = e.changedTouches[0].clientX - start;
        if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1));
      }}
    >
      <div className="relative aspect-[16/10] max-h-[460px] w-full overflow-hidden min-[480px]:aspect-video lg:aspect-[21/9]">
        {items.map((v, k) => (
          <div key={v.id} className={cx('absolute inset-0 transition-opacity duration-300', k === i ? 'opacity-100' : 'opacity-0')} aria-hidden={k !== i}>
            <Thumb src={v.image} focus={v.focus} alt="" priority={k === 0} className="h-full w-full" />
          </div>
        ))}
        {/* The picture stays clear: only the small slide dots sit on it. */}
        {n > 1 && (
          <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/55 px-2" role="tablist" aria-label="Choose a featured video">
            {items.map((v, k) => (
              <button key={v.id} type="button" role="tab" aria-selected={k === i} aria-label={`Show “${v.title}”`} onClick={() => go(k)} className="flex h-6 w-6 items-center justify-center">
                <span className={cx('block h-1.5 rounded-full', k === i ? 'w-5 bg-white' : 'w-1.5 bg-white/55')} />
              </button>
            ))}
          </div>
        )}
      </div>
      {/* The words live under the picture, never on top of it. */}
      <div className="flex h-[76px] items-center gap-3 px-4 sm:h-[88px] sm:px-5" data-testid="hero-caption">
        <div className="min-w-0 flex-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-300 sm:text-[11px]">
            <Flame className="h-3 w-3" /> {cur.callout || callout || 'Trending now'}
          </span>
          <h2 key={cur.id} className="mt-1 line-clamp-1 text-[15px] font-bold leading-snug sm:text-lg">{cur.title}</h2>
          {cur.text && <p className="line-clamp-1 text-xs text-zinc-400 sm:text-sm">{cur.text}</p>}
        </div>
        <div className="shrink-0"><SlideButton s={cur} /></div>
      </div>
    </section>
  );
}

/** The top of the home page: rotating featured videos (if any), then the search box. */
function Hero({ tags, slides, loading }: {
  tags: string[];
  slides: Slide[];
  /** The featured videos are still on their way: keep their space so nothing below jumps when they arrive. */
  loading?: boolean;
}) {
  const { settings } = useSettings();
  const show = settings.heroSlides && (slides.length > 0 || !!loading);
  return (
    <div className="mb-8" data-testid="hero">
      {show && (slides.length > 0 ? (
        <Slides items={slides} callout={settings.heroCallout} />
      ) : (
        <div className="mb-4 overflow-hidden rounded-3xl bg-zinc-900" aria-hidden data-testid="hero-placeholder">
          <div className="skeleton aspect-[16/10] max-h-[460px] w-full min-[480px]:aspect-video lg:aspect-[21/9]" />
          <div className="h-[76px] sm:h-[88px]" />
        </div>
      ))}
      <section className={cx(!show && 'rounded-3xl border border-zinc-900 bg-gradient-to-b from-zinc-900/70 to-zinc-950 px-5 py-10 text-center sm:py-14')}>
        {/* With the pictures showing, the headline is for search engines and screen readers; the page stays minimal. */}
        <h1 className={cx(show ? 'sr-only' : 'text-3xl font-extrabold tracking-tight sm:text-4xl')}>{settings.heroHeadline}</h1>
        {!show && settings.heroSubtext && <p className="mx-auto mt-2 max-w-xl text-sm text-zinc-400">{settings.heroSubtext}</p>}
        {/* The top bar has the search on larger screens; phones get it here, under the pictures. */}
        <div className={cx(!show ? 'mx-auto mt-6 max-w-2xl text-left' : 'md:hidden')}>
          <SiteSearch variant="hero" />
        </div>
        {tags.length > 0 && (
          <div className={cx('scrollbar-none -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0', !show && 'sm:justify-center', show && 'md:mt-0')}>
            {tags.map((t) => (
              <Link key={t} to={tagPath(t)} className="ripple flex h-11 shrink-0 items-center rounded-lg border border-zinc-800 px-3 text-xs text-zinc-300 transition-colors hover:bg-white/[.06] hover:text-white sm:h-8">
                #{t}
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * The video lists: the home page (/), a category (/c/:slug), a tag (/tag/:tag) and a performer (/actor/:actor).
 * Category and tag pages have their own addresses so search engines can list them as landing pages.
 */
export default function Home() {
  const { settings } = useSettings();
  const [params, setParams] = useSearchParams();
  const route = useParams();
  const urlQ = params.get('q') || '';
  const legacyCategory = params.get('category');
  const category = route.slug || 'all';
  const tag = (route.tag || '').toLowerCase();
  const actor = (route.actor || '').toLowerCase();
  const q = urlQ.trim(); // the search box sends people to /?q=…
  const listing = category !== 'all' || !!tag || !!actor;
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<PublicVideo[]>([]);
  const [meta, setMeta] = useState({ total: 0, pages: 0, loose: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const order = 'newest';
  useEffect(() => setPage(1), [q, category, tag, actor]);

  const { data: categoryData } = useFetch(() => api.get<ListedCategory[]>('/categories'), []);
  const categories = categoryData ?? undefined;
  const { data: trending } = useFetch(() => api.get<Trending>('/trending'), []);
  const { data: actorInfo, loading: actorLoading } = useFetch(() => (actor ? api.get<ActorDetails>(`/actors/${encodeURIComponent(actor)}`).catch(() => null) : Promise.resolve(null)), [actor]);
  const heroFetch = useFetch(() => api.get<Slide[]>('/hero').catch(() => [] as Slide[]), []);
  const heroList = heroFetch.loading ? undefined : heroFetch.data || [];
  const loc = useLocation();
  useEffect(() => {
    if (loc.hash === '#trending') document.getElementById('list-title')?.scrollIntoView({ block: 'start' });
  }, [loc.hash, loc.key, items.length]);

  useEffect(() => {
    let alive = true;
    if (!listing) {
      setItems([]);
      setMeta({ total: 0, pages: 0, loose: false });
      setLoading(false);
      return () => { alive = false; };
    }
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({ page: String(page), limit: '48' });
    if (q) qs.set('q', q);
    if (category !== 'all') qs.set('category', category);
    if (tag) qs.set('tag', tag);
    if (actor) qs.set('actor', actor);
    if (!q) {
      qs.set('sort', order);
    }
    api
      .get<Page>(`/videos?${qs}`)
      .then((r) => {
        if (!alive) return;
        setItems((prev) => (page === 1 ? r.items : [...prev, ...r.items]));
        setMeta({ total: r.total, pages: r.pages, loose: !!r.loose });
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [q, category, tag, actor, page, listing]);



  const cat = categories?.find((c) => c.slug === category);
  useEffect(() => { if (cat) rememberPlace({ kind: 'category', label: cat.name, path: categoryPath(cat.slug) }); }, [cat]);
  useEffect(() => { if (actorInfo) rememberPlace({ kind: 'performer', label: actorInfo.name, path: actorPath(actorInfo.name) }); }, [actorInfo]);
  // Load the next page a little before the visitor reaches the end.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || loading || page >= meta.pages || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setPage((p) => p + 1), { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loading, page, meta.pages]);
  const actorName = actorInfo?.name || (actorLoading ? '' : actor.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
  const heading = actor ? actorName : tag ? `${tagLabel(tag)} videos` : cat ? `${cat.name} videos` : '';
  useSeo(
    actor
        ? { title: `${actorName} videos`, description: `${actorInfo?.count ?? meta.total} videos with ${actorName} on ${settings.siteName}.`, path: `/actor/${actor}`, noindex: !actorLoading && (actorInfo?.count || 0) < 2, image: actorInfo?.cover }
      : tag
        ? { title: `${tagLabel(tag)} videos`, description: `${meta.total} ${tagLabel(tag)} videos on ${settings.siteName}. Browse and watch the best ${tag} videos.`, path: tagPath(tag), noindex: !loading && meta.total < 2 }
        : cat
          ? { title: `${cat.name} videos`, description: `Watch ${meta.total} ${cat.name} videos on ${settings.siteName}. New ${cat.name.toLowerCase()} videos added regularly – free to browse.`, path: categoryPath(cat.slug) }
          : { path: '/' },
  );

  const blocks = chunk(items, 24);
  // Search has its own page now: /?q=… (old links, or a search typed on the home page) moves there.
  if (q) return <Navigate to={`/search?${params.toString()}`} replace />;
  // Old links (?category=…) move to the category's own address.
  if (legacyCategory && legacyCategory !== 'all') return <Navigate to={categoryPath(legacyCategory)} replace />;

  return (
    <div>
      {listing ? (
        <header className="mb-6" data-testid="listing-header">
          <nav className="mb-2 text-xs text-zinc-500" aria-label="Breadcrumb">
            <Link to="/" className="hover:text-zinc-300">Home</Link> <span aria-hidden>›</span> {actor && <><Link to="/actors" className="hover:text-zinc-300">Performers</Link> <span aria-hidden>›</span> </>}<span className="text-zinc-400">{actor ? actorName : tag ? tagLabel(tag) : cat?.name || category}</span>
          </nav>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{heading || `${category} videos`}</h1>
          {!loading && <p className="mt-1 text-sm text-zinc-400">{meta.total.toLocaleString()} video{meta.total === 1 ? '' : 's'}</p>}
          {actor && !!actorInfo?.related.length && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-sm" data-testid="actor-related">
              <span className="text-zinc-500">Often with</span>
              {actorInfo.related.slice(0, 8).map((r) => <Link key={r.slug} to={actorPath(r.name)} className="ripple inline-flex min-h-11 items-center rounded-lg border border-brand-500/30 px-3 text-brand-200 sm:min-h-8 hover:bg-brand-500/10">{r.name}</Link>)}
            </div>
          )}
          {actor && !!actorInfo?.tags.length && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
              {actorInfo.tags.slice(0, 8).map((t) => <Link key={t} to={tagPath(t)} className="ripple inline-flex min-h-11 items-center rounded-lg border border-zinc-800 px-3 text-zinc-300 sm:min-h-8 hover:bg-white/[.06]">#{t}</Link>)}
            </div>
          )}
        </header>
      ) : <Hero
        tags={trending?.tags || []}
        slides={heroList?.length ? heroList : (trending?.items || []).filter((v) => v.thumbnailUrl).slice(0, 5).map(fromVideo)}
        loading={!trending || heroList === undefined}
      />}

      {!listing && (
        <section className="mb-8" aria-labelledby="browse-categories-title" data-testid="home-categories">
          <div className="mb-4 flex items-end justify-between gap-3">
            <div>
              <h2 id="browse-categories-title" className="text-xl font-bold">Browse categories</h2>
              <p className="mt-1 text-sm text-zinc-400">Choose a category to explore its videos.</p>
            </div>
          </div>
          {categories === undefined ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" aria-busy="true" aria-label="Loading categories">
              {Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton aspect-video rounded-2xl" />)}
            </div>
          ) : categories.length ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" data-testid="category-cards">
              {categories.map((c) => (
                <li key={c.slug}>
                  <Link to={categoryPath(c.slug)} className="group block min-h-11 overflow-hidden rounded-2xl bg-zinc-900 outline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400" data-testid="category-card">
                    <div className="relative aspect-video overflow-hidden bg-zinc-800">
                      {c.thumbnailUrl && <Thumb src={c.thumbnailUrl} focus={c.thumbFocus} alt="" className="h-full w-full transition-transform duration-300 group-hover:scale-105" />}
                      <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
                      <span className="absolute inset-x-3 bottom-3">
                        <span className="block truncate text-base font-bold text-white">{c.name}</span>
                        <span className="text-xs text-zinc-200">{c.count.toLocaleString()} videos</span>
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No categories yet" icon={<Film className="h-10 w-10" />}>Videos will appear here once they have categories.</Empty>
          )}
        </section>
      )}
      {listing && <h2 className="mb-1 scroll-mt-24 text-lg font-bold" id="list-title">Videos</h2>}
      {/* The category chips stay just under the top bar while you scroll, so switching is always one tap away. */}
      {!!categories?.length && listing && !tag && !actor && (
        <div className="sticky top-16 z-30 -mx-4 mb-4 bg-zinc-950 px-4 py-2.5" data-testid="chip-bar">
          <nav className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4" aria-label="Categories">
            {[{ id: 'all', slug: 'all', name: 'All', count: 0, order: 0, active: true }, ...categories].map((c) => (
              // Real links, so search engines can follow them to each category page.
              <Link
                key={c.slug}
                to={c.slug === 'all' ? '/' : categoryPath(c.slug)}
                aria-current={category === c.slug ? 'page' : undefined}
                className={cx(
                  // Material filter chip: a check appears when it's on
                  'ripple flex h-11 shrink-0 items-center gap-1.5 rounded-lg border sm:h-9 px-3.5 text-sm',
                  category === c.slug ? 'border-transparent bg-brand-500/20 pl-2.5 font-semibold text-brand-200' : 'border-zinc-800 text-zinc-300 hover:bg-white/[.04]',
                )}
              >
                {category === c.slug && <Check className="h-4 w-4" strokeWidth={2.6} />}
                {c.name}
                {c.slug !== 'all' && c.count > 0 && <span className="text-xs font-normal opacity-60">{c.count}</span>}
              </Link>
            ))}
            {/* Performers are one tap away too (phones have no header menu). */}
          </nav>
        </div>
      )}
      {listing && (!categories?.length || tag || actor) && <div className="mb-4" />}

      {listing && error && <Alert>{error}</Alert>}
      {listing && loading && page === 1 ? (
        <GridSkeleton />
      ) : listing && items.length === 0 && !error ? (
        <Empty title="No videos here yet" icon={<Film className="h-10 w-10" />}>{settings.siteName} is adding videos — check back soon.</Empty>
      ) : listing ? (
        <>
          {/* The entire feed is shown here, with categories available from the filter chips above. */}
          {blocks.map((block, i) => {
            return (
              <Fragment key={i}>
                <VideoGrid items={block} insert={i === 0 && block.length > 5 ? { at: 5, node: <AdSlot key="infeed" slot="home_infeed" variant="card" /> } : undefined} />
                {(i < blocks.length - 1 || page >= meta.pages) && i % 2 === 1 && <AdSlot slot={i % 4 === 1 ? 'home_mid' : 'banner_300x250'} className="my-10" />}
              </Fragment>
            );
          })}
          {/* Endless list: more videos load as you near the bottom */}
          {page < meta.pages ? (
            <div ref={sentinel} className="mt-6" data-testid="load-more">
              {loading ? <GridSkeleton count={4} /> : (
                <div className="flex justify-center"><Button variant="secondary" onClick={() => setPage((p) => p + 1)}>Show more</Button></div>
              )}
            </div>
          ) : (
            items.length > 12 && (
              <div className="mt-12 rounded-3xl border border-zinc-900 bg-zinc-900/40 p-6 text-center" data-testid="end-of-list">
                <p className="font-semibold">You’re all caught up</p>
                <p className="mt-1 text-sm text-zinc-400">Try another category:</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {(categories || []).filter((c) => c.slug !== category).map((c) => (
                    <Link key={c.slug} to={categoryPath(c.slug)} className="ripple inline-flex min-h-11 items-center rounded-lg border border-zinc-800 px-3.5 text-sm text-zinc-200 hover:bg-white/[.05] sm:min-h-9">{c.name}</Link>
                  ))}
                </div>
              </div>
            )
          )}
        </>
      ) : null}
      <BackToTop />
    </div>
  );
}
