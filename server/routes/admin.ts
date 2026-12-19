import express, { Router } from 'express';
import { db, newId, storageMode } from '../db';
import { config } from '../config';
import { requireAdmin, hashPassword, publicUser, logActivity, isEmail } from '../auth';
import { checkPassword } from '../../shared/password';
import { parseAdCode, SW_NAME, SW_RESERVED } from '../../shared/adcode';
import { AD_SLOTS, DEFAULT_SETTINGS, parseAdSizes, type AdminStats } from '../../shared/types';
import { slugify } from '../../shared/video';
import { cleanFocus } from '../../shared/image';
import { analyticsReport } from '../analytics';
import { readFeed } from '../adFeed';
import { announceAll, clearSeoCache, clearSitemapCache, notifySearchEngines, originOf, seoCheck, sitemapInfo } from '../seo';
import { addSampleContent, removeSampleContent, sampleStatus } from '../sample';
import { getSettings } from './public';
import { adminVideos } from './adminVideos';
import { clearTrendingCache } from '../videos';
import { actorIndex, clearActorIndex, listActors } from '../actors';

export const adminRouter = Router();
adminRouter.use(requireAdmin);
// Larger limit for bulk imports, parsed only once we know the caller is an admin.
adminRouter.use(express.json({ limit: '10mb' }));
adminRouter.use('/videos', adminVideos);

type FieldType = 'string' | 'text' | 'number' | 'boolean' | 'tags' | 'url' | 'focus';
type Schema = Record<string, FieldType>;
const SAFE_URL = /^(https?:\/\/|\/api\/files\/)/i;

/** Coerce request fields to their declared types; unknown fields are dropped. */
function clean(input: any, schema: Schema): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, type] of Object.entries(schema)) {
    if (!(key in (input || {}))) continue;
    const v = input[key];
    switch (type) {
      case 'number':
        out[key] = v === '' || v === null ? null : Number(v) || 0;
        break;
      case 'boolean':
        out[key] = v === true || v === 'true' || v === 'on' || v === 1;
        break;
      case 'tags':
        out[key] = (Array.isArray(v) ? v : String(v || '').split(','))
          .map((t: any) => String(t).trim())
          .filter(Boolean)
          .slice(0, 50);
        break;
      case 'url': {
        const s = String(v ?? '').trim();
        if (s && !SAFE_URL.test(s)) throw new Error(`"${key}" must be a web address starting with https://`);
        out[key] = s;
        break;
      }
      case 'focus':
        out[key] = cleanFocus(v) ?? null;
        break;
      case 'text':
        out[key] = String(v ?? '').slice(0, 20000);
        break;
      default:
        out[key] = String(v ?? '').trim().slice(0, 500);
    }
  }
  return out;
}

interface Resource {
  path: string;
  collection: string;
  label: string;
  schema: Schema;
  defaults: () => Record<string, any>;
  beforeSave?: (doc: any, existing: any | null) => Promise<void> | void;
}

