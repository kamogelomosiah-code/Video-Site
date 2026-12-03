/**
 * "Kamo's Projects" (/me): your GitHub projects with live status and changelogs, a small drive,
 * and an AI that knows you and your work.
 *
 * Settings (all optional):
 *   GITHUB_USER   whose repositories to show (default kamogelomosiah-code)
 *   GITHUB_TOKEN  a read-only token: higher rate limit, and private repos for you when signed in
 *   HF_TOKEN      Hugging Face token for the AI (HF_MODELS to choose models)
 */
import { Router, type Request } from 'express';
import multer from 'multer';
import { db, newId, saveFile, openFile } from './db';
import { requireAdmin } from './auth';
import defaultProfile from '../shared/me.json';
import { localAnswer } from '../shared/meAnswer';

const GH = (process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/+$/, '');
const GH_USER = (process.env.GITHUB_USER || 'kamogelomosiah-code').trim();
const GH_TOKEN = (process.env.GITHUB_TOKEN || '').trim();
const HF_BASE = (process.env.HF_BASE_URL || 'https://router.huggingface.co/v1').replace(/\/+$/, '');
const HF_TOKEN = (process.env.HF_TOKEN || '').trim();
const HF_MODELS = (process.env.HF_MODELS || 'meta-llama/Llama-3.2-3B-Instruct,Qwen/Qwen2.5-7B-Instruct,mistralai/Mistral-7B-Instruct-v0.3')
  .split(',').map((m) => m.trim()).filter(Boolean);

const isAdmin = (req: Request) => (req as any).user?.role === 'ADMIN';

// ---------- small cache ----------
export const cache = new Map<string, { at: number; value: any }>();
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  try {
    const value = await load();
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch (e) {
    if (hit) return hit.value; // GitHub down or rate-limited: keep showing the last good answer
    throw e;
  }
}

export async function ghWrite(method: string, path: string, body: unknown): Promise<any> {
  if (!GH_TOKEN) throw Object.assign(new Error('Set GITHUB_TOKEN (with write access to your repos) to change things on GitHub from here.'), { status: 400 });
  const res = await fetch(GH + path, { method, body: JSON.stringify(body), headers: { Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'kamo-projects', Authorization: `Bearer ${GH_TOKEN}` }, signal: AbortSignal.timeout(15_000) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(res.status === 403 || res.status === 404 ? 'GitHub refused: the GITHUB_TOKEN needs write access (Contents/Administration, Issues) to this repository.' : `GitHub ${res.status}: ${out.message || ''}`), { status: 502 });
  return out;
}

/** Total commits on the default branch (GitHub's page count trick). */
export async function commitCount(owner: string, repo: string): Promise<number | null> {
  const res = await fetch(`${GH}/repos/${owner}/${repo}/commits?per_page=1`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'kamo-projects', ...(GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {}) }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res || !res.ok) return null;
  const last = /[?&]page=(\d+)>; rel="last"/.exec(res.headers.get('link') || '')?.[1];
  if (last) return Number(last);
  const body = await res.json().catch(() => []);
  return Array.isArray(body) ? body.length : null;
}

