/**
 * Performers: every name on a shown video, with how many videos they're in and a picture, for the
 * /actors list, each performer's page (/actor/jane-doe), search suggestions and the sitemap.
 * Built from the videos at most every 5 minutes (names live on the videos themselves).
 */
import { db } from './db';
import { actorSlug, foldText } from '../shared/video';
import type { Focus } from '../shared/image';

export interface ActorInfo { slug: string; name: string; count: number; views: number; cover?: string; coverFocus?: Focus | null }

let index: { at: number; list: ActorInfo[]; bySlug: Map<string, ActorInfo> } | null = null;
export const clearActorIndex = () => { index = null; };

/** All performers on shown videos, most videos first. */
export async function actorIndex(): Promise<ActorInfo[]> {
  if (index && Date.now() - index.at < 5 * 60_000) return index.list;
  const bySlug = new Map<string, ActorInfo & { coverViews: number }>();
  for (let skip = 0; ; skip += 5000) {
    const batch: any[] = await db.find('media', { filter: { published: { $ne: false }, blocked: { $ne: true }, actorCount: { $gt: 0 } }, sort: { createdAt: -1 }, skip, limit: 5000 });
    for (const d of batch) {
      for (const name of d.actors || []) {
        const slug = actorSlug(name);
        if (!slug) continue;
        let a = bySlug.get(slug);
        if (!a) bySlug.set(slug, (a = { slug, name, count: 0, views: 0, coverViews: -1 }));
        a.count++;
        a.views += d.views || 0;
        // Their picture: the most watched video that has one (newest first when tied).
        if (d.thumbnailUrl && (d.views || 0) > a.coverViews) { a.cover = d.thumbnailUrl; a.coverFocus = d.thumbFocus || null; a.coverViews = d.views || 0; }
      }
    }
    if (batch.length < 5000) break;
  }
  const profiles: any[] = await db.list('actor_profiles');
  const byProfile = new Map(profiles.map((profile) => [profile.id, profile]));
  const list = [...bySlug.values()]
    .map(({ coverViews, ...a }) => a)
    .map((a) => {
      const profile = byProfile.get(a.slug);
      return profile ? { ...a, cover: profile.coverUrl || a.cover, coverFocus: profile.coverFocus || a.coverFocus || null } : a;
    })
    .sort((a, b) => b.count - a.count || b.views - a.views || a.name.localeCompare(b.name));
  index = { at: Date.now(), list, bySlug: new Map(list.map((a) => [a.slug, a])) };
  return list;
}

export async function actorBySlug(slug: string): Promise<ActorInfo | null> {
  await actorIndex();
  return index?.bySlug.get(slug) || null;
}

/** A page of performers, optionally only names matching `q` (accents and case ignored). */
export async function listActors(o: { q?: string; page?: number; limit?: number; sort?: 'videos' | 'name' | 'views' } = {}) {
  const page = Math.max(1, o.page || 1);
  const limit = Math.min(120, Math.max(1, o.limit || 60));
  let list = await actorIndex();
  const words = foldText(o.q || '').split(' ').filter(Boolean);
  if (words.length) list = list.filter((a) => { const f = ` ${foldText(a.name)}`; return words.every((w) => f.includes(` ${w}`)); });
  if (o.sort === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
  else if (o.sort === 'views') list = [...list].sort((a, b) => b.views - a.views);
  return { items: list.slice((page - 1) * limit, page * limit), total: list.length, page, pages: Math.max(1, Math.ceil(list.length / limit)) };
}

/** One performer: their name and count, who they appear with most, and their most used tags. */
export async function actorDetails(slug: string) {
  const a = await actorBySlug(slug);
  if (!a) return null;
  const docs: any[] = await db.find('media', { filter: { published: { $ne: false }, blocked: { $ne: true }, actorKeys: { $in: [slug] } }, sort: { views: -1 }, limit: 500 });
  const co = new Map<string, number>();
  const tags = new Map<string, number>();
  const cats = new Map<string, number>();
  for (const d of docs) {
    for (const n of d.actorKeys || []) if (n !== slug) co.set(n, (co.get(n) || 0) + 1);
    for (const t of d.tagKeys || []) tags.set(t, (tags.get(t) || 0) + 1);
    if (d.category) cats.set(d.category, (cats.get(d.category) || 0) + 1);
  }
  const top = <T,>(m: Map<T, number>, n: number) => [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, n);
  const related = top(co, 12).map(([s]) => index?.bySlug.get(s)).filter((x): x is ActorInfo => !!x);
  return { ...a, related, tags: top(tags, 12).map(([t]) => t), categories: top(cats, 4).map(([c]) => c) };
}

/** Performers whose name matches what's being typed (for search suggestions). */
export async function suggestActors(q: string, n = 4): Promise<Array<{ slug: string; name: string; count: number }>> {
  const words = foldText(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const last = words[words.length - 1];
  const out: Array<{ slug: string; name: string; count: number }> = [];
  for (const a of await actorIndex()) {
    const f = ` ${foldText(a.name)}`;
    if (words.slice(0, -1).every((w) => f.includes(` ${w}`)) && f.includes(` ${last}`)) out.push({ slug: a.slug, name: a.name, count: a.count });
    if (out.length >= n) break;
  }
  return out;
}
