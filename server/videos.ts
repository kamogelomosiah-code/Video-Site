/**
 * Video logic shared by the public and admin APIs: how a video is stored, how lists are
 * filtered and sorted, what counts as "trending", and click counting.
 */
import { db, type Filter, type Sort } from './db';
import { hit } from './auth';
import { clearActorIndex } from './actors';
import { isBlocked } from './safety';
import { actorSlug, foldText, linkKey, searchTextOf, slugify, type CleanVideo } from '../shared/video';

/** "goals" also matches "goal" (same rule as the public search). */
const variantsOf = (t: string) => {
  const out = new Set([t]);
  if (t.length > 3) {
    if (t.endsWith('ies')) out.add(t.slice(0, -3) + 'y');
    else if (/(ches|shes|xes|sses|zes)$/.test(t)) out.add(t.slice(0, -2));
    else if (t.endsWith('s') && !t.endsWith('ss')) out.add(t.slice(0, -1));
  }
  return [...out];
};
import type { PublicVideo } from '../shared/types';
import { cleanFocus } from '../shared/image';

export const linkOf = (m: any): string => m.externalUrl || m.redirectUrl || m.sourceUrl || '';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The site a video comes from, e.g. "youtube.com". Shown where an author would be. */
export const siteOf = (u: string) => { try { return new URL(u).hostname.replace(/^(www|m|mobile)\./, ''); } catch { return ''; } };

const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/** Trimmed, de-duplicated names (case and accents ignored), at most 20. */
export function cleanActors(list: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(list) ? list : []) {
    const n = String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const k = actorSlug(n);
    if (n.length > 1 && k && !seen.has(k)) { seen.add(k); out.push(n); }
    if (out.length >= 20) break;
  }
  return out;
}

/** Fills in the fields used for fast searching, sorting and duplicate checks. */
export function prepareVideo(doc: any): any {
  const link = linkOf(doc);
  doc.externalUrl = link;
  doc.playbackMode = 'external';
  doc.linkKey = link ? linkKey(link) : '';
  doc.creatorName = siteOf(link); // the "author" is always the site the video comes from
  doc.titleKey = String(doc.title || '').toLowerCase();
  doc.category = doc.category || '';
  doc.categoryKey = String(doc.category).toLowerCase();
  doc.tags = Array.isArray(doc.tags) ? doc.tags : [];
  doc.tagKeys = doc.tags.map((t: string) => String(t).toLowerCase());
  doc.actors = cleanActors(doc.actors);
  doc.actorKeys = doc.actors.map(actorSlug).filter(Boolean);
  doc.actorCount = doc.actors.length;
  doc.searchText = searchTextOf(doc);
  doc.searchV = 3; // version of the search text format (lets old videos be re-indexed once)
  doc.blocked = isBlocked(doc);
  doc.published = !doc.blocked && doc.published !== false;
  doc.featured = !doc.blocked && !!doc.featured;
  doc.views = Number(doc.views) || 0;
  doc.createdAt ||= new Date().toISOString();
  return doc;
}

/** Applies a validated video from the editor or an import onto a stored document. */
export function applyClean(doc: any, v: CleanVideo, categorySlug: string, present?: readonly string[]): any {
  // `present` limits the change to fields the row really had (so a partial update keeps the rest).
  const has = (k: string) => !present || present.includes(k);
  doc.title = v.title;
  doc.externalUrl = v.link;
  if (has('thumbnailUrl')) doc.thumbnailUrl = v.thumbnailUrl;
  if (has('thumbFocus')) doc.thumbFocus = v.thumbFocus ?? null;
  if (has('description')) doc.description = v.description;
  if (has('category')) doc.category = categorySlug;
  if (has('tags')) doc.tags = v.tags;
  if (has('duration')) doc.duration = v.duration;
  if (has('creatorName')) doc.creatorName = v.creatorName;
  if (has('actors')) doc.actors = v.actors;
  if (has('published')) doc.published = v.published;
  if (has('featured')) doc.featured = v.featured;
  // What the original site said (only filled in when the row has it).
  // Studio and quality can be edited (and cleared) in the editor; imports only fill them in.
  if (has('studio') && (v.studio || !present)) doc.studio = v.studio || '';
  if (has('quality') && (v.quality || !present)) doc.quality = v.quality || '';
  if (has('sourceDate') && v.sourceDate) doc.sourceDate = v.sourceDate;
  if (has('sourceViews') && v.sourceViews) doc.sourceViews = v.sourceViews;
  if (has('sourceRating') && v.sourceRating) doc.sourceRating = v.sourceRating;
  if (has('thumbnails') && v.thumbnails?.length) doc.thumbCandidates = v.thumbnails;
  return doc;
}

