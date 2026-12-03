/**
 * Project tracking: a snapshot of every repository's numbers is saved (in MongoDB) every few hours,
 * and every difference becomes a change-log entry: new commits, releases, stars, issues, edits,
 * going public or private, archiving. So you can see how each project changed and when.
 */
import { db, newId } from './db';
import { commitCount, gh, repos } from './me';

export interface Snapshot {
  id: string; repo: string; day: string; at: string;
  stars: number; forks: number; watchers: number; openIssues: number; size: number; commits: number | null;
  lastPush: string; lastSha: string; release: string; description: string; homepage: string; topics: string[];
  private: boolean; archived: boolean; language: string;
}
export interface RepoEvent { id: string; repo: string; at: string; kind: string; text: string; url?: string }

const event = (repo: string, kind: string, text: string, url?: string): RepoEvent => ({ id: newId(), repo, at: new Date().toISOString(), kind, text: text.slice(0, 600), url });

let running: Promise<{ repos: number; events: number }> | null = null;

/** Takes a snapshot of every repository and records what changed since the last one. */
export function snapshotAll(): Promise<{ repos: number; events: number }> {
  if (running) return running;
  running = (async () => {
    const list = await repos(true);
    let events = 0;
    for (const r of list) {
      try { events += await snapshotOne(r); } catch { /* one repo failing never stops the rest */ }
    }
    return { repos: list.length, events };
  })().finally(() => { running = null; });
  return running;
}

async function snapshotOne(r: any): Promise<number> {
  const owner = r.owner?.login || r.full_name?.split('/')[0];
  const name = r.name;
  const prev = (await db.find<Snapshot>('me_repo_snapshots', { filter: { repo: name }, sort: { at: -1 }, limit: 1 }))[0];
  const [count, head, rel] = await Promise.all([
    commitCount(owner, name),
    gh(`/repos/${owner}/${name}/commits?per_page=1`).catch(() => null),
    gh(`/repos/${owner}/${name}/releases/latest`).catch(() => null),
  ]);
  const now = new Date();
  const snap: Snapshot = {
    id: `${name}:${now.toISOString().slice(0, 10)}`, repo: name, day: now.toISOString().slice(0, 10), at: now.toISOString(),
    stars: r.stargazers_count || 0, forks: r.forks_count || 0, watchers: r.subscribers_count ?? r.watchers_count ?? 0, openIssues: r.open_issues_count || 0,
    size: r.size || 0, commits: count, lastPush: r.pushed_at || '', lastSha: Array.isArray(head) && head[0] ? head[0].sha : prev?.lastSha || '',
    release: rel?.tag_name || '', description: r.description || '', homepage: r.homepage || '', topics: r.topics || [],
    private: !!r.private, archived: !!r.archived, language: r.language || '',
  };
  const out: RepoEvent[] = [];
  if (!prev) out.push(event(name, 'tracking', `Tracking started: ${snap.commits ?? '?'} commits, ${snap.stars} stars, ${snap.openIssues} open issues`));
  else {
    if (snap.lastSha && prev.lastSha && snap.lastSha !== prev.lastSha) {
      const since = await gh(`/repos/${owner}/${name}/commits?per_page=30&since=${encodeURIComponent(prev.at)}`).catch(() => []);
      const msgs = (Array.isArray(since) ? since : []).map((c: any) => String(c.commit?.message || '').split('\n')[0]).filter(Boolean);
      const n = snap.commits != null && prev.commits != null ? snap.commits - prev.commits : msgs.length;
      out.push(event(name, 'commits', `${n > 0 ? n : msgs.length || 'New'} new commit${n === 1 ? '' : 's'}${msgs.length ? ': ' + msgs.slice(0, 5).join(' · ') : ''}`, `https://github.com/${owner}/${name}/commits`));
    }
    if (snap.release && snap.release !== prev.release) out.push(event(name, 'release', `New release ${snap.release}`, `https://github.com/${owner}/${name}/releases`));
    if (snap.stars !== prev.stars) out.push(event(name, 'stars', `Stars ${prev.stars} → ${snap.stars}`));
    if (snap.forks !== prev.forks) out.push(event(name, 'forks', `Forks ${prev.forks} → ${snap.forks}`));
    if (snap.openIssues !== prev.openIssues) out.push(event(name, 'issues', `Open issues and PRs ${prev.openIssues} → ${snap.openIssues}`, `https://github.com/${owner}/${name}/issues`));
    if (snap.description !== prev.description) out.push(event(name, 'edit', `Description changed to “${snap.description || '(none)'}”`));
    if (snap.homepage !== prev.homepage) out.push(event(name, 'edit', `Website changed to ${snap.homepage || '(none)'}`));
    if (snap.topics.join() !== (prev.topics || []).join()) out.push(event(name, 'edit', `Topics: ${snap.topics.join(', ') || '(none)'}`));
    if (snap.private !== prev.private) out.push(event(name, 'visibility', snap.private ? 'Made private' : 'Made public'));
    if (snap.archived !== prev.archived) out.push(event(name, 'archived', snap.archived ? 'Archived' : 'Unarchived'));
    if (prev.size && Math.abs(snap.size - prev.size) / prev.size > 0.25 && Math.abs(snap.size - prev.size) > 500) out.push(event(name, 'size', `Size ${kb(prev.size)} → ${kb(snap.size)}`));
  }
  await db.put('me_repo_snapshots', snap);
  if (out.length) await db.putMany('me_repo_events', out);
  return out.length;
}
const kb = (k: number) => (k > 1024 ? `${(k / 1024).toFixed(1)} MB` : `${k} KB`);

export async function logEvent(repo: string, kind: string, text: string, url?: string) {
  await db.put('me_repo_events', event(repo, kind, text, url));
}

export async function history(repo: string) {
  const [snapshots, events] = await Promise.all([
    db.find<Snapshot>('me_repo_snapshots', { filter: { repo }, sort: { at: -1 }, limit: 120 }),
    db.find<RepoEvent>('me_repo_events', { filter: { repo }, sort: { at: -1 }, limit: 300 }),
  ]);
  return { snapshots: snapshots.reverse(), events };
}
export const recentEvents = (limit = 100) => db.find<RepoEvent>('me_repo_events', { sort: { at: -1 }, limit });

/** Snapshot soon after start, then every 6 hours. */
export function startTracking() {
  if (process.env.ME_TRACKING === 'off') return;
  setTimeout(() => void snapshotAll().catch(() => {}), 20_000).unref?.();
  setInterval(() => void snapshotAll().catch(() => {}), 6 * 3600_000).unref?.();
}
