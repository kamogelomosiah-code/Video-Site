import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Github, Mail, MapPin, Pin, RefreshCw, Search, Braces, Star } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ago, Chip, Preview, StatusDot, useLoad, type Profile, type Project } from './shared';

export default function Overview() {
  const { isAdmin } = useAuth();
  const profile = useLoad<Profile>('/me/profile');
  const projects = useLoad<{ items: Project[]; user: string }>('/me/projects', [isAdmin]);
  const github = useLoad<{ ok: boolean; user: string; name?: string; avatar?: string; url?: string; publicRepos?: number; error?: string; tokenSet?: boolean; rate?: { remaining: number; limit: number } }>('/me/github', [isAdmin]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'live' | 'down' | 'recent'>('all');
  const items = projects.data?.items || [];
  const me = profile.data;

  const stats = useMemo(() => {
    const live = items.filter((p) => p.liveUrl);
    return {
      total: items.length,
      up: live.filter((p) => p.status?.up).length,
      live: live.length,
      down: live.filter((p) => p.status && !p.status.up).length,
      week: items.filter((p) => Date.now() - Date.parse(p.updatedAt) < 7 * 86400e3).length,
    };
  }, [items]);

  const shown = items.filter((p) => {
    if (q && !`${p.title} ${p.description} ${p.language} ${p.topics.join(' ')}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === 'live') return p.status?.up;
    if (filter === 'down') return p.status && !p.status.up;
    if (filter === 'recent') return Date.now() - Date.parse(p.updatedAt) < 30 * 86400e3;
    return true;
  });

  return (
    <div className="animate-page">
      {/* Who */}
      <section className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          {me ? (
            <>
              <div className="flex items-center gap-4">
                {github.data?.avatar && <img src={github.data.avatar} alt="" width={64} height={64} className="h-16 w-16 rounded-2xl ring-1 ring-white/10" />}
                <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{me.name}</h1>
              </div>
              <p className="mt-1 text-brand-300">{me.profession}</p>
              <p className="mt-3 text-sm leading-relaxed text-zinc-400">{me.overview}</p>
              <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                {me.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{me.location}</span>}
                <a href={`mailto:${me.email}`} className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.06] px-3.5 text-zinc-200 hover:bg-white/[.1] sm:h-8 sm:px-3"><Mail className="h-3.5 w-3.5" />Email</a>
                {me.links?.map((l) => (
                  <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.06] px-3.5 text-zinc-200 hover:bg-white/[.1] sm:h-8 sm:px-3">
                    {/github/i.test(l.url) ? <Github className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}{l.label}
                  </a>
                ))}
              </div>
            </>
          ) : (
            <div className="space-y-3"><div className="skeleton h-9 w-64 rounded-full" /><div className="skeleton h-4 w-96 max-w-full rounded-full" /></div>
          )}
        </div>
        {isAdmin && (
          <Link to="/me/api" className="ripple inline-flex h-11 shrink-0 items-center gap-2 self-start rounded-full bg-brand-500 px-5 text-sm font-semibold text-[var(--on-accent)] shadow-lg shadow-brand-500/20 sm:self-auto">
            <Braces className="h-4 w-4" /> Your API
          </Link>
        )}
      </section>

      {/* GitHub connection */}
      {github.data && (
        <section className="mt-6 flex flex-wrap items-center gap-2 text-xs" data-testid="github-status">
          {github.data.ok ? (
            <a href={github.data.url} target="_blank" rel="noopener noreferrer" className="ripple inline-flex h-8 items-center gap-2 rounded-full bg-emerald-500/10 px-3 text-emerald-300 hover:bg-emerald-500/15">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Connected to GitHub · @{github.data.user} · {github.data.publicRepos} public repos
            </a>
          ) : (
            <span className="inline-flex h-8 items-center gap-2 rounded-full bg-red-500/10 px-3 text-red-300"><span className="h-2 w-2 rounded-full bg-red-400" />{github.data.error}</span>
          )}
          {isAdmin && github.data.ok && (
            <span className="text-zinc-500">
              {github.data.tokenSet ? 'Token set: private repos included' : 'No GITHUB_TOKEN: public repos only'}
              {github.data.rate && ` · ${github.data.rate.remaining}/${github.data.rate.limit} GitHub requests left this hour`}
            </span>
          )}
        </section>
      )}

      {/* Numbers */}
      <section className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="stats">
        {[
          ['Projects', stats.total],
          ['Live sites up', `${stats.up}/${stats.live}`],
          ['Down now', stats.down],
          ['Updated this week', stats.week],
        ].map(([label, value]) => (
          <div key={label as string} className="rounded-2xl bg-white/[.03] px-4 py-3.5 ring-1 ring-white/[.06]">
            <div className={`text-2xl font-semibold tabular-nums ${label === 'Down now' && stats.down ? 'text-red-400' : ''}`}>{projects.data ? value : '–'}</div>
            <div className="mt-0.5 text-xs text-zinc-400">{label}</div>
          </div>
        ))}
      </section>

      {/* Find */}
      <section className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" className="h-11 w-full rounded-full border border-white/[.08] bg-white/[.03] pl-10 pr-4 text-sm outline-none placeholder:text-zinc-500 focus:border-brand-400/60" />
        </label>
        <div className="flex gap-1.5 overflow-x-auto">
          {(['all', 'live', 'down', 'recent'] as const).map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} className={`ripple h-11 shrink-0 rounded-full px-4 text-sm font-medium capitalize sm:h-9 sm:px-3.5 sm:text-xs ${filter === f ? 'bg-white text-zinc-950' : 'bg-white/[.05] text-zinc-300 hover:bg-white/[.09]'}`}>
              {f === 'recent' ? 'This month' : f}
            </button>
          ))}
          <button type="button" onClick={projects.reload} aria-label="Refresh" className="ripple flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/[.05] sm:h-9 sm:w-9 text-zinc-300 hover:bg-white/[.09]"><RefreshCw className="h-4 w-4" /></button>
        </div>
      </section>

      {/* Cards */}
      {projects.error && <p className="mt-6 rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-red-300">{projects.error}</p>}
      <section className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="project-grid">
        {!projects.data && !projects.error && Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton aspect-[4/3] rounded-3xl" />)}
        {shown.map((p) => (
          <Link key={p.name} to={`/me/p/${encodeURIComponent(p.name)}`} data-testid="project-card" className="group flex flex-col overflow-hidden rounded-3xl bg-white/[.03] ring-1 ring-white/[.06] transition-[transform,box-shadow,background-color] duration-300 hover:-translate-y-0.5 hover:bg-white/[.05] hover:shadow-2xl hover:shadow-black/40">
            <div className="relative">
              <Preview p={p} className="aspect-[16/10]" />
              <div className="absolute left-3 top-3 flex gap-1.5">
                {p.pinned && <span className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-950/80 text-brand-300 backdrop-blur"><Pin className="h-3.5 w-3.5" /></span>}
                {isAdmin && p.hidden && <span className="rounded-full bg-zinc-950/80 px-2.5 py-1 text-[11px] text-zinc-300 backdrop-blur">Hidden</span>}
                {p.private && <span className="rounded-full bg-zinc-950/80 px-2.5 py-1 text-[11px] text-zinc-300 backdrop-blur">Private</span>}
              </div>
            </div>
            <div className="flex flex-1 flex-col p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="truncate font-semibold capitalize">{p.title}</h2>
                <StatusDot s={p.status} />
              </div>
              <p className="mt-1 line-clamp-2 text-sm text-zinc-400">{p.description || p.note || 'No description yet.'}</p>
              <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4 text-xs text-zinc-500">
                {p.language && <Chip>{p.language}</Chip>}
                {p.stars > 0 && <span className="inline-flex items-center gap-1"><Star className="h-3 w-3" />{p.stars}</span>}
                <span className="ml-auto">Updated {ago(p.updatedAt)}</span>
              </div>
            </div>
          </Link>
        ))}
      </section>
      {projects.data && !shown.length && <p className="mt-10 text-center text-sm text-zinc-500">No projects match.</p>}
    </div>
  );
}
