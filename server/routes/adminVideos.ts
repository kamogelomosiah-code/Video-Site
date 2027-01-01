import { Router } from 'express';
import { db, newId, openFile } from '../db';
import { config } from '../config';
import { logActivity } from '../auth';
import { scrapeMany, scanUrl } from '../scrape';
import { rankCategories, guessCategory, autoCategoriseAll, clearAutoCategoryModel, ensureCategory, withAlso } from '../autocat';
import { notifySearchEngines } from '../seo';
import { makeHd, upgradeAll, usedPictures, job as hdJob, searchPornpics, searchWordsFor, measure, sizeOf, HD_WIDTH } from '../thumbs';
import { aiPick, thumbCandidates } from '../thumbpick';
import { clearNamesCache, editLists, namesInUse, tidyVideos } from '../tidy';
import { videoPath } from '../../shared/seo';
import { actorSlug, linkKey, normalizeVideo, slugify } from '../../shared/video';
import { isBlocked } from '../safety';
import {
  applyClean, clearTrendingCache, prepareVideo, resolveCategories, toAdmin, videoFilter, videoSort,
} from '../videos';

/** Mounted at /api/admin/videos (the admin check happens in the parent router). */
export const adminVideos = Router();

const chunks = <T,>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

// --- List (paged, searchable) ---