export function toPublic(m: any): PublicVideo {
  return {
    id: m.id,
    title: m.title,
    thumbnailUrl: m.thumbnailUrl || '',
    thumbFocus: m.thumbFocus || undefined,
    category: m.category || '',
    tags: m.tags || [],
    actors: m.actors || [],
    duration: m.duration || '',
    views: m.views || 0,
    likes: Math.max(0, m.likes || 0),
    dislikes: Math.max(0, m.dislikes || 0),
    creatorName: siteOf(linkOf(m)),
    featured: !!m.featured,
    createdAt: m.createdAt,
  };
}

/** The editable fields only — what the admin table and exports show. */
export function toAdmin(m: any) {
  return {
    id: m.id,
    title: m.title,
    externalUrl: linkOf(m),
    thumbnailUrl: m.thumbnailUrl || '',
    thumbFocus: m.thumbFocus || undefined,
    description: m.description || '',
    category: m.category || '',
    tags: m.tags || [],
    actors: m.actors || [],
    duration: m.duration || '',
    creatorName: siteOf(linkOf(m)),
    views: m.views || 0,
    published: m.published !== false,
    thumbW: m.thumbW || 0,
    thumbH: m.thumbH || 0,
    thumbHd: m.thumbHd ?? null,
    thumbSource: m.thumbSource || '',
    thumbOriginal: m.thumbOriginal || '',
    thumbPicked: !!m.thumbPicked,
    thumbMatch: m.thumbMatch || '',
    thumbFrom: m.thumbFrom || '',
    featured: !!m.featured,
    studio: m.studio || '',
    quality: m.quality || '',
    sourceDate: m.sourceDate || '',
    sourceViews: m.sourceViews || 0,
    sourceRating: m.sourceRating || 0,
    thumbCandidates: m.thumbCandidates || [],
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

// --- Lists ---

export interface VideoQuery {
  q?: string;
  category?: string;
  /** Exact tag (tag pages). */
  tag?: string;
  /** Admin only: all | published | draft | pinned */
  status?: string;
  publicOnly?: boolean;
  /** An actor's name or address key ("jane-doe"). */
  actor?: string;
  /** Admin only: videos missing something: category | picture | actors | description | tags */
  needs?: string;
}

export async function videoFilter(o: VideoQuery): Promise<Filter> {
  const f: Filter = {};
  if (o.publicOnly) f.blocked = { $ne: true };
  if (o.publicOnly || o.status === 'published') f.published = { $ne: false };
  else if (o.status === 'draft') f.published = false;
  else if (o.status === 'pinned') f.featured = true;

  if (o.category === '__none') f.categoryKey = '';
  else if (o.category && o.category !== 'all') {
    const cat: any = await db.findOne('categories', { slug: o.category });
    const keys = new Set<string>([o.category.toLowerCase()]);
    if (cat) [cat.slug, cat.name, ...(cat.tags || [])].forEach((k: string) => k && keys.add(String(k).toLowerCase()));
    const list = [...keys];
    f.$or = [{ categoryKey: { $in: list } }, { tagKeys: { $in: list } }];
  }

  if (o.tag) f.tagKeys = { $in: [String(o.tag).toLowerCase().slice(0, 60)] };
  if (o.actor) f.actorKeys = { $in: [actorSlug(String(o.actor).slice(0, 80))] };
  const needs: Filter[] = [];
  switch (o.needs) {
    case 'category': f.categoryKey = ''; break;
    case 'picture': needs.push({ thumbHd: false }, { thumbnailUrl: '' }, { thumbnailUrl: { $exists: false } }); break;
    case 'actors': f.actorCount = 0; break;
    case 'description': needs.push({ description: '' }, { description: { $exists: false } }); break;
    case 'tags': needs.push({ tagKeys: { $exists: false } }, { 'tagKeys.0': { $exists: false } }); break;
  }
  if (needs.length) f.$and = [...(f.$and || []), { $or: needs }];

  const terms = foldText(String(o.q || '')).replace(/#/g, ' ').split(' ').filter(Boolean).slice(0, 6);
  if (terms.length) f.searchText = { $regex: '^' + terms.map((t) => `(?=.*(?:${variantsOf(t).map(escapeRegex).join('|')}))`).join('') };
  return f;
}

export function videoSort(name?: string): Sort {
  switch (name) {
    case 'oldest': return { createdAt: 1 };
    case 'views': return { views: -1, createdAt: -1 };
    case 'low-engagement': return { views: 1, likes: 1, createdAt: -1 };
    case 'title': return { titleKey: 1 };
    case 'updated': return { updatedAt: -1, createdAt: -1 };
    case 'likes': return { likes: -1, views: -1 };
    // What the original site says: most watched there, and newest there.
    case 'source-views': return { sourceViews: -1, views: -1 };
    case 'source-newest': return { sourceDate: -1, createdAt: -1 };
    default: return { createdAt: -1 };
  }
}

// --- Categories ---

/** Turns whatever text a video has in "category" into the slug of a real category. */
export async function resolveCategories(
  names: string[],
  opts: { create: boolean },
): Promise<{ map: Map<string, string>; created: string[] }> {
  const cats: any[] = await db.list('categories');
  const byKey = new Map<string, any>();
  for (const c of cats) [c.slug, c.name].forEach((k) => k && byKey.set(String(k).toLowerCase(), c));
  const map = new Map<string, string>();
  const created: string[] = [];
  let order = cats.reduce((m, c) => Math.max(m, c.order || 0), 0);

  for (const raw of new Set(names.filter(Boolean))) {
    const hit = byKey.get(raw.toLowerCase()) || byKey.get(slugify(raw));
    if (hit) {
      map.set(raw, hit.slug);
      continue;
    }
    const slug = slugify(raw);
    if (!slug) continue;
    map.set(raw, slug);
    if (opts.create) {
      const cat = { id: `cat_${slug}`, slug, name: titleCase(raw.trim().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ')), order: ++order, active: true, description: '', tags: [] };
      await db.put('categories', cat);
      byKey.set(slug, cat);
      created.push(cat.name);
    }
  }
  return { map, created };
}

// --- Similar videos ---

/**
 * Videos like this one: the most shared tags first (the same category counts as one tag),
 * then the most viewed. Topped up with trending videos so the list is never empty.
 */
export async function similarTo(m: any, limit = 8): Promise<PublicVideo[]> {
  const tags: string[] = (m.tagKeys || []).slice(0, 20);
  const or: Filter[] = [];
  if (m.categoryKey) or.push({ categoryKey: m.categoryKey });
  if (tags.length) or.push({ tagKeys: { $in: tags } });
  const out: any[] = [];
  if (or.length) {
    const pool: any[] = await db.find('media', { filter: { published: { $ne: false }, blocked: { $ne: true }, id: { $ne: m.id }, $or: or }, sort: { views: -1, createdAt: -1 }, limit: 60 });
    const score = (x: any) => (x.tagKeys || []).filter((t: string) => tags.includes(t)).length + (m.categoryKey && x.categoryKey === m.categoryKey ? 1 : 0);
    out.push(...pool.map((x) => ({ x, s: score(x) })).sort((a, b) => b.s - a.s).map((p) => p.x));
  }
  const seen = new Set<string>([m.id, ...out.map((x) => x.id)]);
  const list = out.slice(0, limit).map(toPublic);
  if (list.length < limit) for (const t of (await trending(limit + 2)).items) if (!seen.has(t.id) && list.length < limit) (seen.add(t.id), list.push(t));
  return list;
}

// --- Trending & clicks ---

let trendCache: { at: number; value: { items: PublicVideo[]; tags: string[] } } | null = null;
let weekCache: { at: number; limit: number; items: Array<PublicVideo & { weekViews: number }> } | null = null;
export const clearTrendingCache = () => {
  trendCache = null;
  weekCache = null;
  clearActorIndex(); // performers' counts and pictures change with the videos
};
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const engagementScore = (m: any, recent = 0) =>
  ((recent || 0) + (m.likes || 0) * 3 + (m.views || 0) * 0.02) * (m.actorCount > 0 || m.actors?.length ? 1 : 0.25);

/** Pinned videos first, then recent views and likes from visitors, then overall views and likes. */
export async function trending(limit = 10): Promise<{ items: PublicVideo[]; tags: string[] }> {
  if (trendCache && Date.now() - trendCache.at < 60_000) return trendCache.value;
  const visible: Filter = { published: { $ne: false }, blocked: { $ne: true } };
  const ordered: any[] = [];
  const seen = new Set<string>();
  const add = (list: any[]) => {
    for (const m of list) if (!seen.has(m.id) && ordered.length < limit) (seen.add(m.id), ordered.push(m));
  };

  add(await db.find('media', { filter: { ...visible, featured: true }, sort: { updatedAt: -1 }, limit }));

  if (ordered.length < limit) {
    const days: any[] = await db.find('dailyViews', { filter: { day: { $gte: daysAgo(7) } } });
    const totals = new Map<string, number>();
    for (const d of days) totals.set(d.mediaId, (totals.get(d.mediaId) || 0) + (d.count || 0));
    const topIds = [...new Set([
      ...[...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit * 3).map(([id]) => id),
      ...(await db.find<any>('media', { filter: visible, sort: { likes: -1, createdAt: -1 }, limit: limit * 2 })).map((m) => m.id),
    ])];
    if (topIds.length) {
      const docs: any[] = await db.find('media', { filter: { ...visible, id: { $in: topIds } } });
      add(docs.sort((a, b) => engagementScore(b, totals.get(b.id)) - engagementScore(a, totals.get(a.id))));
    }
  }
  if (ordered.length < limit) {
    const [popular, liked] = await Promise.all([
      db.find<any>('media', { filter: visible, sort: { views: -1, createdAt: -1 }, limit: limit * 2 }),
      db.find<any>('media', { filter: visible, sort: { likes: -1, createdAt: -1 }, limit: limit * 2 }),
    ]);
    add([...new Map([...popular, ...liked].map((m) => [m.id, m])).values()]
      .sort((a, b) => engagementScore(b) - engagementScore(a)));
  }

  const counts = new Map<string, number>();
  for (const m of ordered) for (const t of m.tags || []) counts.set(String(t).toLowerCase(), (counts.get(String(t).toLowerCase()) || 0) + 1);
  const tags = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => t);

  const value = { items: ordered.map(toPublic), tags };
  trendCache = { at: Date.now(), value };
  return value;
}

/**
 * Most viewed in the last 7 days, with each video's views for that week. If fewer videos were
 * watched that week than `limit`, the list is filled with the most viewed overall (weekViews 0).
 */
export async function trendingWeek(limit = 24): Promise<Array<PublicVideo & { weekViews: number }>> {
  if (weekCache && weekCache.limit === limit && Date.now() - weekCache.at < 60_000) return weekCache.items;
  const visible: Filter = { published: { $ne: false }, blocked: { $ne: true } };
  const days: any[] = await db.find('dailyViews', { filter: { day: { $gte: daysAgo(7) } } });
  const totals = new Map<string, number>();
  for (const d of days) totals.set(d.mediaId, (totals.get(d.mediaId) || 0) + (d.count || 0));
  const ranked = [...totals.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, limit * 2).map(([id]) => id);

  const items: Array<PublicVideo & { weekViews: number }> = [];
  const seen = new Set<string>();
  if (ranked.length) {
    const likeRanked = await db.find<any>('media', { filter: visible, sort: { likes: -1, createdAt: -1 }, limit: limit * 2 });
    const ids = [...new Set([...ranked, ...likeRanked.map((m) => m.id)])];
    const docs: any[] = await db.find('media', { filter: { ...visible, id: { $in: ids } } });
    for (const m of docs.sort((a, b) =>
      engagementScore(b, totals.get(b.id)) - engagementScore(a, totals.get(a.id)))) {
      if (items.length >= limit) break;
      seen.add(m.id);
      items.push({ ...toPublic(m), weekViews: totals.get(m.id) || 0 });
    }
  }
  if (items.length < limit) {
    const [popular, liked] = await Promise.all([
      db.find<any>('media', { filter: visible, sort: videoSort('views'), limit: limit * 2 }),
      db.find<any>('media', { filter: visible, sort: { likes: -1, createdAt: -1 }, limit: limit * 2 }),
    ]);
    const more = [...new Map([...popular, ...liked].map((m) => [m.id, m])).values()]
      .sort((a, b) => engagementScore(b) - engagementScore(a));
    for (const m of more) {
      if (items.length >= limit) break;
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      items.push({ ...toPublic(m), weekViews: 0 });
    }
  }
  weekCache = { at: Date.now(), limit, items };
  return items;
}

/** Counts a click once per visitor per video every 6 hours. */
export async function recordClick(id: string, ip: string): Promise<void> {
  if (hit(`click:${ip}:${id}`, 1, 6 * 60 * 60 * 1000)) return;
  const day = new Date().toISOString().slice(0, 10);
  await db.inc('media', id, { views: 1 });
  await db.inc('dailyViews', `${id}:${day}`, { count: 1 }, { create: { mediaId: id, day } });
}

// --- Startup tidy-up ---

/** Older videos (from the previous site) get the new search/sort fields once. */
export async function migrateVideos(): Promise<void> {
  const all: any[] = await db.list('media');
  const flagged = all.filter(isBlocked);
  if (flagged.length) {
    await db.putMany('media', flagged.map((d) => ({ ...d, blocked: true, published: false, featured: false })));
    console.log(`Safety: unpublished ${flagged.length} videos`);
  }
  const stale = all.filter((m) => m.linkKey === undefined || m.searchText === undefined || m.titleKey === undefined || !m.createdAt || m.searchV !== 3);
  if (stale.length) {
    const now = Date.now();
    stale.forEach((m, i) => {
      if (!m.createdAt) m.createdAt = new Date(now - (stale.length - i) * 1000).toISOString();
      prepareVideo(m);
    });
    await db.putMany('media', stale);
    console.log(`[videos] Updated ${stale.length} existing video(s) for the new search and sorting`);
  }
  await db.removeWhere('dailyViews', { day: { $lt: daysAgo(35) } });
}

