/**
 * "Tidy up": one pass over every video that
 *  - cleans tags (same tag twice, junk like "hd", "xxx", "video", the site's own name, numbers),
 *  - adds known performers whose full name is in a video's title but missing from its names,
 *  - finds duplicates (same link, or the same title),
 * and reports what it would change before changing anything. Placing uncategorised videos is done by
 * autoCategoriseAll (autocat.ts), which the same screen runs.
 *
 * Also: the list of names and tags in use (for autocomplete in the editor), and bulk tag/name edits.
 */
import { db } from './db';
import { prepareVideo, siteOf, linkOf } from './videos';
import { actorSlug, foldText } from '../shared/video';

/** Tags that say nothing about a video on this kind of site. */
const JUNK = new Set([
  'hd', 'hq', 'sd', '4k', 'uhd', 'fhd', '1080p', '720p', '480p', '360p', '2160p', '60fps', 'mp4', 'video', 'videos', 'clip', 'clips', 'movie', 'movies',
  'porn', 'porno', 'sex', 'xxx', 'free', 'new', 'full', 'full video', 'watch', 'online', 'stream', 'tube', 'hot', 'best', 'top', 'more',
  'free porn', 'porn video', 'porn videos', 'sex video', 'sex videos', 'xxx video', 'xxx videos', 'hd porn', 'hd video', 'hd videos', 'adult', 'nsfw',
  'other', 'misc', 'uncategorized', 'uncategorised', 'none', 'n a', 'na', 'null', 'undefined',
]);

/** The site's own name in its different spellings ("xvideos.com" → "xvideos com", "xvideos"). */
function siteWords(link: string): string[] {
  const host = siteOf(link);
  if (!host) return [];
  const stem = host.split('.').slice(0, -1).join('.') || host;
  return [foldText(host), foldText(stem)].filter(Boolean);
}