const RESOURCES: Resource[] = [
  {
    path: 'categories',
    collection: 'categories',
    label: 'category',
    schema: { name: 'string', slug: 'string', description: 'text', coverUrl: 'url', coverFocus: 'focus', order: 'number', active: 'boolean', tags: 'tags' },
    defaults: () => ({ active: true, order: 0, tags: [] }),
    beforeSave: async (doc, existing) => {
      if (!doc.name) throw new Error('Name is required');
      doc.slug = slugify(String(doc.slug || doc.name));
      if (!doc.slug) throw new Error('Name is required');
      const clash: any = await db.findOne('categories', { slug: doc.slug });
      if (clash && clash.id !== existing?.id) throw new Error(`Another category already uses "${doc.slug}"`);
    },
  },
  {
    // The big rotating pictures at the top of the home page. With none active, Trending videos are used.
    path: 'hero',
    collection: 'hero_slides',
    label: 'slide',
    schema: {
      title: 'string', text: 'string', callout: 'string', imageUrl: 'url', imageFocus: 'focus', link: 'string',
      buttonLabel: 'string', videoId: 'string', order: 'number', active: 'boolean',
    },
    defaults: () => ({ active: true, order: 10 }),
    beforeSave: async (doc) => {
      doc.title = String(doc.title || '').trim().slice(0, 120);
      doc.text = String(doc.text || '').trim().slice(0, 200);
      doc.callout = String(doc.callout || '').trim().slice(0, 40);
      doc.buttonLabel = String(doc.buttonLabel || '').trim().slice(0, 30);
      doc.link = String(doc.link || '').trim();
      if (doc.link && !/^(\/[^/]|\/$|https?:\/\/)/i.test(doc.link)) throw new Error('Link must be a page on this site (starting with /) or a web address (https://…)');
      if (doc.videoId) {
        const v: any = await db.get('media', String(doc.videoId));
        if (!v) throw new Error('That video no longer exists');
      }
      if (!doc.imageUrl && !doc.videoId) throw new Error('Add a picture, or choose a video to take the picture from');
      if (!doc.title && !doc.videoId) throw new Error('Add a title, or choose a video to take the title from');
    },
  },
  {
    path: 'ads',
    collection: 'ads',
    label: 'ad',
    schema: {
      name: 'string', slot: 'string', type: 'string', enabled: 'boolean', imageUrl: 'url', imageFocus: 'focus', targetUrl: 'url',
      htmlSnippet: 'text', bannerId: 'string', adsenseSlotId: 'string', weight: 'number', startsAt: 'string', endsAt: 'string',
      feedUrl: 'url', feedPath: 'string', feedKeyHeader: 'string', feedKey: 'string',
    },
    defaults: () => ({ enabled: true, type: 'image', weight: 10, impressions: 0, clicks: 0 }),
    beforeSave: (doc) => {
      if (!AD_SLOTS.some((s) => s.id === doc.slot)) throw new Error('Choose one of the ad spaces');
      if (!String(doc.name || '').trim()) doc.name = `${AD_SLOTS.find((s) => s.id === doc.slot)!.label} ad`;
      if (!['image', 'html', 'adsense', 'feed', 'network'].includes(doc.type)) throw new Error('Choose an ad type');
      if (doc.type === 'feed' && !doc.feedUrl) throw new Error('Add the address of the partner feed (https://…)');
      if (doc.feedKeyHeader && !/^[A-Za-z0-9-]{1,60}$/.test(doc.feedKeyHeader)) throw new Error('The key header name can only use letters, numbers and dashes');
      if (doc.type === 'network' && !/^\d{3,12}$/.test(String(doc.bannerId || '').trim())) throw new Error('Enter the banner Format ID (numbers only, e.g. 2033006)');
      if (doc.type === 'network') doc.bannerId = String(doc.bannerId).trim();
      if (doc.type === 'image' && !doc.imageUrl) throw new Error('Image ads need an image');
      if (doc.type === 'html' && !String(doc.htmlSnippet || '').trim()) throw new Error('Paste the HTML snippet for this ad');
      if (doc.type === 'adsense' && !doc.adsenseSlotId) throw new Error('Enter the AdSense slot ID');
      for (const k of ['startsAt', 'endsAt']) {
        if (doc[k] && !/^\d{4}-\d{2}-\d{2}$/.test(doc[k])) throw new Error('Dates must look like 2026-12-31');
      }
      if (doc.startsAt && doc.endsAt && doc.endsAt < doc.startsAt) throw new Error('The end date is before the start date');
    },
  },
];

/** Body: { feedUrl, feedPath?, feedKeyHeader?, feedKey? } → the ads that feed returns now (nothing saved). */
adminRouter.post('/ads/test-feed', async (req, res) => {
  try {
    const b = req.body || {};
    const items = await readFeed({ feedUrl: String(b.feedUrl || '').trim(), feedPath: String(b.feedPath || '').trim(), feedKeyHeader: String(b.feedKeyHeader || '').trim(), feedKey: String(b.feedKey || '') }, { fresh: true });
    res.json({ ok: true, count: items.length, items: items.slice(0, 6) });
  } catch (e: any) {
    res.status(400).json({ error: e.message });
  }
});

