import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ExternalLink, Eye, Film, Play, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { AdUnit, PublicVideo, VideoDetail } from '../../shared/types';
import { api } from '../lib/api';
import { useSeo } from '../lib/seo';
import { useSettings } from '../lib/settings';
import { actorPath, categoryPath, summary, tagPath, videoPath } from '../../shared/seo';
import { formatViews, timeAgo } from '../lib/utils';
import { visitorId } from '../lib/visitor';
import { remember, trackGate } from '../lib/track';
import { useAuth } from '../lib/auth';
import SignupGate from '../components/SignupGate';
import WatchBreak from '../components/WatchBreak';
import { AdSlot, Thumb, VideoGrid } from '../components/Media';
import { Empty, cx, useToast } from '../components/ui';

type Reaction = 'like' | 'dislike' | null;

/** True on large screens (1024px+), where "Up next" sits beside the video. */
function useWide() {
  const q = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}
type Loaded = { video: VideoDetail; similar: PublicVideo[]; mine: Reaction };

/**
 * A video's own page: the picture, details, tags, likes and similar videos.
 * Watching happens on the original website, one tap away ("Watch on …" opens it in a new tab).
 */
export default function VideoPage() {
  const { id = '' } = useParams();
  const { toast } = useToast();
  const { settings } = useSettings();
  const wide = useWide();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gate, setGate] = useState(false);
  const [breakAd, setBreakAd] = useState<AdUnit | null>(null);
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const loc = useLocation();
  const dv = data?.video;
  useSeo(
    dv
      ? {
          title: dv.title,
          category: dv.categoryName,
          description: summary(
            dv.description ||
              `Watch ${dv.title}${dv.duration ? ` (${dv.duration})` : ''}${dv.categoryName ? `, a ${dv.categoryName.toLowerCase()} video` : ''}${dv.tags?.length ? ` about ${dv.tags.slice(0, 3).join(', ')}` : ''}. Free to browse on ${settings.siteName}, then watch on ${dv.source || 'the original site'}.`,
          ),
          path: videoPath(dv),
          image: dv.thumbnailUrl,
        }
      : { noindex: true },
  );
  // Arriving from a watch link (?watch=1): offer the sign-up (or a one-tap continue if already signed in).
  useEffect(() => {
    if (dv && params.get('watch') === '1') {
      setGate(true);
      if (!user) trackGate();
      const next = new URLSearchParams(params);
      next.delete('watch');
      setParams(next, { replace: true });
    }
  }, [dv]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the address tidy: /v/<id>/<title-words> (old /v/<id> links still work).
  useEffect(() => {
    if (dv && decodeURIComponent(loc.pathname) !== decodeURIComponent(videoPath(dv))) nav(videoPath(dv) + loc.search, { replace: true });
  }, [dv, loc.pathname, loc.search, nav]);

  useEffect(() => {
    let alive = true;
    setData(null);
    setError('');
    setMore(false);
    window.scrollTo({ top: 0 });
    const v = visitorId();
    api
      .get<Loaded>(`/videos/${encodeURIComponent(id)}${v ? `?visitor=${v}` : ''}`)
      .then((r) => {
        if (!alive) return;
        setData(r);
        remember(r.video); // for "Continue browsing" and picks for you (stays in this browser)
      })
      .catch((e) => alive && setError(e.status === 404 ? 'gone' : e.message));
    return () => {
      alive = false;
    };
  }, [id]);

  if (error === 'gone') {
    return (
      <Empty title="This video is no longer available" icon={<Film className="h-10 w-10" />}>
        <Link to="/" className="mt-4 inline-block rounded-full bg-brand-500 px-5 py-2.5 text-sm font-semibold text-[var(--on-accent)]">Browse videos</Link>
      </Empty>
    );
  }
  if (error) return <Empty title="Couldn't load this video">{error}</Empty>;
  if (!data) {
    return (
      <div className="mx-auto min-h-[100svh] max-w-3xl" aria-busy="true" aria-label="Loading video" data-testid="video-skeleton">
        <div className="skeleton aspect-video rounded-2xl sm:rounded-3xl" />
        <div className="skeleton mt-5 h-6 w-4/5 rounded-full" />
        <div className="skeleton mt-3 h-4 w-2/5 rounded-full" />
        <div className="mt-5 flex gap-2"><div className="skeleton h-11 w-36 rounded-full" /><div className="skeleton h-11 w-24 rounded-full" /></div>
        <div className="skeleton mt-4 h-12 w-full rounded-full" />
      </div>
    );
  }

  const { video: v, similar, mine } = data;
  const tags = v.tags || [];
  const actors = v.actors || [];
  const watch = `/go/${encodeURIComponent(v.id)}`;
  const site = v.source || 'the original site';

  /**
   * Watch: signed-in visitors (or everyone, if sign-up isn't required) go straight to the original site
   * in a new tab. Signed-out visitors get the free sign-up first.
   */
  const openWatch = async () => {
    const tab = window.open('', '_blank'); // opened now, while the tap counts, then pointed at the video
    try {
      const r = await api.post<{ url: string }>(`/videos/${encodeURIComponent(v.id)}/watch`);
      if (tab) { tab.opener = null; tab.location.href = r.url; } else window.location.href = r.url;
      setGate(false);
    } catch (e: any) {
      tab?.close();
      if (e.data?.gate) { setGate(true); trackGate(); } else toast(e.message, 'error');
    }
  };
  /** Before leaving: the “Before the video” ad window, if an ad is set up for it. Otherwise straight to the video. */
  const startWatch = async () => {
    setGate(false);
    if (settings.adsEnabled && settings.adWatchBreak) {
      try {
        const ad = await api.get<AdUnit | null>('/ads/watch_interstitial');
        if (ad) { setBreakAd(ad); return; }
      } catch { /* no ad window: carry on to the video */ }
    }
    openWatch();
  };
  const onWatch = (e: React.MouseEvent) => {
    e.preventDefault();
    if (settings.requireSignupToWatch && !user) { setGate(true); trackGate(); return; }
    startWatch();
  };

  /** Like / dislike: tap again to undo. Shown at once, then confirmed by the server. */
  const react = async (value: 'like' | 'dislike') => {
    const next: Reaction = mine === value ? null : value;
    const visitor = visitorId();
    if (!visitor || busy) return;
    const before = data;
    const bump = (n = 0, on: boolean, off: boolean) => Math.max(0, n + (on ? 1 : 0) - (off ? 1 : 0));
    setData({
      ...data,
      mine: next,
      video: {
        ...v,
        likes: bump(v.likes, next === 'like', mine === 'like'),
        dislikes: bump(v.dislikes, next === 'dislike', mine === 'dislike'),
      },
    });
    setBusy(true);
    try {
      const r = await api.post<{ likes: number; dislikes: number; mine: Reaction }>(`/videos/${encodeURIComponent(v.id)}/react`, { value: next, visitor });
      setData((d) => d && { ...d, mine: r.mine, video: { ...d.video, likes: r.likes, dislikes: r.dislikes } });
    } catch (e: any) {
      setData(before);
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };


  return (
    // Phones: one column. Larger screens: the video on the left, "Up next" on the right (keeps people watching).
    <div data-testid="video-page" className="mx-auto max-w-7xl lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-10">
      <article className="mx-auto w-full max-w-3xl lg:max-w-none">
        {/* The picture is a big "play" button that opens the video where it lives. */}
        <a
          href={watch}
          onClick={onWatch}
          target="_blank"
          rel="noopener noreferrer"
          className="ripple group relative block aspect-video overflow-hidden rounded-2xl bg-zinc-900 shadow-xl shadow-black/40 sm:rounded-3xl"
          aria-label={`Watch “${v.title}” on ${site}`}
          data-testid="video-poster"
        >
          <Thumb src={v.thumbnailUrl} focus={v.thumbFocus} alt="" className="h-full w-full" />
          <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-500 text-[var(--on-accent)] shadow-2xl shadow-black/50 sm:h-20 sm:w-20">
              <Play className="ml-1 h-8 w-8 fill-current sm:h-9 sm:w-9" />
            </span>
          </span>
          {v.duration && <span className="absolute bottom-3 right-3 on-media rounded-md bg-black/80 px-2 py-0.5 text-xs font-semibold">{v.duration}</span>}
        </a>

        {/* Breadcrumbs: where this video sits on the site (also given to search engines) */}
        <nav className="mt-4 flex min-w-0 items-center gap-1 text-xs text-zinc-500" aria-label="Breadcrumb">
          <Link to="/" className="inline-flex min-h-9 shrink-0 items-center hover:text-zinc-300">Home</Link>
          {v.categoryName && (<><span aria-hidden>›</span><Link to={categoryPath(v.category || '')} className="inline-flex min-h-9 shrink-0 items-center hover:text-zinc-300">{v.categoryName}</Link></>)}
          <span aria-hidden>›</span><span className="truncate text-zinc-400">{v.title}</span>
        </nav>
        <h1 className="mt-1.5 text-xl font-bold leading-snug sm:text-2xl">{v.title}</h1>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-sm text-zinc-400">
          {v.creatorName && <span className="font-medium text-zinc-300">{v.creatorName}</span>}
          {v.creatorName && <span aria-hidden>·</span>}
          <span className="inline-flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> {formatViews(v.views)} {v.views === 1 ? 'view' : 'views'}</span>
          {v.createdAt && <><span aria-hidden>·</span><span>{timeAgo(v.createdAt)}</span></>}
          {v.source && <><span aria-hidden className="sm:hidden">·</span><span className="sm:hidden">on {v.source}</span></>}
        </p>

        {/* One row: rate it, then watch it. Nothing else competes for the tap. */}
        <div className="mt-4 flex items-center gap-2">
          <div className="flex shrink-0 overflow-hidden rounded-full border border-zinc-800 bg-zinc-900" role="group" aria-label="Rate this video">
            <button
              type="button"
              onClick={() => react('like')}
              aria-pressed={mine === 'like'}
              data-testid="like"
              className={cx('ripple flex h-12 items-center gap-2 px-3.5 text-sm sm:px-4 font-semibold', mine === 'like' ? 'bg-brand-500 text-[var(--on-accent)]' : 'text-zinc-200 hover:bg-white/[.06]')}
            >
              <ThumbsUp key={`l${mine}`} className={cx('h-4 w-4', mine === 'like' && 'fill-current')} /> {formatViews(v.likes)}
              <span className="sr-only">likes</span>
            </button>
            <span className="w-px bg-zinc-800" aria-hidden />
            <button
              type="button"
              onClick={() => react('dislike')}
              aria-pressed={mine === 'dislike'}
              data-testid="dislike"
              className={cx('ripple flex h-12 items-center gap-2 px-3.5 text-sm sm:px-4 font-semibold', mine === 'dislike' ? 'bg-zinc-200 text-zinc-950' : 'text-zinc-200 hover:bg-white/[.06]')}
            >
              <ThumbsDown key={`d${mine}`} className={cx('h-4 w-4', mine === 'dislike' && 'fill-current')} /> {formatViews(v.dislikes)}
              <span className="sr-only">dislikes</span>
            </button>
          </div>
          <a
            href={watch}
          onClick={onWatch}
            target="_blank"
            rel="noopener noreferrer"
            className="ripple flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-brand-500 px-5 text-[15px] font-bold text-[var(--on-accent)] shadow-lg shadow-brand-500/20 transition-colors hover:bg-brand-400 sm:flex-none sm:px-7"
            data-testid="watch"
          >
            <span className="truncate"><span className="sm:hidden">Watch now</span><span className="hidden sm:inline">Watch on {site}</span></span> <ExternalLink className="h-4 w-4 shrink-0" />
          </a>
        </div>

        {(v.categoryName || tags.length > 0 || actors.length > 0) && (
          <div className="scrollbar-none -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" aria-label="Tags">
            {v.categoryName && (
              <Link to={categoryPath(v.category || '')} className="ripple shrink-0 rounded-lg bg-brand-500/15 inline-flex min-h-11 items-center px-3 text-sm sm:min-h-8 font-medium text-brand-300 transition-colors hover:bg-brand-500/25">
                {v.categoryName}
              </Link>
            )}
            {tags.slice(0, 12).map((t) => (
              <Link key={t} to={tagPath(t)} className="ripple shrink-0 rounded-lg border border-zinc-700/80 inline-flex min-h-11 items-center px-3 text-sm sm:min-h-8 text-zinc-300 transition-colors hover:bg-white/[.06] hover:text-white">
                #{t}
              </Link>
            ))}
            {actors.map((actor) => (
              <Link key={actor} to={actorPath(actor)} data-testid="actor-link" className="ripple shrink-0 rounded-lg border border-brand-500/30 inline-flex min-h-11 items-center px-3 text-sm sm:min-h-8 text-brand-200 transition-colors hover:bg-brand-500/10">
                {actor}
              </Link>
            ))}
          </div>
        )}

        <AdSlot slot="banner_300x100" className="mt-4" />

        {v.description && (
          <div className="mt-4 rounded-2xl bg-zinc-900/60 px-4 py-3 text-sm leading-relaxed text-zinc-300">
            <p className={cx('whitespace-pre-line', !more && 'line-clamp-2')}>{v.description}</p>
            {v.description.length > 110 && (
              <button type="button" onClick={() => setMore((m) => !m)} className="mt-1 font-semibold text-zinc-100">
                {more ? 'Show less' : 'Show more'}
              </button>
            )}
          </div>
        )}
        {wide && <AdSlot slot="home_mid" className="mt-8" />}
      </article>

      {similar.length > 0 && (
        <aside aria-labelledby="similar-title" className="mt-8 lg:mt-0">
          <h2 id="similar-title" className="mb-3 text-lg font-bold">Up next</h2>
          {/* A compact list: picture + title side by side, so more videos fit on every screen. */}
          <ul className="space-y-1" data-testid="up-next">
            {similar.slice(0, 8).map((s) => (
              <li key={s.id}>
                <Link to={videoPath(s)} className="ripple group -mx-1.5 flex gap-3 rounded-xl p-1.5 transition-colors hover:bg-white/[.04]">
                  <span className="relative shrink-0 overflow-hidden rounded-lg">
                    <Thumb src={s.thumbnailUrl} focus={s.thumbFocus} alt="" className="aspect-video w-[148px] sm:w-[168px] lg:w-[150px]" />
                    {s.duration && <span className="absolute bottom-1 right-1 on-media rounded bg-black/80 px-1 text-[11px] font-medium">{s.duration}</span>}
                  </span>
                  <span className="min-w-0 py-0.5">
                    <span className="line-clamp-2 text-sm font-semibold leading-snug group-hover:text-brand-300">{s.title}</span>
                    <span className="mt-1 block truncate text-xs text-zinc-500">{[s.creatorName, `${formatViews(s.views)} views`].filter(Boolean).join(' · ')}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      )}
      <div className="mt-6 lg:col-start-2"><AdSlot slot="banner_300x250" /></div>
      {/* Phones and tablets: the ad comes after "Up next", so the next videos are seen first. */}
      {!wide && <AdSlot slot="home_mid" className="mt-8" />}

      <SignupGate open={gate} onClose={() => setGate(false)} video={v} site={site} onContinue={startWatch} />
      <WatchBreak ad={breakAd} video={v} site={site} onClose={() => setBreakAd(null)} onContinue={() => { setBreakAd(null); openWatch(); }} />

      {similar.length > 8 && (
        <section aria-labelledby="more-title" className="mt-10 lg:col-span-2">
          <h2 id="more-title" className="mb-4 text-lg font-bold">More to watch</h2>
          <VideoGrid items={similar.slice(8)} />
        </section>
      )}
    </div>
  );
}