export async function gh(path: string): Promise<any> {
  const res = await fetch(GH + path, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'kamo-projects', ...(GH_TOKEN ? { Authorization: `Bearer ${GH_TOKEN}` } : {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return res.json();
}

// ---------- profile ----------
export async function getProfile(): Promise<any> {
  const saved = await db.get<any>('me_profile', 'profile');
  return { ...defaultProfile, ...(saved || {}), id: undefined };
}

// ---------- projects ----------
interface Override { id: string; hidden?: boolean; pinned?: boolean; liveUrl?: string; note?: string }

export async function repos(includePrivate: boolean): Promise<any[]> {
  const list: any[] = await cached(`repos:${includePrivate && GH_TOKEN ? 'all' : 'public'}`, 10 * 60_000, async () => {
    // With a token, /user/repos also lists private ones (only used for the owner).
    const pub = `/users/${GH_USER}/repos?per_page=100&sort=pushed`;
    if (includePrivate && GH_TOKEN) {
      // A wrong or expired token must never empty the page: fall back to the public list.
      const all = await gh('/user/repos?per_page=100&affiliation=owner&sort=pushed').catch(() => null);
      if (Array.isArray(all) && all.length) return all;
    }
    return (await gh(pub)) || [];
  });
  return list.filter((r) => !r.fork);
}

const ping = (url: string) =>
  cached(`ping:${url}`, 5 * 60_000, async () => {
    const t0 = Date.now();
    try {
      const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(8_000), headers: { 'User-Agent': 'kamo-projects-monitor' } });
      return { up: res.status < 500, code: res.status, ms: Date.now() - t0, checkedAt: new Date().toISOString() };
    } catch {
      return { up: false, code: 0, ms: Date.now() - t0, checkedAt: new Date().toISOString() };
    }
  });

function shape(r: any, o: Override | undefined) {
  const liveUrl = (o?.liveUrl || r.homepage || '').trim();
  return {
    name: r.name,
    title: r.name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim(),
    description: r.description || '',
    note: o?.note || '',
    url: r.html_url,
    liveUrl: /^https?:\/\//.test(liveUrl) ? liveUrl : '',
    language: r.language || '',
    topics: r.topics || [],
    stars: r.stargazers_count || 0,
    openIssues: r.open_issues_count || 0,
    private: Boolean(r.private),
    archived: Boolean(r.archived),
    createdAt: r.created_at,
    updatedAt: r.pushed_at || r.updated_at,
    defaultBranch: r.default_branch || 'main',
    pinned: Boolean(o?.pinned),
    hidden: Boolean(o?.hidden),
  };
}

export async function projectList(admin: boolean) {
  const [list, overrides] = await Promise.all([repos(admin), db.list<Override>('me_projects')]);
  const byId = new Map(overrides.map((o) => [o.id, o]));
  const items = list.map((r) => shape(r, byId.get(r.name))).filter((p) => admin || (!p.hidden && !p.private));
  const withStatus = await Promise.all(items.map(async (p) => ({ ...p, status: p.liveUrl ? await ping(p.liveUrl) : null })));
  return withStatus.sort((a, b) => Number(b.pinned) - Number(a.pinned) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

async function projectDetail(name: string, admin: boolean) {
  const list = await projectList(admin);
  const p = list.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!p) return null;
  const owner = p.url.split('/').slice(-2, -1)[0] || GH_USER;
  const base = `/repos/${owner}/${p.name}`;
  const [commits, languages, readme, releases] = await Promise.all([
    cached(`commits:${p.name}`, 10 * 60_000, () => gh(`${base}/commits?per_page=40`)).catch(() => []),
    cached(`langs:${p.name}`, 60 * 60_000, () => gh(`${base}/languages`)).catch(() => ({})),
    cached(`readme:${p.name}`, 60 * 60_000, async () => {
      const r = await gh(`${base}/readme`);
      return r?.content ? Buffer.from(r.content, 'base64').toString('utf-8') : '';
    }).catch(() => ''),
    cached(`releases:${p.name}`, 30 * 60_000, () => gh(`${base}/releases?per_page=5`)).catch(() => []),
  ]);
  const total = Object.values(languages || {}).reduce((n: number, v: any) => n + Number(v), 0) || 1;
  return {
    ...p,
    languages: Object.entries(languages || {}).map(([lang, bytes]) => ({ lang, pct: Math.round((Number(bytes) / total) * 100) })).filter((l) => l.pct > 0),
    readme: String(readme || '').slice(0, 6000),
    releases: (releases || []).map((r: any) => ({ name: r.name || r.tag_name, tag: r.tag_name, date: r.published_at, url: r.html_url })),
    changelog: (commits || []).map((c: any) => ({
      sha: String(c.sha).slice(0, 7),
      message: String(c.commit?.message || '').split('\n')[0].slice(0, 200),
      date: c.commit?.author?.date || c.commit?.committer?.date,
      url: c.html_url,
    })),
  };
}

// ---------- AI ----------
async function hfChat(messages: Array<{ role: string; content: string }>): Promise<string> {
  if (!HF_TOKEN) throw new Error('no HF_TOKEN');
  let last = '';
  for (const model of HF_MODELS) {
    try {
      const res = await fetch(`${HF_BASE}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${HF_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, max_tokens: 600, temperature: 0.3 }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) { last = `${model} ${res.status}`; continue; }
      const out = String((await res.json())?.choices?.[0]?.message?.content || '').trim();
      if (out) return out;
    } catch (e: any) { last = `${model} ${e?.message}`; }
  }
  throw new Error(last || 'no model answered');
}

const ago = (iso: string) => {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};

function context(profile: any, projects: any[], admin: boolean): string {
  const lines = projects.slice(0, 30).map((p) =>
    `- ${p.title} (${p.language || 'n/a'}): ${p.description || p.note || 'no description'}. Updated ${ago(p.updatedAt)}, created ${p.createdAt?.slice(0, 10)}.` +
    (p.liveUrl ? ` Live at ${p.liveUrl}: ${p.status?.up ? `up (${p.status.ms} ms)` : 'DOWN'}.` : ' No live site.') +
    (admin ? ` Open issues: ${p.openIssues}.${p.private ? ' Private.' : ''}${p.hidden ? ' Hidden from visitors.' : ''}` : ''),
  );
  return [
    `About ${profile.name} (${profile.nickname}), ${profile.profession}, ${profile.location}. ${profile.overview}`,
    profile.availability ? `Availability: ${profile.availability}` : '',
    `Contact: ${profile.email}. Links: ${(profile.links || []).map((l: any) => `${l.label} ${l.url}`).join(', ')}`,
    (profile.skills || []).length ? `Skills: ${profile.skills.join(', ')}` : '',
    `Projects (${projects.length}):`,
    ...lines,
  ].filter(Boolean).join('\n');
}

// ---------- routes ----------
export const meRouter = Router();

meRouter.get('/profile', async (_req, res) => res.json(await getProfile()));
meRouter.put('/profile', requireAdmin, async (req, res) => {
  const allowed = ['name', 'nickname', 'email', 'location', 'availability', 'profession', 'overview', 'links', 'skills', 'education', 'experience'];
  const patch: any = { id: 'profile' };
  for (const k of allowed) if (k in (req.body || {})) patch[k] = req.body[k];
  const prev = (await db.get<any>('me_profile', 'profile')) || { id: 'profile' };
  await db.put('me_profile', { ...prev, ...patch });
  res.json(await getProfile());
});

// How the site is connected to GitHub (shown on /me; the owner also sees token and limit details).
meRouter.get('/github', async (req, res) => {
  try {
    const u = await cached('gh:user', 30 * 60_000, () => gh(`/users/${GH_USER}`));
    if (!u) return res.json({ ok: false, user: GH_USER, error: `GitHub account “${GH_USER}” was not found. Check GITHUB_USER.` });
    const out: any = { ok: true, user: u.login, name: u.name || u.login, avatar: u.avatar_url, url: u.html_url, publicRepos: u.public_repos, followers: u.followers, since: u.created_at };
    if (isAdmin(req)) {
      out.tokenSet = Boolean(GH_TOKEN);
      const rate = await gh('/rate_limit').catch(() => null);
      if (rate?.resources?.core) out.rate = { remaining: rate.resources.core.remaining, limit: rate.resources.core.limit };
    }
    res.json(out);
  } catch {
    res.json({ ok: false, user: GH_USER, error: 'GitHub is not answering right now.' });
  }
});

meRouter.get('/projects', async (req, res) => {
  try {
    res.json({ items: await projectList(isAdmin(req)), user: GH_USER });
  } catch (e: any) {
    res.status(502).json({ error: 'GitHub is not answering right now. Try again in a minute.' });
  }
});
meRouter.get('/projects/:name', async (req, res) => {
  try {
    const p = await projectDetail(String(req.params.name), isAdmin(req));
    if (!p) return res.status(404).json({ error: 'Project not found' });
    res.json(p);
  } catch {
    res.status(502).json({ error: 'GitHub is not answering right now. Try again in a minute.' });
  }
});
meRouter.patch('/projects/:name', requireAdmin, async (req, res) => {
  const id = String(req.params.name);
  const prev = (await db.get<Override>('me_projects', id)) || { id };
  const b = req.body || {};
  const next: Override = { ...prev };
  if ('hidden' in b) next.hidden = Boolean(b.hidden);
  if ('pinned' in b) next.pinned = Boolean(b.pinned);
  if ('note' in b) next.note = String(b.note || '').slice(0, 500);
  if ('liveUrl' in b) {
    const u = String(b.liveUrl || '').trim();
    if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return res.status(400).json({ error: 'The live address must start with http:// or https://' });
    next.liveUrl = u;
  }
  await db.put('me_projects', next);
  for (const k of [...cache.keys()]) if (k.startsWith('ping:')) cache.delete(k);
  res.json(next);
});

meRouter.post('/ask', async (req, res) => {
  const q = String(req.body?.message || '').trim().slice(0, 2000);
  if (!q) return res.status(400).json({ error: 'Type a question first.' });
  const admin = isAdmin(req);
  const profile = await getProfile();
  const projects = await projectList(admin).catch(() => []);
  const history = Array.isArray(req.body?.history)
    ? req.body.history.filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string').slice(-6).map((m: any) => ({ role: m.role, content: m.content.slice(0, 1500) }))
    : [];
  const system =
    (admin
      ? `You are ${profile.nickname}'s project manager assistant, talking to ${profile.nickname} (the owner). Help them manage and monitor their GitHub projects: point out sites that are down or slow, projects not updated in a while, open issues, and suggest concrete next steps. `
      : `You are ${profile.nickname}'s portfolio assistant, talking to a visitor. Help them understand who ${profile.nickname} is and what each project does and shows about their skills. Encourage relevant visitors to get in touch. `) +
    'Use only the facts below; if something is not there, say you do not know. Be brief and friendly, use short Markdown lists.\n\n' +
    context(profile, projects, admin);
  try {
    const reply = await hfChat([{ role: 'system', content: system }, ...history, { role: 'user', content: q }]);
    res.json({ reply, ai: true });
  } catch {
    res.json({ reply: localAnswer(q, profile, projects, admin), ai: false });
  }
});

// ---------- drive ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const INLINE = /^(image\/(png|jpe?g|gif|webp|avif)|application\/pdf|text\/plain|audio\/|video\/)/;

meRouter.get('/files', async (req, res) => {
  const filter = isAdmin(req) ? {} : { public: true };
  const files = await db.find<any>('me_files', { filter, sort: { createdAt: -1 }, limit: 500 });
  res.json(files.map(({ fileId, ...f }) => f));
});
meRouter.post('/files', requireAdmin, upload.single('file'), async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'No file received' });
  const type = file.mimetype || 'application/octet-stream';
  const ext = (file.originalname.match(/\.[a-z0-9]{1,6}$/i)?.[0] || '').toLowerCase();
  const fileId = await saveFile(file.buffer, `drive-${newId()}${ext}`, type);
  const doc = {
    id: newId(),
    fileId,
    name: file.originalname.slice(0, 200),
    size: file.size,
    type,
    folder: String(req.body?.folder || 'General').trim().slice(0, 40) || 'General',
    public: req.body?.public === 'true',
    createdAt: new Date().toISOString(),
  };
  await db.put('me_files', doc);
  const { fileId: _hidden, ...out } = doc;
  res.status(201).json(out);
});
meRouter.patch('/files/:id', requireAdmin, async (req, res) => {
  const f = await db.get<any>('me_files', String(req.params.id));
  if (!f) return res.status(404).json({ error: 'File not found' });
  if ('public' in (req.body || {})) f.public = Boolean(req.body.public);
  if (typeof req.body?.folder === 'string') f.folder = req.body.folder.trim().slice(0, 40) || 'General';
  if (typeof req.body?.name === 'string' && req.body.name.trim()) f.name = req.body.name.trim().slice(0, 200);
  await db.put('me_files', f);
  const { fileId, ...out } = f;
  res.json(out);
});
meRouter.delete('/files/:id', requireAdmin, async (req, res) => {
  res.json({ ok: await db.remove('me_files', String(req.params.id)) });
});
meRouter.get('/files/:id/download', async (req, res) => {
  const f = await db.get<any>('me_files', String(req.params.id));
  if (!f || (!f.public && !isAdmin(req))) return res.status(404).json({ error: 'File not found' });
  const stored = await openFile(f.fileId);
  if (!stored) return res.status(404).json({ error: 'File not found' });
  const inline = req.query.view === '1' && INLINE.test(f.type);
  res.setHeader('Content-Type', inline ? f.type : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.setHeader('Content-Length', stored.size);
  res.setHeader('Cache-Control', f.public ? 'public, max-age=300' : 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  stored.stream(0, stored.size - 1).on('error', () => res.end()).pipe(res);
});

/** Drive files are only reachable through the checks above, never through the open image address. */
export async function isDriveFile(fileId: string): Promise<boolean> {
  return Boolean(await db.findOne('me_files', { fileId }));
}

// ---------- tracking, managing on GitHub, API keys ----------
import { history as repoHistory, logEvent, recentEvents, snapshotAll } from './meTrack';
import { createKey, publicKey, type ApiKey } from './apiV1';

const visible = async (req: Request, name: string) => (await projectList(isAdmin(req))).find((p) => p.name.toLowerCase() === name.toLowerCase());

meRouter.get('/projects/:name/history', async (req, res) => {
  const p = await visible(req, String(req.params.name)).catch(() => null);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  res.json(await repoHistory(p.name));
});
meRouter.get('/activity', requireAdmin, async (_req, res) => res.json(await recentEvents(150)));
meRouter.post('/track', requireAdmin, async (_req, res) => {
  for (const k of [...cache.keys()]) if (k.startsWith('repos:')) cache.delete(k);
  res.json(await snapshotAll());
});

/** Change the repository itself on GitHub: description, website, topics. */
meRouter.patch('/projects/:name/github', requireAdmin, async (req, res) => {
  const p = await visible(req, String(req.params.name));
  if (!p) return res.status(404).json({ error: 'Project not found' });
  const owner = p.url.split('/').slice(-2, -1)[0];
  const b = req.body || {};
  try {
    const patch: any = {};
    if (typeof b.description === 'string') patch.description = b.description.slice(0, 350);
    if (typeof b.homepage === 'string') patch.homepage = b.homepage.trim();
    if (Object.keys(patch).length) await ghWrite('PATCH', `/repos/${owner}/${p.name}`, patch);
    if (Array.isArray(b.topics)) await ghWrite('PUT', `/repos/${owner}/${p.name}/topics`, { names: b.topics.map((t: string) => String(t).toLowerCase().trim().replace(/[^a-z0-9-]/g, '-')).filter(Boolean).slice(0, 20) });
    await logEvent(p.name, 'edit', `Edited from this site: ${[...Object.keys(patch), Array.isArray(b.topics) ? 'topics' : ''].filter(Boolean).join(', ')}`);
    for (const k of [...cache.keys()]) if (k.startsWith('repos:')) cache.delete(k);
    res.json({ ok: true });
  } catch (e: any) {
    res.status(e.status || 502).json({ error: e.message });
  }
});
meRouter.get('/projects/:name/issues', requireAdmin, async (req, res) => {
  const p = await visible(req, String(req.params.name));
  if (!p) return res.status(404).json({ error: 'Project not found' });
  const owner = p.url.split('/').slice(-2, -1)[0];
  const list = await gh(`/repos/${owner}/${p.name}/issues?state=open&per_page=50`).catch(() => []);
  res.json((list || []).map((i: any) => ({ number: i.number, title: i.title, url: i.html_url, pr: Boolean(i.pull_request), createdAt: i.created_at, comments: i.comments, labels: (i.labels || []).map((l: any) => l.name) })));
});
meRouter.post('/projects/:name/issues', requireAdmin, async (req, res) => {
  const p = await visible(req, String(req.params.name));
  if (!p) return res.status(404).json({ error: 'Project not found' });
  const title = String(req.body?.title || '').trim().slice(0, 200);
  if (!title) return res.status(400).json({ error: 'Give the issue a title' });
  const owner = p.url.split('/').slice(-2, -1)[0];
  try {
    const i = await ghWrite('POST', `/repos/${owner}/${p.name}/issues`, { title, body: String(req.body?.body || '').slice(0, 10000) });
    await logEvent(p.name, 'issues', `Opened issue #${i.number}: ${title}`, i.html_url);
    res.status(201).json({ number: i.number, url: i.html_url });
  } catch (e: any) {
    res.status(e.status || 502).json({ error: e.message });
  }
});

meRouter.get('/keys', requireAdmin, async (_req, res) => res.json((await db.find<ApiKey>('me_api_keys', { sort: { createdAt: -1 } })).map(publicKey)));
meRouter.post('/keys', requireAdmin, async (req, res) => {
  const scopes = (Array.isArray(req.body?.scopes) ? req.body.scopes : ['read']).filter((s: string) => s === 'read' || s === 'write');
  res.status(201).json(await createKey(String(req.body?.name || 'My key'), scopes));
});
meRouter.delete('/keys/:id', requireAdmin, async (req, res) => res.json({ ok: await db.remove('me_api_keys', String(req.params.id)) }));