/**
 * Categories suggested by the videos' own details: tags and the source sites' labels that many videos share
 * but no category covers yet. Also how many videos each category holds now.
 */
adminRouter.get('/categories/suggestions', async (_req, res) => {
  const cats: any[] = await db.list('categories');
  const covered = new Set<string>();
  for (const c of cats) [c.name, c.slug, String(c.slug || '').replace(/-/g, ' '), ...(c.tags || [])].forEach((k: string) => k && covered.add(String(k).toLowerCase().trim()));
  const videos: any[] = await db.find('media', { sort: { createdAt: -1 }, limit: 20000 });
  const counts: Record<string, number> = {};
  const tagCount = new Map<string, { name: string; count: number; uncategorised: number; examples: string[] }>();
  for (const v of videos) {
    if (v.categoryKey) counts[v.categoryKey] = (counts[v.categoryKey] || 0) + 1;
    for (const t of new Set<string>((v.tags || []).map((x: string) => String(x).trim()).filter(Boolean))) {
      const k = t.toLowerCase();
      if (covered.has(k) || k.length < 3 || k.length > 30 || /^\d+$/.test(k)) continue;
      const e = tagCount.get(k) || { name: t, count: 0, uncategorised: 0, examples: [] };
      e.count++;
      if (!v.categoryKey) e.uncategorised++;
      if (e.examples.length < 3) e.examples.push(v.title);
      tagCount.set(k, e);
    }
  }
  const min = Math.max(3, Math.round(videos.length * 0.01));
  const suggestions = [...tagCount.values()]
    .filter((e) => e.count >= min)
    // Tags spread over several videos rank first; ones on videos without a category get a boost.
    .sort((a, b) => b.count + b.uncategorised * 2 - (a.count + a.uncategorised * 2))
    .slice(0, 24)
    .map((e) => ({ ...e, name: e.name.replace(/\b\w/g, (c) => c.toUpperCase()) }));
  res.json({ counts, uncategorised: videos.filter((v) => !v.categoryKey).length, total: videos.length, suggestions });
});

adminRouter.get('/actors', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 80);
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(60, Math.max(1, Number(req.query.limit) || 60));
  res.json(await listActors({ q, page, limit }));
});

adminRouter.put('/actors/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase();
  const actor = (await actorIndex()).find((item) => item.slug === slug);
  if (!actor) return res.status(404).json({ error: 'That performer no longer exists' });
  const coverUrl = String(req.body?.coverUrl || '').trim();
  if (coverUrl && !SAFE_URL.test(coverUrl)) return res.status(400).json({ error: 'Thumbnail must be an https:// address or an uploaded image' });
  const profile = {
    id: slug,
    name: actor.name,
    coverUrl,
    coverFocus: cleanFocus(req.body?.coverFocus) ?? null,
    updatedAt: new Date().toISOString(),
  };
  await db.put('actor_profiles', profile);
  clearActorIndex();
  clearSeoCache();
  await logActivity('update', `Updated performer thumbnail: ${actor.name}`, (req as any).user.id);
  res.json({ ...actor, cover: coverUrl || undefined, coverFocus: profile.coverFocus });
});

