import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, Flame, Play, Search as SearchIcon, Tags, Trash2, UserRound } from 'lucide-react';
import type { PublicVideo } from '../../shared/types';
import { api } from '../lib/api';
import { useSeo } from '../lib/seo';
import { videoPath } from '../../shared/seo';
import { useFetch, timeAgo } from '../lib/utils';
import { AdSlot, GridSkeleton, Thumb, VideoGrid } from '../components/Media';
import { forgetHistory, history, places, type Place, type Seen } from '../lib/track';
import { Empty, useToast } from '../components/ui';

type WeekVideo = PublicVideo & { weekViews: number };

/**
 * The Trending page: where the visitor left off (from this browser's history), what they watched
 * recently, and the videos everyone is watching this week.
 */
export default function TrendingPage() {
  const { toast, confirm } = useToast();
  const [seen, setSeen] = useState<Seen[]>(() => history());
  const [spots, setSpots] = useState<Place[]>(() => places());
  const { data: week, loading } = useFetch(() => api.get<{ items: WeekVideo[] }>('/trending/week?limit=24').then((r) => r.items), []);

  useSeo({ title: 'Trending', description: 'The videos people are watching most this week, and pick up where you left off.', path: '/trending' });

  const clear = async () => {
    const ok = await confirm('Clear the videos and places this browser remembers? The Trending page will start fresh.', { confirmLabel: 'Clear', danger: true });
    if (!ok) return;
    forgetHistory();
    setSeen([]);
    setSpots([]);
    toast('History cleared');
  };

  // Videos watched this week come first. If few were, the most watched overall fill the list.
  const weekly = (week || []).filter((v) => v.weekViews > 0);
  const featured = weekly.length >= 6;
  const weekList = featured ? weekly : week || [];
  const last = seen[0];

  return (
    <div>
      <header className="mb-8">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Trending</h1>
        <p className="mt-1 text-sm text-zinc-400">Pick up where you left off, and see what everyone is watching.</p>
      </header>

      {(last || spots.length > 0) && (
        <section className="mb-10" aria-labelledby="resume-title" data-testid="resume">
          <h2 id="resume-title" className="mb-3 flex items-center gap-2 text-lg font-bold">
            <Clock className="h-5 w-5 text-brand-400" /> Pick up where you left off
          </h2>
          {last && (
            <Link to={videoPath(last)} className="ripple group flex items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3 hover:bg-zinc-900" data-testid="resume-video">
              <span className="relative aspect-video w-40 shrink-0 overflow-hidden rounded-xl bg-zinc-800 sm:w-56">
                <Thumb src={last.thumbnailUrl} focus={last.thumbFocus} alt="" className="h-full w-full" />
                <span className="absolute inset-0 grid place-items-center bg-black/10 transition-colors group-hover:bg-black/30">
                  <Play className="h-8 w-8 fill-white text-white opacity-90" />
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="text-xs text-zinc-500">Last watched {timeAgo(new Date(last.at).toISOString())}</span>
                <span className="mt-1 line-clamp-2 block font-semibold">{last.title}</span>
                {last.creatorName && <span className="mt-1 block truncate text-sm text-zinc-400">{last.creatorName}</span>}
              </span>
            </Link>
          )}
          {spots.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2" aria-label="Places you looked at">
              {spots.map((p) => {
                const Icon = p.kind === 'search' ? SearchIcon : p.kind === 'category' ? Tags : UserRound;
                return (
                  <Link key={`${p.kind}-${p.path}`} to={p.path} className="ripple inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-zinc-800 px-3.5 text-sm text-zinc-200 hover:bg-white/[.05] sm:min-h-10">
                    <Icon className="h-4 w-4 text-zinc-500" /> {p.label}
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="mb-10" aria-labelledby="recent-title" data-testid="recently-watched">
        <div className="mb-3 flex items-center gap-3">
          <h2 id="recent-title" className="flex-1 text-lg font-bold">Recently watched</h2>
          {seen.length > 0 && (
            <button type="button" onClick={clear} className="ripple flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-zinc-400 hover:bg-white/[.05] hover:text-white sm:h-9">
              <Trash2 className="h-4 w-4" /> Clear
            </button>
          )}
        </div>
        {seen.length ? (
          <VideoGrid items={seen.slice(0, 12) as unknown as PublicVideo[]} />
        ) : (
          <Empty title="Nothing watched yet" icon={<Clock className="h-10 w-10" />}>
            Videos you open show here, kept on this device.
          </Empty>
        )}
      </section>

      <AdSlot slot="home_mid" className="mb-10" />

      <section aria-labelledby="week-title" data-testid="trending-week">
        <h2 id="week-title" className="mb-1 flex items-center gap-2 text-lg font-bold">
          <Flame className="h-5 w-5 text-brand-400" /> {featured ? 'Trending this week' : 'Most watched'}
        </h2>
        <p className="mb-4 text-sm text-zinc-500">
          {featured
            ? 'The videos watched most in the last 7 days.'
            : weekly.length
              ? 'Watched most this week come first, then the most watched overall.'
              : 'Not much has been watched this week yet, so here are the most watched videos overall.'}
        </p>
        {loading && !week ? <GridSkeleton /> : weekList.length ? <VideoGrid items={weekList} /> : <Empty title="No videos yet" icon={<Flame className="h-10 w-10" />}>Check back soon.</Empty>}
      </section>
    </div>
  );
}
