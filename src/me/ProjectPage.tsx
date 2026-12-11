import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CircleDot, ExternalLink, GitPullRequest, Eye, EyeOff, GitCommitHorizontal, Github, Pin, PinOff, Tag } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, Chip, fmtDate, Markdown, Preview, StatusDot, useLoad, type ProjectDetail } from './shared';

export default function ProjectPage() {
  const { name = '' } = useParams();
  const { isAdmin } = useAuth();
  const { data: p, error, setData } = useLoad<ProjectDetail>(`/me/projects/${encodeURIComponent(name)}`, [isAdmin]);
  const [tab, setTab] = useState<'changes' | 'history' | 'about'>('changes');

  // Changes grouped by day, newest first.
  const days = useMemo(() => {
    const m = new Map<string, ProjectDetail['changelog']>();
    for (const c of p?.changelog || []) {
      const d = fmtDate(c.date);
      m.set(d, [...(m.get(d) || []), c]);
    }
    return [...m.entries()];
  }, [p]);

  useEffect(() => { document.title = p ? `${p.title} – Kamo's projects` : document.title; }, [p]);

  if (error) return <div className="py-20 text-center text-sm text-zinc-400">{error} <Link to="/me" className="text-brand-400">Back to projects</Link></div>;
  if (!p) return <div className="space-y-4"><div className="skeleton h-6 w-40 rounded-full" /><div className="skeleton aspect-[16/7] rounded-3xl" /></div>;

  return (
    <div className="animate-page" data-testid="project-page">
      <Link to="/me" className="ripple -ml-2 inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm sm:h-9 text-zinc-400 hover:bg-white/[.05] hover:text-white"><ArrowLeft className="h-4 w-4" />All projects</Link>

      <div className="mt-4 grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="self-start overflow-hidden rounded-3xl ring-1 ring-white/[.06]">
          <Preview p={p} className="aspect-[16/10]" />
        </div>
        <div className="flex flex-col">
          <h1 className="text-2xl font-semibold capitalize tracking-tight sm:text-3xl">{p.title}</h1>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">{p.description || 'No description yet.'}</p>
          {p.note && <p className="mt-3 rounded-2xl bg-brand-500/10 px-3.5 py-2.5 text-sm text-brand-200">{p.note}</p>}
          <div className="mt-4"><StatusDot s={p.status} withText /></div>
          <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-2xl bg-white/[.03] px-3.5 py-3 ring-1 ring-white/[.06]"><dt className="text-xs text-zinc-500">Made</dt><dd className="mt-0.5">{fmtDate(p.createdAt)}</dd></div>
            <div className="rounded-2xl bg-white/[.03] px-3.5 py-3 ring-1 ring-white/[.06]"><dt className="text-xs text-zinc-500">Last change</dt><dd className="mt-0.5">{ago(p.updatedAt)}</dd></div>
          </dl>
          {p.languages.length > 0 && (
            <div className="mt-4">
              <div className="flex h-2 overflow-hidden rounded-full bg-white/[.05]">
                {p.languages.map((l, i) => <span key={l.lang} style={{ width: `${l.pct}%` }} className={['bg-brand-400', 'bg-sky-400', 'bg-emerald-400', 'bg-fuchsia-400', 'bg-zinc-400'][i % 5]} />)}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">{p.languages.map((l) => <Chip key={l.lang}>{l.lang} {l.pct}%</Chip>)}</div>
            </div>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            {p.liveUrl && <a href={p.liveUrl} target="_blank" rel="noopener noreferrer" className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-brand-500 px-4 text-sm sm:h-10 font-semibold text-[var(--on-accent)]"><ExternalLink className="h-4 w-4" />Open site</a>}
            <a href={p.url} target="_blank" rel="noopener noreferrer" className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.07] px-4 text-sm sm:h-10 text-zinc-200 hover:bg-white/[.11]"><Github className="h-4 w-4" />Code</a>
          </div>
          {isAdmin && <OwnerTools p={p} onSaved={(patch) => setData({ ...p, ...patch })} />}
          {isAdmin && <GitHubTools p={p} />}
        </div>
      </div>

      <div className="mt-10 flex gap-1.5 border-b border-white/[.06]">
        {(['changes', 'history', 'about'] as const).map((t) => (
          <button key={t} type="button" onClick={() => setTab(t)} className={`-mb-px h-11 border-b-2 px-4 text-sm ${tab === t ? 'border-brand-400 font-semibold text-white' : 'border-transparent text-zinc-400 hover:text-white'}`}>
            {t === 'changes' ? `Commits (${p.changelog.length})` : t === 'history' ? 'History & stats' : 'About'}
          </button>
        ))}
      </div>

      {tab === 'history' ? <History name={p.name} /> : tab === 'changes' ? (
        <div className="mt-6 max-w-3xl" data-testid="changelog">
          {p.releases.length > 0 && (
            <div className="mb-6 flex flex-wrap gap-2">
              {p.releases.map((r) => <a key={r.tag} href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 text-xs text-emerald-300"><Tag className="h-3.5 w-3.5" />{r.name} · {fmtDate(r.date)}</a>)}
            </div>
          )}
          {!days.length && <p className="text-sm text-zinc-500">No changes found.</p>}
          {days.map(([day, list]) => (
            <section key={day} className="relative border-l border-white/[.08] pb-6 pl-6 last:pb-0">
              <span className="absolute -left-[5px] top-1 h-2.5 w-2.5 rounded-full bg-brand-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{day}</h3>
              <ul className="mt-2 space-y-2">
                {list.map((c) => (
                  <li key={c.sha}>
                    <a href={c.url} target="_blank" rel="noopener noreferrer" className="group flex items-start gap-2.5 rounded-xl px-2 py-1.5 -mx-2 hover:bg-white/[.04]">
                      <GitCommitHorizontal className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
                      <span className="flex-1 text-sm text-zinc-200">{c.message}</span>
                      <code className="text-[11px] text-zinc-500 group-hover:text-zinc-300">{c.sha}</code>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <div className="mt-6 max-w-3xl">{p.readme ? <Markdown text={p.readme} /> : <p className="text-sm text-zinc-500">This project has no README yet.</p>}</div>
      )}
    </div>
  );
}

function OwnerTools({ p, onSaved }: { p: ProjectDetail; onSaved: (patch: Partial<ProjectDetail>) => void }) {
  const [liveUrl, setLiveUrl] = useState(p.liveUrl);
  const [note, setNote] = useState(p.note);
  const [msg, setMsg] = useState('');
  const save = async (patch: Record<string, unknown>) => {
    setMsg('');
    try {
      await api.patch(`/me/projects/${encodeURIComponent(p.name)}`, patch);
      onSaved(patch as any);
      setMsg('Saved');
      setTimeout(() => setMsg(''), 1500);
    } catch (e: any) { setMsg(e.message); }
  };
  return (
    <div className="mt-6 rounded-3xl bg-white/[.03] p-4 ring-1 ring-white/[.06]" data-testid="owner-tools">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Manage</h2>
        <span className="text-xs text-emerald-300" role="status">{msg}</span>
      </div>
      <label className="mt-3 block text-xs text-zinc-400">Live address
        <input value={liveUrl} onChange={(e) => setLiveUrl(e.target.value)} placeholder="https://…" className="mt-1 h-10 w-full rounded-xl border border-white/[.08] bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-brand-400/60" />
      </label>
      <label className="mt-3 block text-xs text-zinc-400">Note (shown to visitors)
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="mt-1 w-full rounded-xl border border-white/[.08] bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-brand-400/60" />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => save({ liveUrl, note })} className="ripple h-11 rounded-full bg-white px-5 text-sm font-semibold sm:h-9 sm:px-4 sm:text-xs text-zinc-950">Save</button>
        <button type="button" onClick={() => save({ pinned: !p.pinned })} className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.07] px-4 text-sm text-zinc-200 sm:h-9 sm:px-3.5 sm:text-xs">{p.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}{p.pinned ? 'Unpin' : 'Pin to top'}</button>
        <button type="button" onClick={() => save({ hidden: !p.hidden })} className="ripple inline-flex h-11 items-center gap-1.5 rounded-full bg-white/[.07] px-4 text-sm text-zinc-200 sm:h-9 sm:px-3.5 sm:text-xs">{p.hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}{p.hidden ? 'Show to visitors' : 'Hide from visitors'}</button>
      </div>
    </div>
  );
}

type Snap = { day: string; at: string; stars: number; forks: number; openIssues: number; size: number; commits: number | null };
type Ev = { id: string; at: string; kind: string; text: string; url?: string };
const KIND_COLOR: Record<string, string> = { commits: 'bg-sky-400', release: 'bg-emerald-400', stars: 'bg-amber-400', issues: 'bg-fuchsia-400', edit: 'bg-zinc-300', visibility: 'bg-red-400', archived: 'bg-red-400', tracking: 'bg-brand-400', size: 'bg-zinc-500', forks: 'bg-amber-300' };

/** Saved snapshots (stats over time) and the change log of everything that happened. */
function History({ name }: { name: string }) {
  const { data, error } = useLoad<{ snapshots: Snap[]; events: Ev[] }>(`/me/projects/${encodeURIComponent(name)}/history`);
  if (error) return <p className="mt-6 text-sm text-zinc-400">{error}</p>;
  if (!data) return <div className="skeleton mt-6 h-40 rounded-3xl" />;
  const last = data.snapshots[data.snapshots.length - 1];
  const first = data.snapshots[0];
  const metric = (k: keyof Snap, label: string) => {
    const pts = data.snapshots.map((x) => Number(x[k]) || 0);
    const max = Math.max(1, ...pts);
    const min = Math.min(...pts);
    const d = pts.map((v, i) => `${(i / Math.max(1, pts.length - 1)) * 100},${30 - ((v - min) / Math.max(1, max - min)) * 26 - 2}`).join(' ');
    const change = last && first ? (Number(last[k]) || 0) - (Number(first[k]) || 0) : 0;
    return (
      <div key={String(k)} className="rounded-2xl bg-white/[.03] p-3 ring-1 ring-white/[.06]">
        <p className="text-xs text-zinc-500">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{last ? (last[k] ?? '–') : '–'} {change !== 0 && <span className={`text-xs ${change > 0 ? 'text-emerald-300' : 'text-red-300'}`}>{change > 0 ? '+' : ''}{change}</span>}</p>
        {pts.length > 1 && <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="mt-1 h-8 w-full" aria-hidden><polyline points={d} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" className="text-brand-400" /></svg>}
      </div>
    );
  };
  return (
    <div className="mt-6 max-w-3xl space-y-6" data-testid="history">
      {data.snapshots.length ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{metric('commits', 'Commits')}{metric('stars', 'Stars')}{metric('openIssues', 'Open issues & PRs')}{metric('size', 'Size (KB)')}</div>
          <p className="text-xs text-zinc-500">Tracked since {fmtDate(first.at)} · last checked {ago(last.at)} · checked every 6 hours</p>
        </>
      ) : <p className="text-sm text-zinc-500">Not tracked yet. The first check runs shortly after the site starts (or press “Check now” on the Tracker tab).</p>}
      <ol className="space-y-3" data-testid="events">
        {data.events.map((e) => (
          <li key={e.id} className="flex gap-3">
            <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${KIND_COLOR[e.kind] || 'bg-zinc-400'}`} />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-zinc-200">{e.url ? <a href={e.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{e.text}</a> : e.text}</p>
              <p className="text-xs text-zinc-500">{new Date(e.at).toLocaleString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · {e.kind}</p>
            </div>
          </li>
        ))}
        {!data.events.length && <li className="text-sm text-zinc-500">No changes recorded yet.</li>}
      </ol>
    </div>
  );
}

const field = 'mt-1 h-10 w-full rounded-xl border border-white/[.08] bg-zinc-950 px-3 text-sm text-zinc-100 outline-none focus:border-brand-400/60';

/** Change the repository on GitHub itself, and see / open issues. Needs a GITHUB_TOKEN with write access. */
function GitHubTools({ p }: { p: ProjectDetail }) {
  const [desc, setDesc] = useState(p.description);
  const [home, setHome] = useState(p.liveUrl);
  const [topics, setTopics] = useState(p.topics.join(', '));
  const [msg, setMsg] = useState('');
  const [title, setTitle] = useState('');
  const issues = useLoad<Array<{ number: number; title: string; url: string; pr: boolean; createdAt: string; labels: string[] }>>(`/me/projects/${encodeURIComponent(p.name)}/issues`);
  const save = async () => {
    setMsg('Saving to GitHub…');
    try {
      await api.patch(`/me/projects/${encodeURIComponent(p.name)}/github`, { description: desc, homepage: home, topics: topics.split(',').map((t) => t.trim()).filter(Boolean) });
      setMsg('Saved on GitHub');
    } catch (e: any) { setMsg(e.message); }
  };
  const open = async () => {
    if (!title.trim()) return;
    try {
      const r = await api.post<{ number: number }>(`/me/projects/${encodeURIComponent(p.name)}/issues`, { title });
      setTitle(''); setMsg(`Opened issue #${r.number}`); issues.reload();
    } catch (e: any) { setMsg(e.message); }
  };
  return (
    <div className="mt-4 rounded-3xl bg-white/[.03] p-4 ring-1 ring-white/[.06]" data-testid="github-tools">
      <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">On GitHub</h2><span className="text-right text-xs text-emerald-300" role="status">{msg}</span></div>
      <label className="mt-3 block text-xs text-zinc-400">Description<input value={desc} onChange={(e) => setDesc(e.target.value)} className={field} /></label>
      <label className="mt-3 block text-xs text-zinc-400">Website<input value={home} onChange={(e) => setHome(e.target.value)} placeholder="https://…" className={field} /></label>
      <label className="mt-3 block text-xs text-zinc-400">Topics (comma separated)<input value={topics} onChange={(e) => setTopics(e.target.value)} className={field} /></label>
      <button type="button" onClick={save} className="ripple mt-3 h-11 rounded-full bg-white px-5 text-sm font-semibold sm:h-9 sm:px-4 sm:text-xs text-zinc-950" data-testid="gh-save">Save to GitHub</button>
      <h3 className="mt-5 text-xs font-semibold uppercase tracking-wide text-zinc-500">Open issues & pull requests</h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {(issues.data || []).map((i) => <li key={i.number}><a href={i.url} target="_blank" rel="noopener noreferrer" className="flex items-start gap-2 hover:text-white">{i.pr ? <GitPullRequest className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" /> : <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />}<span className="text-zinc-300">#{i.number} {i.title}</span></a></li>)}
        {issues.data && !issues.data.length && <li className="text-zinc-500">None open.</li>}
      </ul>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); open(); }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New issue or to-do…" className={field + ' mt-0'} aria-label="New issue title" />
        <button type="submit" disabled={!title.trim()} className="ripple h-10 shrink-0 rounded-full bg-white/[.1] px-4 text-xs font-semibold disabled:opacity-40">Open</button>
      </form>
    </div>
  );
}
