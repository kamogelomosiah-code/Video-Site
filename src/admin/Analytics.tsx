import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, CalendarDays, Info, Lightbulb, Minus } from 'lucide-react';
import { api } from '../lib/api';
import { usePageTitle } from '../lib/settings';
import { useFetch } from '../lib/utils';
import { Alert, Spinner, cx } from '../components/ui';

type Day = { day: string; visitors: number; pv: number; videoViews: number; clicks: number; signups: number; likes: number };
type Report = {
  days: number; from: string; to: string;
  series: Day[];
  totals: Record<string, number>;
  before: Record<string, number>;
  rates: { pagesPerVisit: number; clickRate: number; returningShare: number; signupRate: number; gateConversion: number; mobileShare: number };
  topVideos: Array<{ id: string; title: string; views: number; clicks: number; ctr: number; likes: number }>;
  topSearches: Array<{ q: string; count: number; zero: number }>;
  zeroSearches: Array<{ q: string; count: number; zero: number }>;
  referrers: Array<{ host: string; count: number }>;
  coverage: number | null;
  visits: {
    count: number; live: number; avgMs: number; avgEngagedMs: number; avgPages: number; bounceRate: number; avgScroll: number;
    browsers: Named[]; os: Named[]; entry: Named[]; exit: Named[]; campaigns: Named[]; languages: Named[]; countries: Named[];
    recent: Array<{ start: string; last: string; pages: number; paths: string[]; ref: string; dev: string; browser: string; os: string; country: string; engagedMs: number; live: boolean }>;
  };
};
type Named = { name: string; count: number };
const dur = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };
const ago = (iso: string) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? 'now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

// One series per chart, in one hue (brand amber, the step that passes the dark-surface checks).
const MARK = 'var(--color-brand-500)';
const fmt = (n: number) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : Math.round(n).toLocaleString());
const pct = (n: number) => `${(n * 100).toFixed(n > 0 && n < 0.1 ? 1 : 0)}%`;
const shortDay = (iso: string) => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** A headline number with its change against the period before. */
function Stat({ label, value, now, before, hint, explain }: { label: string; value: string; now?: number; before?: number; hint?: string; explain?: string }) {
  const change = before !== undefined && now !== undefined && before > 0 ? (now - before) / before : null;
  const Icon = change === null || Math.abs(change) < 0.005 ? Minus : change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="flex flex-col rounded-2xl border border-zinc-900 bg-zinc-950 p-5" data-testid="stat">
      <p className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">{label}{explain && <span title={explain} className="text-zinc-600"><Info className="h-3.5 w-3.5" aria-hidden /></span>}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums tracking-tight">{value}</p>
      <p className="mt-1 flex items-center gap-1 text-xs text-zinc-500">
        {change !== null ? (
          <><Icon className={cx('h-3.5 w-3.5', change > 0.005 ? 'text-emerald-400' : change < -0.005 ? 'text-red-400' : 'text-zinc-500')} aria-hidden />
          <span className="text-zinc-300">{change > 0 ? '+' : ''}{(change * 100).toFixed(0)}%</span> vs previous period</>
        ) : hint ? hint : <span>nothing to compare with yet</span>}
      </p>
      {explain && <p className="mt-3 border-t border-zinc-900 pt-3 text-xs leading-relaxed text-zinc-500">{explain}</p>}
    </div>
  );
}

