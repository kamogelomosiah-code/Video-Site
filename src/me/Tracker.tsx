import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, useLoad } from './shared';

type Ev = { id: string; repo: string; at: string; kind: string; text: string; url?: string };
const DOT: Record<string, string> = { commits: 'bg-sky-400', release: 'bg-emerald-400', stars: 'bg-amber-400', issues: 'bg-fuchsia-400', edit: 'bg-zinc-300', visibility: 'bg-red-400', archived: 'bg-red-400', tracking: 'bg-brand-400' };

/** Every change across all projects, newest first (owner only). */
export default function Tracker() {
  const { isAdmin } = useAuth();
  const { data, error, reload } = useLoad<Ev[]>('/me/activity', [isAdmin]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [repo, setRepo] = useState('all');
  if (!isAdmin) return <p className="py-20 text-center text-sm text-zinc-400">Sign in as the owner to see the tracker.</p>;
  const check = async () => {
    setBusy(true); setMsg('');
    try { const r = await api.post<{ repos: number; events: number }>('/me/track'); setMsg(`Checked ${r.repos} repositories: ${r.events} new change${r.events === 1 ? '' : 's'}`); reload(); }
    catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  };
  const repos = [...new Set((data || []).map((e) => e.repo))].sort();
  const list = (data || []).filter((e) => repo === 'all' || e.repo === repo);
  const days = new Map<string, Ev[]>();
  for (const e of list) { const d = new Date(e.at).toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); days.set(d, [...(days.get(d) || []), e]); }
  return (
    <div className="animate-page max-w-3xl" data-testid="tracker">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold tracking-tight">Tracker</h1><p className="text-sm text-zinc-400">Every change to your repositories: commits, releases, stars, issues, edits. Saved in your database; checked every 6 hours.</p></div>
        <button type="button" onClick={check} disabled={busy} className="ripple inline-flex h-11 items-center gap-2 rounded-full bg-white px-4 text-sm font-semibold text-zinc-950 sm:h-10 disabled:opacity-60" data-testid="check-now"><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />Check now</button>
      </div>
      {msg && <p className="mt-3 text-sm text-emerald-300" role="status">{msg}</p>}
      {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
      {repos.length > 1 && (
        <select value={repo} onChange={(e) => setRepo(e.target.value)} className="mt-4 h-10 rounded-xl border border-white/[.08] bg-zinc-950 px-3 text-sm" aria-label="Repository">
          <option value="all">All repositories</option>{repos.map((r) => <option key={r}>{r}</option>)}
        </select>
      )}
      <div className="mt-6 space-y-6">
        {[...days.entries()].map(([day, evs]) => (
          <section key={day}>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{day}</h2>
            <ul className="mt-2 space-y-2">
              {evs.map((e) => (
                <li key={e.id} className="flex gap-3 rounded-2xl bg-white/[.03] p-3 ring-1 ring-white/[.06]">
                  <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${DOT[e.kind] || 'bg-zinc-400'}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm"><Link to={`/me/p/${encodeURIComponent(e.repo)}`} className="font-semibold text-brand-300 hover:underline">{e.repo}</Link> <span className="text-zinc-300">{e.url ? <a href={e.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{e.text}</a> : e.text}</span></p>
                    <p className="text-xs text-zinc-500">{ago(e.at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {data && !list.length && <p className="text-sm text-zinc-500">Nothing recorded yet. Press “Check now” to take the first snapshot.</p>}
      </div>
    </div>
  );
}