for (const r of RESOURCES) {
  adminRouter.get(`/${r.path}`, async (_req, res) => {
    res.json(await db.list(r.collection));
  });

  adminRouter.post(`/${r.path}`, async (req, res) => {
    try {
      const now = new Date().toISOString();
      const doc: any = { ...r.defaults(), ...clean(req.body, r.schema), id: newId(), createdAt: now, updatedAt: now };
      await r.beforeSave?.(doc, null);
      await db.put(r.collection, doc);
      clearSeoCache(); // pages search engines see are rebuilt with the change
      await logActivity('create', `Created ${r.label}: ${doc.name || doc.title || doc.id}`, (req as any).user.id);
      res.status(201).json(doc);
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  adminRouter.put(`/${r.path}/:id`, async (req, res) => {
    try {
      const existing: any = await db.get(r.collection, String(req.params.id));
      if (!existing) return res.status(404).json({ error: `That ${r.label} no longer exists` });
      const doc: any = { ...existing, ...clean(req.body, r.schema), id: existing.id, updatedAt: new Date().toISOString() };
      await r.beforeSave?.(doc, existing);
      await db.put(r.collection, doc);
      clearSeoCache();
      await logActivity('update', `Updated ${r.label}: ${doc.name || doc.title || doc.id}`, (req as any).user.id);
      res.json(doc);
    } catch (e: any) {
      res.status(400).json({ error: e.message });
    }
  });

  adminRouter.delete(`/${r.path}/:id`, async (req, res) => {
    const existing: any = await db.get(r.collection, String(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Not found' });
    await db.remove(r.collection, existing.id);
    clearSeoCache();
    await logActivity('delete', `Deleted ${r.label}: ${existing.name || existing.title || existing.id}`, (req as any).user.id);
    res.json({ ok: true });
  });
}

// --- Users ---

const ROLES = ['CONSUMER', 'CREATOR', 'PROFESSIONAL', 'ADMIN'];

adminRouter.get('/users', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  let users: any[] = await db.list('users');
  if (q) users = users.filter((u) => `${u.name} ${u.email} ${u.username}`.toLowerCase().includes(q));
  res.json(users.map(publicUser));
});

adminRouter.post('/users', async (req, res) => {
  const { name, email, password, role, verified } = req.body || {};
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!String(name || '').trim()) return res.status(400).json({ error: 'Name is required' });
  if (!isEmail(cleanEmail)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (await db.findOne('users', { email: cleanEmail })) return res.status(409).json({ error: 'That email is already registered' });
  const pw = checkPassword(String(password || ''), { email: cleanEmail, name });
  if (!pw.ok) return res.status(400).json({ error: 'Password: ' + pw.failures.join('; ') });
  const user = {
    id: newId(),
    name: String(name).trim(),
    email: cleanEmail,
    username: cleanEmail,
    role: ROLES.includes(role) ? role : 'CONSUMER',
    verified: !!verified,
    passwordHash: await hashPassword(String(password)),
    authKind: 'password',
    createdAt: new Date().toISOString(),
  };
  await db.put('users', user);
  await logActivity('create', `Created user ${user.email} (${user.role})`, (req as any).user.id);
  res.status(201).json(publicUser(user));
});

adminRouter.put('/users/:id', async (req, res) => {
  const actor = (req as any).user;
  const u: any = await db.get('users', String(req.params.id));
  if (!u) return res.status(404).json({ error: 'User not found' });
  const b = req.body || {};
  if (b.name !== undefined) u.name = String(b.name).trim() || u.name;
  if (b.email !== undefined && String(b.email).trim().toLowerCase() !== u.email) {
    const e = String(b.email).trim().toLowerCase();
    if (!isEmail(e)) return res.status(400).json({ error: 'Enter a valid email address' });
    const clash: any = await db.findOne('users', { email: e });
    if (clash && clash.id !== u.id) return res.status(409).json({ error: 'That email is already in use' });
    u.email = e;
  }
  if (b.verified !== undefined) u.verified = !!b.verified;
  if (b.role !== undefined && ROLES.includes(b.role)) {
    if (u.id === actor.id && b.role !== 'ADMIN') return res.status(400).json({ error: "You can't remove your own admin role" });
    u.role = b.role;
  }
  if (b.disabled !== undefined) {
    if (u.id === actor.id && b.disabled) return res.status(400).json({ error: "You can't suspend yourself" });
    u.disabled = !!b.disabled;
    if (u.disabled) await db.removeWhere('sessions', { userId: u.id });
  }
  if (b.password) {
    const pw = checkPassword(String(b.password), { email: u.email, name: u.name });
    if (!pw.ok) return res.status(400).json({ error: 'Password: ' + pw.failures.join('; ') });
    u.passwordHash = await hashPassword(String(b.password));
    u.authKind = 'password';
    await db.removeWhere('sessions', { userId: u.id });
  }
  await db.put('users', u);
  await logActivity('update', `Updated user ${u.email}`, actor.id);
  res.json(publicUser(u));
});

adminRouter.delete('/users/:id', async (req, res) => {
  const actor = (req as any).user;
  if (req.params.id === actor.id) return res.status(400).json({ error: "You can't delete your own account" });
  const u: any = await db.get('users', String(req.params.id));
  if (!u) return res.status(404).json({ error: 'User not found' });
  await db.remove('users', u.id);
  await db.removeWhere('sessions', { userId: u.id });
  await logActivity('delete', `Deleted user ${u.email}`, actor.id);
  res.json({ ok: true });
});

// --- Sample content (to see how the site looks when full) ---

adminRouter.get('/sample-content', async (_req, res) => res.json(await sampleStatus()));
adminRouter.post('/sample-content', async (req, res) => {
  const user = (req as any).user;
  if (req.body?.action === 'remove') {
    const r = await removeSampleContent();
    notifySearchEngines([]);
    await logActivity('delete', `Removed sample content: ${r.videos} videos, ${r.slides} slides`, user.id);
    return res.json(r);
  }
  const r = await addSampleContent(user.id);
  notifySearchEngines([]); // pages and sitemaps rebuild (sample pages are not announced to search engines)
  await logActivity('create', `Added sample content: ${r.added} videos, ${r.slides} slides`, user.id);
  res.json(r);
});

// --- Analytics ---

adminRouter.get('/analytics', async (req, res) => {
  const days = [7, 14, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  res.json(await analyticsReport(days));
});

// --- Sitemap (shown in Settings) ---
adminRouter.get('/sitemap', async (req, res) => { res.json(await sitemapInfo(originOf(req))); });
adminRouter.post('/sitemap/rebuild', async (req, res) => { clearSitemapCache(); res.json(await sitemapInfo(originOf(req))); });
adminRouter.post('/sitemap/announce', async (req, res) => { res.json(await announceAll(originOf(req))); });
adminRouter.get('/seo/check', async (req, res) => { res.json(await seoCheck(originOf(req))); });

// --- Settings ---

adminRouter.get('/settings', async (_req, res) => {
  res.json(await getSettings());
});

adminRouter.put('/settings', async (req, res) => {
  const patch: Record<string, any> = {};
  for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(key in (req.body || {}))) continue;
    const v = req.body[key];
    patch[key] = typeof def === 'boolean' ? !!v : String(v ?? '').slice(0, 50000);
  }
  if ('themeMode' in patch && !['dark', 'light', 'auto'].includes(patch.themeMode)) return res.status(400).json({ error: 'Theme must be dark, light or auto' });
  if ('siteIcon' in patch) {
    patch.siteIcon = String(patch.siteIcon || '').trim();
    if (patch.siteIcon && !/^(https?:\/\/|\/)\S+$/i.test(patch.siteIcon) && !/^data:image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(patch.siteIcon)) return res.status(400).json({ error: 'The site icon must be an image link (https://…) or an uploaded image' });
    if (patch.siteIcon.length > 400_000) return res.status(400).json({ error: 'That icon is too big. Use an image under 300 KB.' });
  }
  if ('accentColor' in patch) {
    patch.accentColor = String(patch.accentColor).trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(patch.accentColor)) return res.status(400).json({ error: 'Accent colour must look like #f59e0b' });
  }
  if (patch.adsContactLink && !/^(https?:\/\/|\/|mailto:)/i.test(patch.adsContactLink)) {
    return res.status(400).json({ error: '"Advertise here" link must start with https://, / or mailto:' });
  }
  for (const k of ['googleSiteVerification', 'bingSiteVerification']) {
    // People often paste the whole <meta> tag; keep just the code.
    if (k in patch) patch[k] = (/content=["']([^"']+)["']/.exec(patch[k])?.[1] || patch[k]).replace(/[^A-Za-z0-9_=-]/g, '').slice(0, 120);
  }
  if ('socialLinks' in patch) {
    // One https:// link per line; anything else is dropped.
    const links = String(patch.socialLinks || '').split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^https:\/\/[^\s<>"']+\.[^\s<>"']+$/i.test(x));
    patch.socialLinks = [...new Set(links)].slice(0, 12).join('\n');
  }
  if ('adNetworkCode' in patch) {
    patch.adNetworkCode = String(patch.adNetworkCode || '').trim();
    const { problem } = parseAdCode(patch.adNetworkCode);
    if (problem) return res.status(400).json({ error: problem });
  }
  for (const k of ['adBanner250Id', 'adBanner100Id']) {
    if (k in patch) { patch[k] = String(patch[k]).trim(); if (!/^\d{3,12}$/.test(patch[k])) return res.status(400).json({ error: 'Banner Format IDs are numbers only, e.g. 2033006' }); }
  }
  if ('adServiceWorkerName' in patch) {
    patch.adServiceWorkerName = String(patch.adServiceWorkerName || '').trim().replace(/^\/+/, '');
    const n = patch.adServiceWorkerName;
    if (n && (!SW_NAME.test(n) || SW_RESERVED.test(n))) return res.status(400).json({ error: 'The service worker file name must be letters, numbers, - or _ and end in .js (e.g. abc123.js)' });
  }
  if ('adServiceWorkerCode' in patch && patch.adServiceWorkerCode.length > 200_000) return res.status(400).json({ error: 'That service worker file is too big.' });
  if ('adSizes' in patch) {
    // Keep only sensible sizes for known ad spaces; anything else is dropped (blank = defaults).
    const clean = parseAdSizes(patch.adSizes);
    patch.adSizes = Object.keys(clean).length ? JSON.stringify(clean) : '';
  }
  if (patch.announcementLink && !/^(https?:\/\/|\/)/i.test(patch.announcementLink)) {
    return res.status(400).json({ error: 'Announcement link must start with https:// or /' });
  }
  await db.setSettings(patch);
  clearSeoCache(); // pages are rebuilt with the new AD Code
  await logActivity('settings', `Updated site settings: ${Object.keys(patch).join(', ')}`, (req as any).user.id);
  res.json(await getSettings());
});

// --- Dashboard ---

adminRouter.get('/stats', async (req, res) => {
  const [videos, published, users, categories, totalViews, topVideos, recentActivity] = await Promise.all([
    db.count('media'),
    db.count('media', { published: { $ne: false } }),
    db.count('users'),
    db.count('categories'),
    db.sum('media', 'views'),
    db.find('media', { sort: { views: -1 }, limit: 5 }),
    db.find('activityLogs', { sort: { timestamp: -1 }, limit: 10 }),
  ]);
  const stats: AdminStats = {
    videos,
    published,
    drafts: videos - published,
    users,
    categories,
    totalViews,
    topVideos: topVideos.map((m: any) => ({ id: m.id, title: m.title, views: m.views || 0 })),
    recentActivity,
    system: {
      storage: storageMode(),
      database: storageMode() === 'mongodb' ? config.mongoDb : 'local file (data.json)',
      adminPin: !!(req as any).user.pin, // the saved PIN, which may come from an earlier setup
    },
  };
  res.json(stats);
});

adminRouter.get('/activity', async (_req, res) => {
  const [logs, users] = await Promise.all([db.find('activityLogs', { sort: { timestamp: -1 }, limit: 300 }), db.list('users')]);
  const names = new Map(users.map((u: any) => [u.id, u.name || u.email]));
  res.json(logs.map((l: any) => ({ ...l, userName: names.get(l.userId) || '' })));
});

// Clears the cached "Trending" list (also done automatically whenever videos change).
adminRouter.post('/refresh-trending', (_req, res) => {
  clearTrendingCache();
  res.json({ ok: true });
});