/** A daily line with a soft fill. Hover (or arrow keys) shows the day's value; there is a table view too. */
function DailyChart({ title, data, field, explain }: { title: string; data: Day[]; field: keyof Day; explain?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(300);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = 160, padL = 36, padR = 8, padT = 10, padB = 22;
  const vals = data.map((d) => Number(d[field]) || 0);
  const max = Math.max(1, ...vals);
  const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))); return Math.ceil(max / p) * p; })();
  const x = (i: number) => padL + (data.length <= 1 ? 0 : (i / (data.length - 1)) * (w - padL - padR));
  const y = (v: number) => padT + (1 - v / nice) * (h - padT - padB);
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = `${line}L${x(vals.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
  const total = vals.reduce((a, b) => a + b, 0);
  const pick = (clientX: number) => {
    const r = wrap.current!.getBoundingClientRect();
    const i = Math.round(((clientX - r.left - padL) / (w - padL - padR)) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };
  const hi = hover ?? null;
  return (
    <section className="min-w-0 rounded-2xl border border-zinc-900 bg-zinc-950 p-5" aria-label={title} data-testid="daily-chart">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <button type="button" onClick={() => setTable((t) => !t)} className="inline-flex min-h-9 items-center text-xs text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline">{table ? 'Show chart' : 'Show table'}</button>
      </div>
      {explain && <p className="mb-1 text-xs text-zinc-500">{explain}</p>}
      <p className="mb-3 text-xs text-zinc-400">{fmt(total)} in total{hi !== null ? '' : ` · most on ${shortDay(data[vals.indexOf(Math.max(...vals))]?.day || data[0].day)}`}</p>
      {table ? (
        <div className="max-h-48 overflow-y-auto text-sm">
          <table className="w-full"><tbody>
            {[...data].reverse().map((d) => (
              <tr key={d.day} className="border-b border-zinc-900"><td className="py-1 text-zinc-400">{shortDay(d.day)}</td><td className="py-1 text-right tabular-nums">{fmt(Number(d[field]) || 0)}</td></tr>
            ))}
          </tbody></table>
        </div>
      ) : (
        <div
          ref={wrap}
          className="relative w-full touch-pan-y outline-none"
          tabIndex={0}
          role="img"
          aria-label={`${title}: ${fmt(total)} over ${data.length} days`}
          onPointerMove={(e) => pick(e.clientX)}
          onPointerDown={(e) => pick(e.clientX)}
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setHover((v) => Math.max(0, (v ?? data.length) - 1));
            if (e.key === 'ArrowRight') setHover((v) => Math.min(data.length - 1, (v ?? -1) + 1));
          }}
          onBlur={() => setHover(null)}
        >
          {/* The drawing takes the box's width (measured), so it fits any screen. */}
          <svg width="100%" height={h} viewBox={`0 0 ${w} ${h}`} className="block">
            {[0, 0.5, 1].map((t) => (
              <g key={t}>
                <line x1={padL} x2={w - padR} y1={y(nice * t)} y2={y(nice * t)} style={{ stroke: 'var(--chart-grid)' }} strokeWidth={1} />
                <text x={padL - 6} y={y(nice * t) + 4} textAnchor="end" fontSize="10" style={{ fill: 'var(--chart-text)' }}>{fmt(nice * t)}</text>
              </g>
            ))}
            {[0, Math.floor((data.length - 1) / 2), data.length - 1].map((i) => (
              <text key={i} x={x(i)} y={h - 6} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fontSize="10" style={{ fill: 'var(--chart-text)' }}>{shortDay(data[i].day)}</text>
            ))}
            <path d={area} style={{ fill: MARK }} opacity={0.14} />
            <path d={line} fill="none" style={{ stroke: MARK }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {hi !== null && (
              <>
                <line x1={x(hi)} x2={x(hi)} y1={padT} y2={y(0)} style={{ stroke: 'var(--chart-text)' }} strokeWidth={1} strokeDasharray="3 3" />
                <circle cx={x(hi)} cy={y(vals[hi])} r={4.5} style={{ fill: MARK, stroke: 'var(--color-zinc-950)' }} strokeWidth={2} />
              </>
            )}
          </svg>
          {hi !== null && (
            <div className="pointer-events-none absolute top-0 rounded-lg border border-zinc-800 bg-zinc-950/95 px-2.5 py-1.5 text-xs shadow-xl" style={{ left: Math.min(Math.max(x(hi) - 50, 0), w - 110) }} role="status">
              <span className="block text-sm font-bold tabular-nums text-zinc-50">{fmt(vals[hi])}</span>
              <span className="text-zinc-400">{shortDay(data[hi].day)}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Visitors → video views → click-outs → sign-ups: how far people get. */
function Funnel({ steps }: { steps: Array<{ label: string; value: number }> }) {
  const max = Math.max(1, ...steps.map((s) => s.value));
  return (
    <section className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5" aria-label="Funnel" data-testid="funnel">
      <h3 className="text-sm font-semibold">From visit to video</h3>
      <p className="mb-4 mt-1 text-xs text-zinc-500">How far people get, step by step. A big drop between two steps shows where you lose them.</p>
      <ol className="space-y-2.5">
        {steps.map((s, i) => (
          <li key={s.label}>
            <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
              <span className="text-zinc-300">{s.label}</span>
              <span className="tabular-nums"><b className="text-zinc-50">{fmt(s.value)}</b>{i > 0 && steps[i - 1].value > 0 && s.value <= steps[i - 1].value && <span className="ml-2 text-xs text-zinc-500">{pct(s.value / steps[i - 1].value)} of previous</span>}</span>
            </div>
            <div className="h-2.5 rounded-full bg-zinc-900"><div className="h-full rounded-full" style={{ width: `${Math.max(1.5, (s.value / max) * 100)}%`, background: MARK }} /></div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function List({ title, rows, empty, testid, explain }: { title: string; rows: Array<{ label: string; value: string; sub?: string }>; empty: string; testid?: string; explain?: string }) {
  return (
    <section className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5" data-testid={testid}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {explain && <p className="mt-1 text-xs text-zinc-500">{explain}</p>}
      <div className="mb-1 mt-3" />
      {rows.length ? (
        <ol className="divide-y divide-zinc-900 text-sm">
          {rows.map((r, i) => (
            <li key={i} className="flex items-center gap-3 py-2">
              <span className="w-5 shrink-0 text-xs tabular-nums text-zinc-600">{i + 1}</span>
              <span className="min-w-0 flex-1"><span className="line-clamp-1">{r.label}</span>{r.sub && <span className="block text-xs text-zinc-500">{r.sub}</span>}</span>
              <span className="shrink-0 tabular-nums text-zinc-200">{r.value}</span>
            </li>
          ))}
        </ol>
      ) : <p className="py-4 text-sm text-zinc-500">{empty}</p>}
    </section>
  );
}

const PERIODS = [7, 14, 30] as const;
const rangeLabel = (from: string, to: string) => `${shortDay(from)} – ${shortDay(to)}`;
const change = (now = 0, before = 0) => (before > 0 ? (now - before) / before : null);
const trend = (c: number | null) => (c === null ? '' : Math.abs(c) < 0.05 ? 'about the same as' : c > 0 ? `up ${Math.round(c * 100)}% on` : `down ${Math.round(-c * 100)}% on`);

/** The numbers, said in plain words, with what to look at next. */
function Summary({ data, days }: { data: Report; days: number }) {
  const t = data.totals;
  const b = data.before;
  if (!t.uniqueVisitors && !t.pv) {
    return (
      <section className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5 sm:p-6" data-testid="summary">
        <h2 className="flex items-center gap-2 font-semibold"><Lightbulb className="h-4 w-4 text-brand-400" /> In plain words</h2>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">
          No visits were recorded in the last {days} days. Numbers appear here once people use the site. You and other admins aren’t counted, and neither are search-engine robots, so open the site in a private window or on your phone to see yourself show up.
        </p>
      </section>
    );
  }
  const lines: string[] = [];
  const vc = change(t.visitors, b.visitors);
  lines.push(`${fmt(t.uniqueVisitors)} ${t.uniqueVisitors === 1 ? 'person' : 'people'} visited in the last ${days} days${vc !== null ? `, ${trend(vc)} the ${days} days before` : ''}. Together they opened ${fmt(t.pv)} pages (${data.rates.pagesPerVisit.toFixed(1)} per visit).`);
  if (t.videoViews) lines.push(`Videos were opened ${fmt(t.videoViews)} times, and ${pct(data.rates.clickRate)} of those went on to watch on the original site (${fmt(t.clicks)} click-outs).`);
  else lines.push('Nobody opened a video page yet. Trending videos and the home-page pictures are the quickest way to get the first clicks.');
  if (data.topVideos[0]) lines.push(`The most-opened video was “${data.topVideos[0].title}” with ${fmt(data.topVideos[0].views)} views.`);
  if (data.rates.returningShare) lines.push(`${pct(data.rates.returningShare)} of visitors had been before, which shows how many come back.`);
  const tips: string[] = [];
  if (data.visits.bounceRate > 0.6) tips.push(`${pct(data.visits.bounceRate)} leave after one page. Strong pictures and clear titles on the home page help people find a second video.`);
  if (data.zeroSearches.length) tips.push(`People searched for “${data.zeroSearches[0].q}” and found nothing. Adding videos for that is an easy win.`);
  if (data.rates.mobileShare > 0.5) tips.push(`${pct(data.rates.mobileShare)} of visits are on phones, so check new videos look good on a small screen.`);
  if (t.gateShown && data.rates.gateConversion < 0.1) tips.push(`Only ${pct(data.rates.gateConversion)} of people asked to sign up actually did. A shorter sign-up message may help.`);
  return (
    <section className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5 sm:p-6" data-testid="summary">
      <h2 className="flex items-center gap-2 font-semibold"><Lightbulb className="h-4 w-4 text-brand-400" /> In plain words</h2>
      <div className="mt-2 space-y-1.5 text-sm leading-relaxed text-zinc-300">{lines.map((l) => <p key={l}>{l}</p>)}</div>
      {tips.length > 0 && (
        <ul className="mt-4 space-y-1.5 border-t border-zinc-900 pt-4 text-sm text-zinc-400">
          {tips.map((x) => <li key={x} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-500" aria-hidden />{x}</li>)}
        </ul>
      )}
    </section>
  );
}

function SectionHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="pt-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-zinc-500">{children}</p>
    </div>
  );
}

export default function Analytics() {
  usePageTitle('Admin · Analytics');
  const [days, setDays] = useState<number>(() => { const d = Number(sessionStorage.getItem('analytics_days')); return (PERIODS as readonly number[]).includes(d) ? d : 7; });
  const pick = (d: number) => { setDays(d); try { sessionStorage.setItem('analytics_days', String(d)); } catch { /* ignore */ } };
  const { data, loading, error } = useFetch(() => api.get<Report>(`/admin/analytics?days=${days}`), [days]);
  const t = data?.totals || {};
  const b = data?.before || {};
  return (
    <div className="space-y-5" data-testid="analytics">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">Analytics</h1>
          <p className="text-sm text-zinc-400">How people use your site. Real visitors only: robots and admins aren’t counted, and no cookies or outside trackers are used.</p>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-1.5 sm:items-end">
          <div className="inline-flex rounded-full border border-zinc-800 bg-zinc-900/80 p-1" role="radiogroup" aria-label="Time period" data-testid="period">
            {PERIODS.map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={days === d}
                onClick={() => pick(d)}
                className={cx('ripple h-11 min-w-[5.5rem] rounded-full px-4 text-sm font-medium sm:h-9 transition-colors duration-200', days === d ? 'bg-brand-500 text-[var(--on-accent)] shadow-sm' : 'text-zinc-400 hover:bg-white/[.05] hover:text-white')}
              >
                {d} days
              </button>
            ))}
          </div>
          {data && <p className="flex items-center gap-1.5 pr-1 text-xs text-zinc-500"><CalendarDays className="h-3.5 w-3.5" /> {rangeLabel(data.from, data.to)} · compared with the {days} days before</p>}
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {loading && !data ? <Spinner /> : data && (
        <div className={cx('space-y-5 transition-opacity', loading && 'opacity-60')}>
          <Summary data={data} days={days} />

          <SectionHead title="Traffic">Who came, and what they looked at. The arrows compare with the {days} days before.</SectionHead>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="Visitors" value={fmt(t.uniqueVisitors)} now={t.visitors} before={b.visitors} explain="Different people (devices) who opened the site. Someone who visits three times counts once." />
            <Stat label="Page views" value={fmt(t.pv)} now={t.pv} before={b.pv} explain="Every page opened, including the same person opening several pages." />
            <Stat label="Video views" value={fmt(t.videoViews)} now={t.videoViews} before={b.videoViews} explain="Times a video’s page on your site was opened." />
            <Stat label="Click-outs to videos" value={fmt(t.clicks)} now={t.clicks} before={b.clicks} explain="Times someone pressed Watch and went to the video’s original website." />
            <Stat label="Pages per visit" value={data.rates.pagesPerVisit.toFixed(1)} hint={`${fmt(t.sessions)} visits`} explain="How many pages a visit opens on average. Higher means people keep browsing." />
            <Stat label="Returning visitors" value={pct(data.rates.returningShare)} hint={`${fmt(t.returning)} came back`} explain="Share of visitors who had been to the site before. A sign people like it." />
            <Stat label="Sign-ups" value={fmt(t.signups)} now={t.signups} before={b.signups} explain="New accounts created in this period." />
            <Stat label="Watch click rate" value={pct(data.rates.clickRate)} hint="video views that went on to watch" explain="Of the people who opened a video page, how many pressed Watch. Good titles and pictures raise it." />
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <DailyChart title="Visitors per day" data={data.series} field="visitors" explain="Different people each day." />
            <DailyChart title="Video views per day" data={data.series} field="videoViews" explain="Video pages opened each day." />
            <DailyChart title="Click-outs per day" data={data.series} field="clicks" explain="Trips to the original website each day." />
          </div>

          <SectionHead title="Engagement">What people do once they are here.</SectionHead>
          <div className="grid gap-3 lg:grid-cols-2">
            <Funnel steps={[
              { label: 'Visitors', value: t.uniqueVisitors },
              { label: 'Opened a video', value: t.videoViews },
              { label: 'Asked to sign up', value: t.gateShown },
              { label: 'Signed up', value: t.signups },
              { label: 'Went to watch', value: t.clicks },
            ]} />
            <section className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5">
              <h3 className="text-sm font-semibold">Engagement</h3>
              <p className="mb-4 mt-1 text-xs text-zinc-500">Small signals of interest, and where your visitors are.</p>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
                <Metric label="Sign-up rate" value={pct(data.rates.signupRate)} explain="Visitors who created an account." />
                <Metric label="Sign-up box → account" value={pct(data.rates.gateConversion)} explain="Of those shown the sign-up box, how many signed up." />
                <Metric label="Likes / dislikes" value={`${fmt(t.likes)} / ${fmt(t.dislikes)}`} explain="Thumbs up and down on videos." />
                <Metric label="Searches" value={fmt(t.searches)} explain={`${t.searches ? pct(t.zeroSearches / t.searches) : '0%'} of searches found nothing.`} />
                <Metric label="On phones" value={pct(data.rates.mobileShare)} explain="Visits from phones rather than computers." />
                <Metric label="New visitors" value={fmt(t.newVisitors)} explain="People here for the first time." />
              </dl>
            </section>
          </div>

          <SectionHead title="Content and searches">Which videos work, and what people are looking for.</SectionHead>
          <List
            title="Top videos"
            testid="top-videos"
            explain="Most-opened videos. Click rate is how many viewers went on to watch."
            empty="No video views yet."
            rows={data.topVideos.map((v) => ({ label: v.title, value: `${fmt(v.views)} views`, sub: `${fmt(v.clicks)} click-outs · ${pct(v.ctr)} click rate · ${fmt(v.likes)} likes` }))}
          />
          <div className="grid gap-3 lg:grid-cols-3">
            <List title="What people search for" explain="The words typed into the search box." testid="top-searches" empty="No searches yet." rows={data.topSearches.map((s) => ({ label: s.q, value: fmt(s.count) }))} />
            <List title="Searches that found nothing" explain="Ideas for videos to add next." testid="zero-searches" empty="Every search found something." rows={data.zeroSearches.map((s) => ({ label: s.q, value: fmt(s.zero), sub: 'add videos for this' }))} />
            <List title="Where visitors come from" explain="The website that sent them. “Direct” means typed in or bookmarked." testid="referrers" empty="No visits yet." rows={data.referrers.map((r) => ({ label: r.host === 'direct' ? 'Direct / bookmarks' : r.host, value: fmt(r.count) }))} />
          </div>

          <Visits data={data} t={t} />
        </div>
      )}
    </div>
  );
}

function Metric({ label, value, explain }: { label: string; value: string; explain: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-zinc-400">{label}</dt>
      <dd className="text-lg font-bold tabular-nums">{value}</dd>
      <dd className="text-xs text-zinc-500">{explain}</dd>
    </div>
  );
}

/** Every visit, from the first page to the last: how long, how deep, and what it was on. */
function Visits({ data, t }: { data: Report; t: Record<string, number> }) {
  const v = data.visits;
  const named = (rows: Named[]) => rows.map((r) => ({ label: r.name, value: fmt(r.count), sub: v.count ? pct(r.count / v.count) : undefined }));
  return (
    <section className="space-y-3" data-testid="visits">
      <SectionHead title="Visits">A visit is one sitting: from the first page someone opens until they leave (or are idle for 30 minutes).</SectionHead>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="On the site now" value={fmt(v.live)} hint="active in the last 5 minutes" explain="People with the site open right now." />
        <Stat label="Visits" value={fmt(v.count)} hint={`${v.avgPages.toFixed(1)} pages each`} explain="Separate sittings. One person can make several visits." />
        <Stat label="Average visit" value={dur(v.avgMs)} hint={`${dur(v.avgEngagedMs)} actually looking`} explain="How long a visit lasts. “Actually looking” leaves out time the tab was in the background." />
        <Stat label="Left after one page" value={pct(v.bounceRate)} hint={`scrolled ${Math.round(v.avgScroll)}% down on average`} explain="Visits that opened one page and left. Lower is better." />
      </div>
      {data.coverage !== null && (
        <p className="text-xs text-zinc-500" data-testid="coverage">
          The server answered {fmt(t.serverHits)} page loads from people ({fmt(t.botHits)} more from search robots); the in-page tracking saw {pct(data.coverage)} of them.
          The rest are mostly visitors with ad blockers or scripts turned off.
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-3">
        <List title="First page of a visit" explain="Where visits start." testid="entry-pages" empty="No visits yet." rows={named(v.entry)} />
        <List title="Last page before leaving" explain="Where visits end." testid="exit-pages" empty="No visits yet." rows={named(v.exit)} />
        <List title="Campaigns (utm links)" explain="Visits from links you tagged with ?utm_campaign=." testid="campaigns" empty="No tagged links used yet." rows={named(v.campaigns)} />
        <List title="Browsers" testid="browsers" empty="No visits yet." rows={named(v.browsers)} />
        <List title="Systems" testid="systems" empty="No visits yet." rows={named(v.os)} />
        <List title={v.countries.length ? 'Countries' : 'Languages'} testid="places" empty="No visits yet." rows={named(v.countries.length ? v.countries : v.languages)} />
      </div>
      <section className="rounded-2xl border border-zinc-900 bg-zinc-950 p-5" data-testid="recent-visits">
        <h3 className="text-sm font-semibold">Latest visits</h3>
        <p className="mb-3 mt-1 text-xs text-zinc-500">The most recent sittings, with the pages each one opened, in order.</p>
        {v.recent.length ? (
          <ul className="divide-y divide-zinc-900 text-sm">
            {v.recent.map((r, i) => (
              <li key={i} className="py-2">
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-400">
                  {r.live && <span className="rounded-full bg-emerald-500/15 px-2 text-emerald-300">live</span>}
                  <span>{ago(r.last)}</span><span>· {r.pages} page{r.pages === 1 ? '' : 's'}</span><span>· {dur(Math.max(r.engagedMs, Date.parse(r.last) - Date.parse(r.start)))}</span>
                  <span>· {r.browser} on {r.os}{r.dev === 'mobile' ? ' (phone)' : ''}</span>{r.country && <span>· {r.country}</span>}
                  <span>· from {r.ref === 'direct' ? 'direct' : r.ref}</span>
                </div>
                <p className="mt-0.5 truncate text-zinc-300">{r.paths.join(' → ')}</p>
              </li>
            ))}
          </ul>
        ) : <p className="py-4 text-sm text-zinc-500">No visits yet.</p>}
      </section>
    </section>
  );
}