/** Cleaned tags for one video: trimmed, one of each (case and accents ignored), junk and the site's name removed. */
export function cleanTags(tags: unknown, link = ''): string[] {
  const site = new Set(siteWords(link));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of Array.isArray(tags) ? tags : []) {
    const tag = String(t ?? '').replace(/^#/, '').replace(/\s+/g, ' ').trim();
    const k = foldText(tag);
    if (!k || k.length < 2 || tag.length > 40 || /^\d+$/.test(k) || JUNK.has(k) || site.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(tag);
    if (out.length >= 30) break;
  }
  return out;
}

const sameList = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every((x, i) => x === b[i]);
const titleKeyOf = (t: string) => foldText(t).replace(/\b(hd|4k|1080p|720p|full|video|xxx|porn)\b/g, ' ').replace(/\s+/g, ' ').trim();

export interface TidyReport {
  checked: number;
  tags: { videos: number; removed: number; examples: Array<{ id: string; title: string; before: string[]; after: string[] }> };
  actors: { videos: number; added: number; examples: Array<{ id: string; title: string; names: string[] }> };
  duplicates: Array<{ reason: 'same link' | 'same title'; items: Array<{ id: string; title: string; thumbnailUrl: string; createdAt: string; views: number; published: boolean; link: string }> }>;
}

/** Looks at every video; with apply, saves the tag and name fixes. Duplicates are only reported. */
export async function tidyVideos(opts: { apply?: boolean; tags?: boolean; actors?: boolean } = {}): Promise<TidyReport> {
  const doTags = opts.tags !== false, doActors = opts.actors !== false;
  const all: any[] = await db.find('media', { limit: 500_000 });
  const report: TidyReport = { checked: all.length, tags: { videos: 0, removed: 0, examples: [] }, actors: { videos: 0, added: 0, examples: [] }, duplicates: [] };

  // Performers already named on some video. Only full names (two words or more) are looked for in titles,
  // so a one-word stage name like "Angel" doesn't land on every title that says "angel".
  const known = new Map<string, { name: string; words: string; count: number }>();
  for (const d of all) for (const n of d.actors || []) {
    const k = actorSlug(n);
    const words = foldText(n);
    if (!k || words.split(' ').length < 2 || words.length < 6) continue;
    const e = known.get(k);
    if (e) e.count++; else known.set(k, { name: n, words, count: 1 });
  }
  const names = [...known.values()].sort((a, b) => b.words.length - a.words.length);

  const updates: any[] = [];
  for (const d of all) {
    let next: any = null;
    if (doTags) {
      const after = cleanTags(d.tags, linkOf(d));
      if (!sameList(after, d.tags || [])) {
        report.tags.videos++;
        report.tags.removed += Math.max(0, (d.tags || []).length - after.length);
        if (report.tags.examples.length < 8) report.tags.examples.push({ id: d.id, title: d.title, before: d.tags || [], after });
        next = { ...d, tags: after };
      }
    }
    if (doActors && names.length) {
      const title = ` ${foldText(d.title)} `;
      const have = new Set((d.actors || []).map(actorSlug));
      const found: string[] = [];
      for (const n of names) {
        if (found.length >= 5) break;
        if (have.has(actorSlug(n.name)) || !title.includes(` ${n.words} `)) continue;
        // A shorter name inside a longer one already found ("Anna Lee" in "Anna Lee Rose") doesn't count twice.
        if (found.some((f) => foldText(f).includes(n.words))) continue;
        found.push(n.name);
      }
      if (found.length) {
        report.actors.videos++;
        report.actors.added += found.length;
        if (report.actors.examples.length < 8) report.actors.examples.push({ id: d.id, title: d.title, names: found });
        next = { ...(next || d), actors: [...(d.actors || []), ...found] };
      }
    }
    if (next) updates.push(prepareVideo({ ...next, updatedAt: new Date().toISOString() }));
  }
  if (opts.apply && updates.length) await db.putMany('media', updates);

  // Duplicates: the same link (after cleaning it), or the very same title (long enough to mean something).
  const groups = new Map<string, any[]>();
  for (const d of all) {
    if (d.linkKey) (groups.get(`l:${d.linkKey}`) || groups.set(`l:${d.linkKey}`, []).get(`l:${d.linkKey}`)!).push(d);
    const t = titleKeyOf(d.title || '');
    if (t.length >= 14) (groups.get(`t:${t}`) || groups.set(`t:${t}`, []).get(`t:${t}`)!).push(d);
  }
  const listed = new Set<string>();
  for (const [key, items] of groups) {
    if (items.length < 2) continue;
    const id = items.map((d) => d.id).sort().join(',');
    if (listed.has(id)) continue; // same videos, same link and same title: list once
    listed.add(id);
    report.duplicates.push({
      reason: key.startsWith('l:') ? 'same link' : 'same title',
      items: items
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
        .map((d) => ({ id: d.id, title: d.title, thumbnailUrl: d.thumbnailUrl || '', createdAt: d.createdAt || '', views: d.views || 0, published: d.published !== false, link: linkOf(d) })),
    });
    if (report.duplicates.length >= 100) break;
  }
  return report;
}

// ---------- Names and tags in use ----------

let namesCache: { at: number; value: { actors: Array<{ name: string; count: number }>; tags: Array<{ name: string; count: number }>; studios: Array<{ name: string; count: number }> } } | null = null;
export const clearNamesCache = () => { namesCache = null; };

/** The performers, tags and studios in use, most used first (for autocomplete). Cached for a minute. */
export async function namesInUse() {
  if (namesCache && Date.now() - namesCache.at < 60_000) return namesCache.value;
  const count = (m: Map<string, { name: string; count: number }>, name: string, key: string) => {
    if (!key) return;
    const e = m.get(key);
    if (e) e.count++; else m.set(key, { name, count: 1 });
  };
  const actors = new Map(), tags = new Map(), studios = new Map();
  for (let skip = 0; ; skip += 5000) {
    const batch: any[] = await db.find('media', { sort: { createdAt: -1 }, skip, limit: 5000 });
    for (const d of batch) {
      for (const a of d.actors || []) count(actors, a, actorSlug(a));
      for (const t of d.tags || []) count(tags, t, foldText(t));
      if (d.studio) count(studios, d.studio, foldText(d.studio));
    }
    if (batch.length < 5000) break;
  }
  const top = (m: Map<string, { name: string; count: number }>, n: number) => [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, n);
  const value = { actors: top(actors, 3000), tags: top(tags, 3000), studios: top(studios, 500) };
  namesCache = { at: Date.now(), value };
  return value;
}

/** Adds and removes tags or names on many videos. Returns how many changed. */
export async function editLists(filter: any, field: 'tags' | 'actors', add: string[], remove: string[]): Promise<number> {
  const key = field === 'actors' ? actorSlug : foldText;
  const drop = new Set(remove.map(key).filter(Boolean));
  const addClean = add.map((x) => String(x).replace(/\s+/g, ' ').trim()).filter((x) => x && key(x));
  let changed = 0;
  const docs: any[] = await db.find('media', { filter, limit: 100_000 });
  const updates: any[] = [];
  for (const d of docs) {
    const before: string[] = d[field] || [];
    const kept = before.filter((x) => !drop.has(key(x)));
    const have = new Set(kept.map(key));
    const after = [...kept, ...addClean.filter((x) => !have.has(key(x)) && have.add(key(x)))];
    if (sameList(after, before)) continue;
    changed++;
    updates.push(prepareVideo({ ...d, [field]: after, updatedAt: new Date().toISOString() }));
  }
  for (let i = 0; i < updates.length; i += 1000) await db.putMany('media', updates.slice(i, i + 1000));
  clearNamesCache();
  return changed;
}