adminVideos.get('/', async (req, res) => {
  const { q, status, category, sort, actor, needs } = req.query as Record<string, string>;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = [10, 25, 50, 100].includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
  const filter = await videoFilter({ q, status, category, actor, needs });
  const [items, total] = await Promise.all([
    db.find('media', { filter, sort: videoSort(sort), skip: (page - 1) * limit, limit }),
    db.count('media', filter),
  ]);
  res.json({ items: items.map(toAdmin), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

// --- Export everything as JSON (can be edited and re-imported with "update existing") ---

adminVideos.get('/export', async (_req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="videos-${new Date().toISOString().slice(0, 10)}.json"`);
  res.write('[');
  let first = true;
  for (let skip = 0; ; skip += 1000) {
    const batch = await db.find('media', { sort: { createdAt: -1 }, skip, limit: 1000 });
    if (batch.length) {
      res.write((first ? '' : ',') + batch.map((m) => JSON.stringify(toAdmin(m))).join(','));
      first = false;
    }
    if (batch.length < 1000) break;
  }
  res.end(']');
});

// --- Add from URL: read video details from web pages ---

/** Body: { urls: string[] } (up to 25). Returns what each page says about its video(s); nothing is saved. */
adminVideos.post('/scrape', async (req, res) => {
  const urls = (Array.isArray(req.body?.urls) ? req.body.urls : [])
    .map((u: unknown) => String(u || '').trim())
    .filter(Boolean);
  if (!urls.length) return res.status(400).json({ error: 'Paste at least one link' });
  if (urls.length > 25) return res.status(400).json({ error: 'Paste at most 25 links at a time' });
  res.json({ results: await scrapeMany([...new Set<string>(urls)]) });
});

/** Body: { title, description, tags, creatorName, category } → reviewed metadata suggestions, never saved. */
adminVideos.post('/ai-cleanup', async (req, res) => {
  if (!config.openRouterApiKey) return res.status(503).json({ error: 'AI cleanup is not configured. Set OPENROUTER_API_KEY on the server.' });
  const b = req.body || {};
  const input = {
    title: String(b.title || '').trim().slice(0, 200),
    description: String(b.description || '').trim().slice(0, 2000),
    tags: (Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(','))
      .map((tag: unknown) => String(tag).trim().slice(0, 50)).filter(Boolean).slice(0, 30),
    creatorName: String(b.creatorName || '').trim().slice(0, 120),
    actors: (Array.isArray(b.actors) ? b.actors : String(b.actors || '').split(','))
      .map((actor: unknown) => String(actor).trim().slice(0, 80)).filter(Boolean).slice(0, 20),
    category: String(b.category || '').trim().slice(0, 100),
  };
  if (!input.title && !input.description && !input.tags.length && !input.creatorName && !input.actors.length) {
    return res.status(400).json({ error: 'Add a title, description, tags, creator or actors before asking AI to help.' });
  }
  const categories = (await db.list('categories'))
    .filter((category: any) => category.active !== false)
    .map((category: any) => ({ slug: String(category.slug), name: String(category.name) }));
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.openRouterApiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': config.publicUrl || 'http://localhost',
        'X-Title': 'Afroflix video metadata helper',
      },
      body: JSON.stringify({
        model: config.openRouterModel,
        temperature: 0.2,
        max_tokens: 800,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You help an administrator clean up video directory metadata. Return only a JSON object with title (string), description (string), tags (array of short strings), actors (array of names), and category (one supplied category slug or empty string). Improve spelling, clarity, and searchability. You may write a concise neutral description from supplied information, but never invent people, events, dates, locations, claims, or other factual details. Only return actors explicitly named in the supplied details; do not guess identities. Use only the supplied category slugs; do not make new categories.',
          },
          {
            role: 'user',
            content: JSON.stringify({ current: input, availableCategories: categories }),
          },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      console.warn(`[ai-cleanup] OpenRouter returned HTTP ${response.status}`);
      return res.status(502).json({ error: 'The AI provider could not complete this request. Please try again.' });
    }
    const data: any = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    const suggestion = JSON.parse(typeof content === 'string' ? content : '');
    const validCategories = new Set(categories.map((category) => category.slug));
    const tags = Array.isArray(suggestion.tags)
      ? suggestion.tags.map((tag: unknown) => String(tag).trim().slice(0, 50)).filter(Boolean).slice(0, 20)
      : [];
    const actors = Array.isArray(suggestion.actors)
      ? suggestion.actors.map((actor: unknown) => String(actor).trim().slice(0, 80)).filter(Boolean).slice(0, 20)
      : [];
    res.json({
      title: String(suggestion.title || '').trim().slice(0, 200) || input.title,
      description: String(suggestion.description || '').trim().slice(0, 2000) || input.description,
      tags: tags.length ? tags : input.tags,
      actors: actors.length ? actors : input.actors,
      category: validCategories.has(String(suggestion.category || ''))
        ? String(suggestion.category)
        : validCategories.has(input.category) ? input.category : '',
    });
  } catch (error: any) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return res.status(504).json({ error: 'The AI request took too long. Please try again.' });
    }
    console.warn(`[ai-cleanup] OpenRouter request failed: ${error?.message || 'invalid response'}`);
    return res.status(502).json({ error: 'The AI provider returned an invalid response. Please try again.' });
  }
});

const rank = async (v: any) => { const r = await rankCategories({ title: v.title, tags: v.tags, description: v.description, creatorName: v.creator, people: [...(Array.isArray(v.people) ? v.people : []), ...(Array.isArray(v.actors) ? v.actors : [])], genres: v.genres, text: v.text }); return { suggested: r.guess, candidates: r.candidates }; };
/** Body: { url }: finds every video on the submitted page and returns them with suggested categories. */
adminVideos.post('/scan', async (req, res) => {
  const url = String(req.body?.url || '').trim();
  if (!url) return res.status(400).json({ error: 'Paste a link to a page' });
  const r = await scanUrl(url, { details: req.body?.details !== false });
  if (!r.ok) return res.json(r);
  // Which of these are already on the site, and where each would go.
  const keys = r.videos.map((v) => linkKey(v.link));
  const have = new Set<string>();
  for (let i = 0; i < keys.length; i += 500) for (const d of await db.find<any>('media', { filter: { linkKey: { $in: keys.slice(i, i + 500) } } })) have.add(d.linkKey);
  const videos = await Promise.all(r.videos.map(async (v) => ({ ...v, exists: have.has(linkKey(v.link)), ...(await rank(v)) })));
  res.json({ ...r, videos });
});

/** Eporner directory responses are cached briefly to avoid repeated API calls while browsing. */
const EPORNER_CACHE_TTL = 15 * 60_000;
let epornerCategoriesCache: { at: number; items: Array<{ name: string; slug: string }> } | null = null;
const epornerPornstarsCache = new Map<string, { at: number; data: any }>();
let epornerRemovedCache: { at: number; ids: string[] } | null = null;

async function epornerRemovedIds(): Promise<string[]> {
  if (epornerRemovedCache && Date.now() - epornerRemovedCache.at < EPORNER_CACHE_TTL) return epornerRemovedCache.ids;
  const response = await fetch('https://www.eporner.com/api/v2/video/removed/?format=json', { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Eporner removed-video list returned HTTP ${response.status}.`);
  const data: any = await response.json();
  if (!Array.isArray(data)) throw new Error('Eporner removed-video response is missing its ID list.');
  const ids = data.map((video: any) => String(video?.id || '').trim()).filter(Boolean);
  epornerRemovedCache = { at: Date.now(), ids };
  return ids;
}

adminVideos.get('/eporner/categories', async (_req, res) => {
  if (epornerCategoriesCache && Date.now() - epornerCategoriesCache.at < EPORNER_CACHE_TTL) {
    return res.json({ items: epornerCategoriesCache.items });
  }
  let response: Response;
  try {
    response = await fetch('https://www.eporner.com/api/v2/categories/?format=json', { signal: AbortSignal.timeout(15_000) });
  } catch (e: any) {
    console.warn(`[eporner] Category request failed: ${e?.message || 'network error'}`);
    return res.status(502).json({ error: 'Afrolix could not reach Eporner. Check the server’s outbound DNS/network access and try again.' });
  }
  if (!response.ok) return res.status(response.status === 503 ? 503 : 502).json({ error: `Eporner categories returned HTTP ${response.status}.` });
  let data: any;
  try {
    data = await response.json();
  } catch {
    return res.status(502).json({ error: 'Eporner categories returned invalid JSON.' });
  }
  if (!Array.isArray(data?.categories)) return res.status(502).json({ error: 'Eporner categories response is missing its category list.' });
  const items = data.categories.flatMap((item: any) => {
    const name = String(item?.name || '').trim();
    const slug = String(item?.slug || '').trim();
    return name && slug && !isBlocked({ category: name }) ? [{ name, slug }] : [];
  });
  epornerCategoriesCache = { at: Date.now(), items };
  res.setHeader('Cache-Control', 'private, max-age=900');
  res.json({ items });
});

adminVideos.get('/eporner/pornstars', async (req, res) => {
  const page = Math.max(1, Math.min(100_000, Math.floor(Number(req.query.page) || 1)));
  const perPage = 100;
  const cacheKey = `${page}:${perPage}`;
  const cached = epornerPornstarsCache.get(cacheKey);
  if (cached && Date.now() - cached.at < EPORNER_CACHE_TTL) {
    return res.json(cached.data);
  }

  const params = new URLSearchParams({ format: 'json', page: String(page), per_page: String(perPage) });
  let response: Response;
  try {
    response = await fetch(`https://www.eporner.com/api/v2/pornstars/?${params}`, { signal: AbortSignal.timeout(15_000) });
  } catch (e: any) {
    console.warn(`[eporner] Performer request failed: ${e?.message || 'network error'}`);
    return res.status(502).json({ error: 'Afrolix could not reach Eporner. Check the server’s outbound DNS/network access and try again.' });
  }
  if (!response.ok) {
    return res.status(response.status === 503 ? 503 : 502).json({ error: `Eporner performers returned HTTP ${response.status}.` });
  }

  let data: any;
  try {
    data = await response.json();
  } catch {
    return res.status(502).json({ error: 'Eporner performers returned invalid JSON.' });
  }
  if (!Array.isArray(data?.pornstars)) {
    return res.status(502).json({ error: 'Eporner performers response is missing its performer list.' });
  }

  const items = data.pornstars.flatMap((person: any) => {
    const name = String(person?.name || '').trim();
    if (!name || isBlocked({ title: name })) return [];
    const rawCount = Number(person?.videos);
    const videoCount = Number.isFinite(rawCount) && rawCount >= 0 ? rawCount : null;
    return [{
      name,
      slug: String(person?.slug || actorSlug(name)),
      videoCount,
    }];
  });
  const result = {
    items,
    page: Number(data.page) || page,
    totalPages: Math.max(1, Number(data.total_pages) || 1),
    totalCount: Math.max(0, Number(data.total_count) || 0),
  };
  epornerPornstarsCache.set(cacheKey, { at: Date.now(), data: result });
  if (epornerPornstarsCache.size > 200) epornerPornstarsCache.clear();
  res.setHeader('Cache-Control', 'private, max-age=900');
  res.json(result);
});

adminVideos.get('/eporner/removed', async (_req, res) => {
  try {
    const ids = await epornerRemovedIds();
    res.setHeader('Cache-Control', 'private, max-age=900');
    res.json({ ids });
  } catch (e: any) {
    console.warn(`[eporner] Removed-video request failed: ${e?.message || 'network error'}`);
    res.status(502).json({ error: e?.message || 'Could not check Eporner removed videos. Try again shortly.' });
  }
});

adminVideos.post('/eporner/status', async (req, res) => {
  const requestedIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = [...new Set<string>(requestedIds
    .map((id) => String(id || '').trim())
    .filter((id) => /^[A-Za-z0-9]{11}$/.test(id)))].slice(0, 100);
  if (!ids.length) return res.status(400).json({ error: 'Send up to 100 valid Eporner video IDs.' });
  const params = new URLSearchParams({ id: ids.join(',') });
  let response: Response;
  try {
    response = await fetch(`https://www.eporner.com/api/v2/video/status/?${params}`, { signal: AbortSignal.timeout(15_000) });
  } catch (e: any) {
    console.warn(`[eporner] Video-status request failed: ${e?.message || 'network error'}`);
    return res.status(502).json({ error: 'Could not check Eporner video status. Try again shortly.' });
  }
  if (!response.ok) {
    return res.status(response.status === 503 ? 503 : 502).json({ error: `Eporner video-status request returned HTTP ${response.status}.` });
  }
  let status: unknown;
  try {
    status = await response.json();
  } catch {
    return res.status(502).json({ error: 'Eporner video-status response was invalid JSON.' });
  }
  try {
    const removed = new Set(await epornerRemovedIds());
    res.json({ ids, status, removed: ids.filter((id) => removed.has(id)) });
  } catch (e: any) {
    console.warn(`[eporner] Could not verify removed IDs: ${e?.message || 'network error'}`);
    res.status(502).json({ error: e?.message || 'Could not verify Eporner removed videos.' });
  }
});

adminVideos.get('/eporner/history', async (_req, res) => {
  const logs = await db.find<any>('activityLogs', {
    filter: { actionType: 'eporner-import' },
    sort: { timestamp: -1 },
    limit: 50,
  });
  res.json({ items: logs.map((log) => log.epornerImport).filter(Boolean) });
});

adminVideos.post('/eporner/history', async (req, res) => {
  const user = (req as any).user;
  const number = (value: unknown) => Math.max(0, Math.floor(Number(value) || 0));
  const words = (value: unknown) => (Array.isArray(value) ? value : [])
    .map((item: unknown) => String(item || '').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 100);
  const item = {
    at: new Date().toISOString(),
    query: String(req.body?.query || '').trim().slice(0, 100),
    categories: words(req.body?.categories),
    performers: words(req.body?.performers),
    created: number(req.body?.created),
    duplicates: number(req.body?.duplicates),
    failed: number(req.body?.failed),
  };
  await db.put('activityLogs', {
    id: newId(),
    actionType: 'eporner-import',
    details: `Eporner import: ${item.created} imported, ${item.duplicates} duplicates, ${item.failed} failed`,
    userId: user.id,
    timestamp: item.at,
    epornerImport: item,
  });
  res.json({ item });
});

/** Searches the official API and filters returned metadata locally; category/performer filters are not API parameters. */
adminVideos.post('/eporner/search', async (req, res) => {
  const search = String(req.body?.query || '').trim().slice(0, 100);
  const names = (value: unknown): string[] => (Array.isArray(value) ? value : [value])
    .map((item: unknown) => String(item || '').trim().slice(0, 80))
    .filter(Boolean);
  const categories = [...new Set(names(req.body?.categories ?? req.body?.category))];
  const actors = [...new Set(names(req.body?.actors ?? req.body?.actor))];
  const query = search || 'all';
  const singleId = !categories.length && !actors.length && /^[A-Za-z0-9]{11}$/.test(query);
  const page = Math.max(1, Math.min(100_000, Math.floor(Number(req.body?.page) || 1)));
  const perPage = Math.max(1, Math.min(1000, Math.floor(Number(req.body?.perPage) || 100)));
  const orders = new Set(['latest', 'longest', 'shortest', 'top-rated', 'most-popular', 'top-weekly', 'top-monthly']);
  const order = orders.has(String(req.body?.order)) ? String(req.body.order) : 'latest';
  const params = new URLSearchParams(singleId
    ? { id: query, format: 'json', thumbsize: 'big', thumbs: 'default', fields: 'categories,pornstars,quality' }
    : { query, page: String(page), per_page: String(perPage), order, format: 'json', thumbsize: 'big', thumbs: 'default', fields: 'categories,pornstars,quality' });
  const endpoint = singleId ? 'video/id' : 'video/search';

  let response: Response;
  try {
    response = await fetch(`https://www.eporner.com/api/v2/${endpoint}/?${params}`, { signal: AbortSignal.timeout(15_000) });
  } catch (e: any) {
    console.warn(`[eporner] API request failed: ${e?.message || 'network error'}`);
    return res.status(502).json({ error: 'Afrolix could not reach Eporner. Check the server’s outbound DNS/network access and try again.' });
  }
  if (!response.ok) {
    if (response.status === 503) {
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) res.setHeader('Retry-After', retryAfter);
      return res.status(503).json({ error: 'The Eporner API is temporarily unavailable. Please try again later.' });
    }
    return res.status(502).json({ error: `The Eporner API returned HTTP ${response.status}.` });
  }

  let data: any;
  try {
    data = await response.json();
  } catch {
    return res.status(502).json({ error: 'The Eporner API returned invalid JSON.' });
  }
  const sourceVideos = singleId ? (data?.id ? [data] : []) : data?.videos;
  if (!Array.isArray(sourceVideos)) return res.status(502).json({ error: 'The Eporner API response did not contain a video list.' });

  const selectedCategories = new Set(categories.map(actorSlug));
  const selectedActors = new Set(actors.map(actorSlug));
  const videos = sourceVideos.flatMap((v: any) => {
    const link = String(v?.url || '');
    const imageUrl = (raw: unknown) => {
      try {
        const image = new URL(String(raw || ''));
        return image.protocol === 'https:' && (image.hostname === 'eporner.com' || image.hostname.endsWith('.eporner.com')) ? image.toString() : '';
      } catch {
        return '';
      }
    };
    try {
      const parsed = new URL(link);
      if (parsed.protocol !== 'https:' || !(parsed.hostname === 'eporner.com' || parsed.hostname.endsWith('.eporner.com'))) return [];
    } catch {
      return [];
    }
    const categories = (Array.isArray(v.categories) ? v.categories : []).map((c: any) => String(c?.name || '').trim()).filter(Boolean).slice(0, 10);
    const people = (Array.isArray(v.pornstars) ? v.pornstars : []).map((p: any) => String(p?.name || '').trim()).filter(Boolean).slice(0, 20);
    if (selectedCategories.size && !categories.some((category: string) => selectedCategories.has(actorSlug(category)))) return [];
    if (selectedActors.size && !people.some((person: string) => selectedActors.has(actorSlug(person)))) return [];
    const title = String(v.title || '').trim().slice(0, 200);
    const tags = String(v.keywords || '').split(',').map((x: string) => x.trim()).filter(Boolean).slice(0, 25);
    if (isBlocked({ title, category: categories.join(' '), tags: [...tags, ...people] })) return [];
    const thumbs = (Array.isArray(v.thumbs) ? v.thumbs : []).map((t: any) => imageUrl(t?.src)).filter(Boolean).slice(0, 12);
    const rating = Number(v.rate);
    return [{
      id: String(v.id || '').trim(),
      title,
      link,
      thumbnail: imageUrl(v.default_thumb?.src),
      thumbnails: thumbs,
      duration: Number(v.length_sec) || undefined,
      tags,
      people,
      genres: categories,
      uploadDate: String(v.added || ''),
      sourceViews: Number(v.views) || undefined,
      sourceRating: Number.isFinite(rating) && rating > 0 ? Math.min(100, Math.round(rating <= 5 ? rating * 20 : rating)) : undefined,
      quality: String(v.quality?.max || ''),
    }];
  }).filter((v: any) => v.id && v.title && v.link);

  const keys = videos.map((v: any) => linkKey(v.link));
  const ids = videos.map((v: any) => v.id).filter(Boolean);
  const have = new Set<string>();
  for (let i = 0; i < Math.max(keys.length, ids.length); i += 500) {
    const [byLink, byId] = await Promise.all([
      db.find<any>('media', { filter: { linkKey: { $in: keys.slice(i, i + 500) } } }),
      db.find<any>('media', { filter: { id: { $in: ids.slice(i, i + 500) } } }),
    ]);
    for (const d of [...byLink, ...byId]) {
      if (d.linkKey) have.add(d.linkKey);
      if (d.id) have.add(`id:${d.id}`);
    }
  }
  const reviewed = videos.map((v: any) => ({
    ...v,
    exists: have.has(linkKey(v.link)) || (!!v.id && have.has(`id:${v.id}`)),
  }));
  res.json({
    ok: true,
    source: 'eporner',
    url: `https://www.eporner.com/api/v2/${endpoint}/`,
    videos: reviewed,
    page: singleId ? 1 : Number(data.page) || page,
    totalPages: singleId ? 1 : Math.max(1, Number(data.total_pages) || Math.ceil((Number(data.total_count) || videos.length) / perPage)),
    totalCount: singleId ? videos.length : Number(data.total_count) || 0,
    filteredCount: videos.length,
  });
});

// --- Automatic categories ---

/** Body: { videos: [{ title, tags, description, creator }] } → the best category for each (nothing saved). */
adminVideos.post('/suggest-categories', async (req, res) => {
  const list = (Array.isArray(req.body?.videos) ? req.body.videos : []).slice(0, 300);
  const ranked = await Promise.all(list.map((v: any) => rank({ ...v, creator: v?.creator || v?.creatorName })));
  res.json({ suggestions: ranked.map((r) => r.suggested), candidates: ranked.map((r) => r.candidates) });
});

/** Body: { all?: boolean, dryRun?: boolean }: place videos without a category (or re-check every video). */
adminVideos.post('/auto-categorise', async (req, res) => {
  const user = (req as any).user;
  const out = await autoCategoriseAll({ all: Boolean(req.body?.all), dryRun: Boolean(req.body?.dryRun) });
  if (!req.body?.dryRun && out.changed) {
    clearTrendingCache();
    notifySearchEngines([]);
    await logActivity('update', `Auto-categorised ${out.changed} video(s)`, user.id);
  }
  res.json(out);
});

/** The performers, tags and studios in use, most used first (for autocomplete in the editor). */
adminVideos.get('/names', async (_req, res) => {
  res.json(await namesInUse());
});

/** Body: { apply?: boolean, tags?: boolean, actors?: boolean }: clean tags, add known names found in titles, list duplicates. */
adminVideos.post('/tidy', async (req, res) => {
  const user = (req as any).user;
  const apply = Boolean(req.body?.apply);
  const out = await tidyVideos({ apply, tags: req.body?.tags !== false, actors: req.body?.actors !== false });
  if (apply && (out.tags.videos || out.actors.videos)) {
    clearTrendingCache();
    clearNamesCache();
    await logActivity('update', `Tidy up: cleaned tags on ${out.tags.videos} and added names to ${out.actors.videos} video(s)`, user.id);
  }
  res.json(out);
});

// --- Add / edit / delete one video ---

// --- HD thumbnails ---
/** Start making every thumbnail HD (or only ones never checked), in the background. */
// From the buttons: pictures that can't be enlarged are replaced with a matching HD picture from pornpics.com.
adminVideos.post('/thumbs/hd', async (req, res) => {
  const b = req.body || {};
  // "Make all HD": pictures are enlarged, and only ones that can't be made HD are replaced from pornpics.com.
  // Replacing every picture (replaceAll) happens only when asked for explicitly.
  res.json(await upgradeAll({ onlyUnchecked: !!b.onlyUnchecked, pornpics: b.pornpics !== false, replaceAll: b.replaceAll === true, redo: !!b.redo }));
});
adminVideos.get('/thumbs/hd', async (_req, res) => {
  const [hd, low, unchecked, pornpics, total] = await Promise.all([db.count('media', { thumbHd: true }), db.count('media', { thumbHd: false }), db.count('media', { thumbChecked: { $exists: false } }), db.count('media', { thumbSource: 'pornpics' }), db.count('media', {})]);
  res.json({ ...hdJob, counts: { hd, low, unchecked, pornpics, total }, hdWidth: HD_WIDTH });
});
/** Queue selected low-resolution thumbnails for a best-source/HD search. */
adminVideos.post('/thumbs/selected', async (req, res) => {
  const ids: string[] = Array.isArray(req.body?.ids) ? [...new Set<string>(req.body.ids.map((id: unknown) => String(id)).filter((id: string) => !!id))] : [];
  if (!ids.length) return res.status(400).json({ error: 'Select at least one video' });
  if (ids.length > 100) return res.status(400).json({ error: 'Improve thumbnails for at most 100 selected videos at a time' });
  res.json({ ...(await upgradeAll({ ids, lowOnly: true, pornpics: true, redo: true })), requested: ids.length });
});
/** Make one video's thumbnail HD now. */
adminVideos.post('/:id/thumb/hd', async (req, res) => {
  const doc: any = await db.get('media', String(req.params.id));
  if (!doc) return res.status(404).json({ error: 'That video no longer exists' });
  const used = await usedPictures(doc.id);
  // One video, on request: always look for its best pornpics.com match (even if it already has one).
  const r = await makeHd(doc, { pornpics: req.body?.pornpics !== false, replaceAll: true, redo: true, used });
  const after: any = (await db.get('media', doc.id)) || doc;
  res.json({ result: r && { ...r, source: after.thumbSource || '', match: after.thumbMatch || '' }, video: toAdmin(after) });
});
/** Put back the picture a video had before it was replaced from pornpics.com. */
adminVideos.post('/:id/thumb/restore', async (req, res) => {
  const doc: any = await db.get('media', String(req.params.id));
  if (!doc) return res.status(404).json({ error: 'That video no longer exists' });
  if (!doc.thumbOriginal) return res.status(400).json({ error: 'There is no earlier picture to put back' });
  const s = await measure(doc.thumbOriginal);
  const next = { ...doc, thumbnailUrl: doc.thumbOriginal, thumbOriginal: '', thumbSource: '', thumbFrom: '', thumbMatch: '', thumbFocus: null, thumbPicked: false, thumbW: s?.w || 0, thumbH: s?.h || 0, thumbHd: s ? s.w >= HD_WIDTH || s.h >= 700 : false, updatedAt: new Date().toISOString() };
  await db.put('media', next);
  clearTrendingCache();
  res.json(toAdmin(next));
});
/** Every picture worth considering for a video, ranked (its page, saved ones, pornpics.com). ?q= other words. */
adminVideos.get('/:id/thumb/candidates', async (req, res) => {
  const doc: any = await db.get('media', String(req.params.id));
  if (!doc) return res.status(404).json({ error: 'That video no longer exists' });
  const r = await thumbCandidates(doc, { q: String(req.query.q || '').trim() || undefined, page: req.query.page !== '0' });
  res.json({ ...r, ai: !!config.openRouterApiKey });
});
/** Asks an AI model that can see pictures which one makes the best thumbnail. Body: { urls?: string[] } */
adminVideos.post('/:id/thumb/ai-pick', async (req, res) => {
  const doc: any = await db.get('media', String(req.params.id));
  if (!doc) return res.status(404).json({ error: 'That video no longer exists' });
  let list: Array<{ url: string; preview?: string }> = (Array.isArray(req.body?.candidates) ? req.body.candidates : [])
    .filter((c: any) => c && typeof c.url === 'string' && /^https?:\/\//.test(c.url))
    .map((c: any) => ({ url: String(c.url), preview: typeof c.preview === 'string' && /^https?:\/\//.test(c.preview) ? c.preview : undefined }))
    .slice(0, 8);
  if (list.length < 2) list = (await thumbCandidates(doc)).candidates.filter((c) => /^https?:/.test(c.url)).slice(0, 8);
  try { res.json(await aiPick(doc, list)); }
  catch (e: any) { res.status(e.status || 502).json({ error: e.message || 'AI could not choose' }); }
});
/** Pictures from pornpics.com to replace a video's thumbnail. ?q= changes the search words. */
adminVideos.get('/:id/thumb/search', async (req, res) => {
  const doc: any = await db.get('media', String(req.params.id));
  if (!doc) return res.status(404).json({ error: 'That video no longer exists' });
  const q = String(req.query.q || '').trim() || searchWordsFor(doc);
  try { res.json({ q, images: await searchPornpics(q) }); }
  catch (e: any) { res.status(502).json({ error: `Couldn't search pornpics.com: ${e?.message || 'no answer'}` }); }
});
/** Use a picture as the thumbnail (checks it loads and records its size). */
adminVideos.put('/:id/thumb', async (req, res) => {
  const doc: any = await db.get('media', String(req.params.id));
  if (!doc) return res.status(404).json({ error: 'That video no longer exists' });
  const url = String(req.body?.url || '').trim();
  const uploaded = /^\/api\/files\/[\w.-]+$/.test(url);
  if (!/^https?:\/\//i.test(url) && !uploaded) return res.status(400).json({ error: 'Send the picture link' });
  const s = uploaded ? await uploadedSize(url) : await measure(url);
  if (!s) return res.status(400).json({ error: "That picture didn't load. Try another one." });
  const fromPp = !uploaded && /pornpics/i.test(new URL(url).hostname);
  // Keep the first picture the video had so "Put back original" always works (cleared when that one is chosen again).
  const original = doc.thumbOriginal || (doc.thumbnailUrl !== url ? doc.thumbnailUrl : '') || '';
  const next = { ...doc, thumbnailUrl: url, thumbFocus: null, thumbPicked: true, thumbOriginal: original === url ? '' : original, ...(fromPp ? { thumbSource: 'pornpics', thumbFrom: String(req.body?.from || ''), thumbMatch: String(req.body?.title || '').slice(0, 200) } : { thumbSource: req.body?.from === 'upload' ? 'upload' : '', thumbFrom: '', thumbMatch: '' }), thumbW: s.w, thumbH: s.h, thumbHd: s.w >= HD_WIDTH || s.h >= 700, thumbChecked: new Date().toISOString(), updatedAt: new Date().toISOString() };
  await db.put('media', next);
  clearTrendingCache();
  res.json(toAdmin(next));
});

/** The size of an uploaded picture (/api/files/…). */
async function uploadedSize(url: string): Promise<{ w: number; h: number } | null> {
  const f = await openFile(url.slice('/api/files/'.length)).catch(() => null);
  if (!f || !/image/.test(f.contentType)) return null;
  const chunks: Buffer[] = [];
  for await (const c of f.stream(0, Math.min(f.size, 262144) - 1) as any) chunks.push(Buffer.from(c));
  return sizeOf(Buffer.concat(chunks));
}

adminVideos.post('/', async (req, res) => {
  const user = (req as any).user;
  const n = normalizeVideo(req.body);
  if (!n.ok) return res.status(400).json({ error: n.error });
  const { map } = await resolveCategories([n.video.category], { create: false });
  const now = new Date().toISOString();
  let slug = map.get(n.video.category) || (n.video.category ? slugify(n.video.category) : '');
  const guess = slug ? null : await guessCategory({ ...n.video, people: n.video.actors }, undefined, { allowNew: true });
  if (guess) { slug = await ensureCategory(guess); n.video.tags = withAlso(n.video.tags, guess); }
  const doc = prepareVideo(
    applyClean({ id: newId(), views: 0, createdAt: now, updatedAt: now, uploadedBy: user.id, userId: user.id, ...(guess ? { autoCategory: true } : {}) }, n.video, slug),
  );
  clearAutoCategoryModel();
  await db.put('media', doc);
  clearTrendingCache();
  await logActivity('create', `Added video: ${doc.title}`, user.id);
  if (doc.published !== false) notifySearchEngines([videoPath(doc)]);
  res.status(201).json(toAdmin(doc));
  makeHd(doc).catch(() => {}); // HD picture in the background
});

adminVideos.put('/:id', async (req, res) => {
  const user = (req as any).user;
  const existing: any = await db.get('media', String(req.params.id));
  if (!existing) return res.status(404).json({ error: 'That video no longer exists' });
  const n = normalizeVideo({ ...toAdmin(existing), ...req.body });
  if (!n.ok) return res.status(400).json({ error: n.error });
  const { map } = await resolveCategories([n.video.category], { create: false });
  const oldThumb = existing.thumbnailUrl || '';
  const doc = prepareVideo(applyClean(existing, n.video, map.get(n.video.category) || ''));
  doc.updatedAt = new Date().toISOString();
  const thumbChanged = (doc.thumbnailUrl || '') !== oldThumb;
  if (thumbChanged) { delete doc.thumbW; delete doc.thumbH; delete doc.thumbHd; delete doc.thumbChecked; doc.thumbPicked = true; doc.thumbSource = ''; if (!doc.thumbOriginal && oldThumb) doc.thumbOriginal = oldThumb; }
  await db.put('media', doc);
  clearTrendingCache();
  clearAutoCategoryModel();
  await logActivity('update', `Edited video: ${doc.title}`, user.id);
  notifySearchEngines(doc.published !== false ? [videoPath(doc)] : []);
  res.json(toAdmin(doc));
  if (thumbChanged) makeHd(doc).catch(() => {});
});

adminVideos.delete('/:id', async (req, res) => {
  const user = (req as any).user;
  const existing: any = await db.get('media', String(req.params.id));
  if (!existing) return res.status(404).json({ error: 'Not found' });
  await db.remove('media', existing.id);
  await db.removeWhere('reactions', { mediaId: existing.id });
  clearTrendingCache();
  await logActivity('delete', `Deleted video: ${existing.title}`, user.id);
  res.json({ ok: true });
});

// --- Import (the browser sends big files in batches of a few hundred) ---

/**
 * Body: {
 *   items: [...],              up to 1000 rows
 *   mode: "skip" | "update" | "add",   skip = ignore videos already on the site (matched by id or link)
 *                                      update = change videos already on the site, add the rest
 *                                      add = add every row as a new video, even duplicates
 *   createCategories: boolean, create categories that don't exist yet
 *   offset: number,            how many rows came before this batch (for row numbers)
 *   batchStart: number         timestamp shared by all batches so the file's order is kept
 * }
 */
adminVideos.post('/import', async (req, res) => {
  const user = (req as any).user;
  const { items, mode = 'skip', createCategories = true } = req.body || {};
  const offset = Math.max(0, Number(req.body?.offset) || 0);
  const batchStart = Number(req.body?.batchStart) > Date.now() - 86400000 ? Number(req.body.batchStart) : Date.now();
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Send a list of videos in "items"' });
  if (items.length > 1000) return res.status(400).json({ error: 'Send at most 1000 videos per request' });
  if (!['skip', 'update', 'add'].includes(mode)) return res.status(400).json({ error: 'Unknown import mode' });

  const failed: { row: number; title: string; error: string }[] = [];
  const outcomes: { index: number; status: 'created' | 'updated' | 'skipped' | 'failed'; id?: string; error?: string }[] = [];
  const rows: { row: number; index: number; video: any; present: string[] }[] = [];
  let warnings = 0;
  items.forEach((raw: unknown, i: number) => {
    const n = normalizeVideo(raw);
    if (n.ok) {
      rows.push({ row: offset + i + 1, index: i, video: n.video, present: n.present });
      warnings += n.warnings.length;
    } else {
      const error = n.error;
      failed.push({ row: offset + i + 1, title: String((raw as any)?.title ?? (raw as any)?.name ?? '').slice(0, 80), error });
      outcomes.push({ index: i, status: 'failed', error });
    }
  });

  // What's already on the site?
  const byLink = new Map<string, any>();
  const byId = new Map<string, any>();
  if (mode !== 'add' || rows.some((r) => r.video.id)) {
    const keys = [...new Set(rows.map((r) => linkKey(r.video.link)))];
    const ids = [...new Set(rows.map((r) => r.video.id).filter(Boolean))] as string[];
    for (const part of chunks(keys, 500)) for (const d of await db.find('media', { filter: { linkKey: { $in: part } } })) byLink.set(d.linkKey, d);
    for (const part of chunks(ids, 500)) for (const d of await db.find('media', { filter: { id: { $in: part } } })) byId.set(d.id, d);
  }

  const { map: catMap, created: newCategories } = await resolveCategories(
    rows.map((r) => r.video.category),
    { create: !!createCategories },
  );

  const toSave: any[] = [];
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const now = new Date().toISOString();

  let autoPlaced = 0;
  let fallbackCategory = '';
  for (const { row, index, video, present } of rows) {
    const key = linkKey(video.link);
    const existing = (video.id && byId.get(video.id)) || (mode !== 'add' ? byLink.get(key) : undefined);
    let slug = catMap.get(video.category) || (video.category ? slugify(video.category) : '');
    // No category given: place it automatically from its title, tags, description and the person in it.
    if (!slug && !(existing && mode !== 'add' && existing.categoryKey && !present.includes('category'))) {
      const g = await guessCategory({ ...video, people: video.actors }, undefined, { allowNew: true });
      if (g) {
        slug = await ensureCategory(g);
        if (g.isNew && !newCategories.includes(g.name)) newCategories.push(g.name);
        autoPlaced++;
        if (!present.includes('category')) present.push('category');
        if (g.also?.length) { video.tags = withAlso(video.tags, g); if (!present.includes('tags')) present.push('tags'); }
      } else {
        if (!fallbackCategory) {
          const fallback = await resolveCategories(['Uncategorised'], { create: true });
          fallbackCategory = fallback.map.get('Uncategorised') || 'uncategorised';
          if (fallback.created.length) newCategories.push(...fallback.created);
        }
        slug = fallbackCategory;
        if (!present.includes('category')) present.push('category');
      }
    }

    if (existing && mode === 'skip') {
      skipped++;
      outcomes.push({ index, status: 'skipped', id: existing.id || video.id });
      continue;
    }
    if (existing && mode === 'update') {
      const doc = prepareVideo(applyClean(existing, video, slug, present));
      if (present.includes('views') && video.views !== undefined) doc.views = video.views;
      doc.updatedAt = now;
      toSave.push(doc);
      updated++;
      outcomes.push({ index, status: 'updated', id: doc.id });
      continue;
    }
    // New video. A row's own id is only reused when nothing on the site has it.
    const id = video.id && !byId.has(video.id) ? video.id : newId();
    const doc = prepareVideo(
      applyClean(
        {
          id,
          views: video.views ?? 0,
          // Rows keep the file's order: the first row is the "newest".
          createdAt: video.createdAt || new Date(batchStart - row).toISOString(),
          updatedAt: now,
          uploadedBy: user.id,
          userId: user.id,
        },
        video,
        slug,
      ),
    );
    if (/(?:^|\.)eporner\.com$/i.test(new URL(video.link).hostname)) doc.thumbPicked = true;
    toSave.push(doc);
    byId.set(id, doc);
    if (mode !== 'add') byLink.set(key, doc);
    created++;
    outcomes.push({ index, status: 'created', id: doc.id });
  }

  await db.putMany('media', toSave);
  notifySearchEngines(toSave.filter((d: any) => d.published !== false).map((d: any) => videoPath(d)));
  if (created || updated) clearTrendingCache();
  if (created || updated) clearAutoCategoryModel();
  res.json({
    created, updated, skipped, failed: failed.slice(0, 200), failedCount: failed.length, warnings, newCategories, autoPlaced,
    ...(req.body?.returnResults === true ? { results: outcomes.sort((a, b) => a.index - b.index) } : {}),
  });
  // The best picture for each new video, in the background: enlarged when possible, and replaced with the best
  // pornpics.com match (from its title, names, tags and category) when it can't be made HD. Queued if a run is going.
  if (created) upgradeAll({ onlyUnchecked: true, pornpics: true }).catch(() => {});
});

// --- Bulk actions ---

/**
 * Body: { action, ids?: string[], filter?: { q, status, category }, expectedCount?: number, category?: string }
 * Use "ids" for ticked rows, or "filter" + "expectedCount" for everything matching the current search.
 * action: publish | unpublish | pin | unpin | category | delete
 */
adminVideos.post('/bulk', async (req, res) => {
  const user = (req as any).user;
  const { action, ids, filter: f, expectedCount, category } = req.body || {};
  if (!['publish', 'unpublish', 'pin', 'unpin', 'category', 'delete', 'tags', 'actors'].includes(action)) return res.status(400).json({ error: 'Unknown action' });
  const words = (x: unknown) => (Array.isArray(x) ? x : typeof x === 'string' ? x.split(',') : []).map((w) => String(w).trim()).filter(Boolean).slice(0, 50);
  const add = words(req.body?.add), drop = words(req.body?.remove);
  if ((action === 'tags' || action === 'actors') && !add.length && !drop.length) return res.status(400).json({ error: 'Say what to add or remove' });

  let filter: any;
  if (Array.isArray(ids)) {
    if (!ids.length) return res.status(400).json({ error: 'Select at least one video' });
    if (ids.length > 1000) return res.status(400).json({ error: 'Select at most 1000 videos, or use "select all matching"' });
    filter = { id: { $in: ids.map(String) } };
  } else if (f && typeof f === 'object') {
    filter = await videoFilter({ q: f.q, status: f.status, category: f.category, actor: f.actor, needs: f.needs });
    // Safety: only act if the list still has the size the admin was looking at.
    const now = await db.count('media', filter);
    if (now !== Number(expectedCount)) {
      return res.status(409).json({ error: `The list changed (${now} videos now match, you were looking at ${expectedCount}). Reload and try again.` });
    }
  } else {
    return res.status(400).json({ error: 'Say which videos: "ids" or "filter"' });
  }

  let count = 0;
  if (action === 'delete') {
    // Likes of deleted videos go too, so nothing is left behind.
    const gone = (await db.find('media', { filter, limit: 100000 })).map((m: any) => m.id);
    count = await db.removeWhere('media', filter);
    for (let i = 0; i < gone.length; i += 1000) await db.removeWhere('reactions', { mediaId: { $in: gone.slice(i, i + 1000) } });
  }
  else if (action === 'publish') count = await db.updateMany('media', { ...filter, blocked: { $ne: true } }, { published: true });
  else if (action === 'unpublish') count = await db.updateMany('media', filter, { published: false });
  else if (action === 'pin') count = await db.updateMany('media', filter, { featured: true, updatedAt: new Date().toISOString() });
  else if (action === 'unpin') count = await db.updateMany('media', filter, { featured: false });
  else if (action === 'tags' || action === 'actors') count = await editLists(filter, action, add, drop);
  else {
    const { map } = await resolveCategories([String(category || '')], { create: false });
    const slug = category ? map.get(String(category)) || slugify(String(category)) : '';
    const safety = isBlocked({ category: slug });
    count = await db.updateMany('media', filter, {
      category: slug,
      categoryKey: slug,
      ...(safety ? { blocked: true, published: false, featured: false } : {}),
    });
  }
  clearTrendingCache();
  notifySearchEngines([]); // pages and sitemaps are rebuilt with the change
  await logActivity(action === 'delete' ? 'delete' : 'update', `Bulk ${action}: ${count} video(s)`, user.id);
  res.json({ ok: true, count });
});
