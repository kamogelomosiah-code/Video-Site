import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, Play, Search } from 'lucide-react';
import { useSettings, usePageTitle } from '../lib/settings';
import { api } from '../lib/api';
import { AGE_VERIFIED_EVENT, isAgeVerified } from '../components/AgeGate';
import { cx } from '../components/ui';

type ExternalVideo = {
  title: string;
  thumb: string;
  embed: string;
  length: string;
  source: 'Eporner' | 'RedTube';
};
type ExternalVideosResponse = { videos: ExternalVideo[]; unavailable: string[] };

const ORDERS = [
  ['latest', 'Newest'],
  ['most-popular', 'Most popular'],
  ['top-rated', 'Top rated'],
  ['top-weekly', 'Top this week'],
  ['longest', 'Longest'],
] as const;

export default function ExternalCatalogPage() {
  const { settings, loaded: settingsLoaded } = useSettings();
  const [query, setQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [order, setOrder] = useState<(typeof ORDERS)[number][0]>('latest');
  const [page, setPage] = useState(1);
  const [videos, setVideos] = useState<ExternalVideo[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [adultOkay, setAdultOkay] = useState(false);
  const [playing, setPlaying] = useState<ExternalVideo | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const requestId = useRef(0);

  usePageTitle('Video catalog');

  useEffect(() => {
    if (!settingsLoaded) return;
    const check = () => setAdultOkay(!settings.ageGateEnabled || isAgeVerified());
    check();
    const onVerified = () => setAdultOkay(true);
    window.addEventListener(AGE_VERIFIED_EVENT, onVerified);
    return () => window.removeEventListener(AGE_VERIFIED_EVENT, onVerified);
  }, [settingsLoaded, settings.ageGateEnabled]);

  const load = useCallback(async (q: string, sort: string, targetPage: number, append: boolean) => {
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    if (!append) {
      setVideos([]);
      setUnavailable([]);
      setHasMore(false);
    }
    try {
      const params = new URLSearchParams({ q, order: sort, page: String(targetPage) });
      const result = await api.get<ExternalVideosResponse>(`/external/videos?${params}`);
      if (id !== requestId.current) return;
      setVideos((current) => append ? [...current, ...result.videos] : result.videos);
      setHasMore(result.videos.length > 0);
      setUnavailable(result.unavailable);
      setPage(targetPage);
    } catch {
      if (id !== requestId.current) return;
      setError('Could not load videos. Please try again.');
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!adultOkay) return;
    void load(activeQuery, order, 1, false);
    return () => { requestId.current++; };
  }, [activeQuery, adultOkay, load, order]);

  useEffect(() => {
    const player = dialog.current;
    if (!player) return;
    if (playing && !player.open) player.showModal();
    if (!playing && player.open) player.close();
  }, [playing]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const nextQuery = query.trim().slice(0, 80);
    if (nextQuery === activeQuery) void load(nextQuery, order, 1, false);
    else setActiveQuery(nextQuery);
  };

  const loadMore = async () => {
    await load(activeQuery, order, page + 1, true);
  };

  return (
    <section className="mx-auto max-w-screen-2xl" aria-labelledby="catalog-title">
      <header className="mb-6">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[.18em] text-brand-300">External video catalog</p>
        <h1 id="catalog-title" className="text-3xl font-extrabold tracking-tight sm:text-4xl">Browse videos</h1>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">Search videos from Eporner and RedTube. Playback is provided by each source's official embed player.</p>
      </header>

      <form onSubmit={submit} className="mb-5 flex flex-wrap gap-2" role="search">
        <label className="sr-only" htmlFor="catalog-search">Search videos</label>
        <input
          id="catalog-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          maxLength={80}
          placeholder="Search videos"
          className="min-h-11 min-w-40 flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 text-sm outline-none focus:border-brand-500"
        />
        <label className="sr-only" htmlFor="catalog-order">Sort videos</label>
        <select
          id="catalog-order"
          value={order}
          onChange={(event) => setOrder(event.target.value as typeof order)}
          className="min-h-11 rounded-xl border border-zinc-800 bg-zinc-900 px-3 text-sm"
        >
          {ORDERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="submit" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-500 px-5 text-sm font-semibold text-[var(--on-accent)] hover:bg-brand-400">
          <Search className="h-4 w-4" /> Search
        </button>
      </form>

      {unavailable.length > 0 && (
        <p className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200" role="status">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {unavailable.join(' and ')} {unavailable.length === 1 ? 'is' : 'are'} temporarily unavailable. Results from the other source are still shown.
        </p>
      )}
      {loading && videos.length === 0 && <p className="py-10 text-center text-sm text-zinc-400" role="status">Loading videos…</p>}
      {error && <p className="py-10 text-center text-sm text-red-300" role="alert">{error}</p>}
      {!loading && !error && videos.length === 0 && (
        <p className="py-10 text-center text-sm text-zinc-400">
          {unavailable.length === 2 ? 'Both video sources are temporarily unavailable. Please try again.' : 'No videos found. Try another search.'}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5" data-testid="external-catalog-grid">
        {videos.map((video, index) => (
          <button
            key={`${video.source}-${video.embed}-${index}`}
            type="button"
            onClick={() => setPlaying(video)}
            className="group min-w-0 rounded-2xl text-left outline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-400"
          >
            <div className="relative aspect-video overflow-hidden rounded-2xl bg-zinc-900">
              {video.thumb && <img src={video.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]" />}
              <span className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors group-hover:bg-black/25">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-brand-500 text-[var(--on-accent)] opacity-90 shadow-lg">
                  <Play className="h-5 w-5 fill-current" />
                </span>
              </span>
              {video.length && <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-xs">{video.length}</span>}
            </div>
            <p className="mt-2 line-clamp-2 text-sm font-semibold group-hover:text-brand-300">{video.title}</p>
            <p className="mt-1 text-xs text-zinc-500">{video.source}</p>
          </button>
        ))}
      </div>

      {hasMore && videos.length > 0 && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadMore()}
          className={cx('mx-auto mt-8 block min-h-11 rounded-xl border border-zinc-700 px-6 text-sm font-semibold hover:bg-white/[.05]', loading && 'cursor-wait opacity-60')}
        >
          {loading ? 'Loading…' : 'Load more'}
        </button>
      )}

      <dialog
        ref={dialog}
        onClose={() => setPlaying(null)}
        className="m-auto w-[min(900px,94vw)] max-w-none rounded-2xl border border-zinc-800 bg-zinc-950 p-3 text-zinc-100 backdrop:bg-black/80"
        aria-label="Video player"
      >
        <div className="mb-2 flex items-center justify-between gap-4">
          <p className="line-clamp-2 text-sm font-semibold">{playing?.title}</p>
          <button type="button" onClick={() => setPlaying(null)} className="min-h-10 shrink-0 rounded-lg border border-zinc-700 px-3 text-sm hover:bg-white/[.05]">Close</button>
        </div>
        <iframe
          key={playing?.embed || 'empty'}
          src={playing?.embed || ''}
          title={playing ? `${playing.source} video player` : 'Video player'}
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
          className="aspect-video w-full border-0"
        />
      </dialog>
    </section>
  );
}
