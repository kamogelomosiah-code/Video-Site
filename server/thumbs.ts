/**
 * HD thumbnails.
 *  - measure(url): the real width × height of an image, read from the first bytes only (JPEG, PNG, GIF, WebP).
 *  - makeHd(video): tries bigger versions of the thumbnail (known hosts, resize patterns, the video page's own
 *    picture) and keeps the largest one that really loads. Records thumbW / thumbH / thumbHd on the video.
 *  - upgradeAll(): runs makeHd over every video in the background, with progress.
 *  - searchPornpics(q): pictures from pornpics.com for a video, biggest size, to pick a replacement.
 *  - With the `ai` option, an AI looks at the best few HD matches and picks the one that fits the video
 *    (see aiThumbs.ts); it falls back to the word-matching pick when the AI isn't set up or fails.
 */
import { db } from './db';
import { assertPublic, BROWSER_UA, upgradeThumb, fetchPageAny } from './scrape';
import { peopleOf } from './autocat';
import { foldText } from '../shared/video';
import { aiPickPicture } from './aiThumbs';

export const HD_WIDTH = 1200; // at least this wide (or 700 tall) counts as HD
const isHd = (w: number, h: number) => w >= HD_WIDTH || h >= 700;

/** Reads the size of an image from its header bytes. */
export function sizeOf(b: Buffer): { w: number; h: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; // PNG
  if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 }; }
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  }
  if (b[0] === 0xff && b[1] === 0xd8) { // JPEG: walk the markers to the frame header
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** The real size of an image on the web, or null if it doesn't load. Downloads at most ~256 KB. */
export async function measure(url: string): Promise<{ w: number; h: number } | null> {
  try {
    const u = new URL(url.replace(/^\/\//, 'https://'));
    await assertPublic(u);
    const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-262143', Referer: `${u.origin}/` } });
    if (!r.ok || !r.body || !/image|octet/i.test(r.headers.get('content-type') || 'image')) return null;
    const chunks: Buffer[] = [];
    let got = 0;
    const reader = r.body.getReader();
    while (got < 262144) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value)); got += value.length;
      const s = sizeOf(Buffer.concat(chunks));
      if (s) { reader.cancel().catch(() => {}); return s.w > 0 && s.h > 0 ? s : null; }
    }
    reader.cancel().catch(() => {});
    return sizeOf(Buffer.concat(chunks));
  } catch { return null; }
}

/** Bigger versions of a thumbnail address worth trying, best first. */
export function candidates(url: string): string[] {
  const u = url.replace(/^\/\//, 'https://');
  const out: string[] = [];
  const add = (x?: string) => { if (x && x !== u && !out.includes(x)) out.push(x); };
  if (/ytimg\.com\/vi(?:_webp)?\/[\w-]{11}\//.test(u)) { add(u.replace(/\/[a-z]*default(\.\w+)/, '/maxresdefault$1')); add(u.replace(/\/[a-z]*default(\.\w+)/, '/sddefault$1')); }
  add(upgradeThumb(u));
  // pornpics and similar CDNs: /460/ or /300/ size folders → /1280/
  add(u.replace(/(cdni\.pornpics\.\w+\/)\d{3,4}\//, '$11280/'));
  // "320x180" style sizes in the path or name → 1280x720 / 1920x1080
  if (/\b\d{2,3}x\d{2,3}\b/.test(u)) { add(u.replace(/\b\d{2,3}x\d{2,3}\b/, '1280x720')); add(u.replace(/\b\d{2,3}x\d{2,3}\b/, '1920x1080')); }
  // common small-image folder and file names
  add(u.replace(/\/(thumbs?|small|thumbnails?|preview|med(ium)?|t)\//i, '/big/'));
  add(u.replace(/\/(thumbs?|small|thumbnails?|preview|med(ium)?|t)\//i, '/large/'));
  add(u.replace(/[_-](thumb|small|sm|s|preview|med)(\.\w+)(\?|$)/i, '$2$3'));
  add(u.replace(/[_-](thumb|small|sm|s|preview|med)(\.\w+)(\?|$)/i, '_large$2$3'));
  return out.slice(0, 8);
}

/** The video page's own share picture (often bigger than the listing thumbnail). */
async function pagePicture(link: string): Promise<string | undefined> {
  try {
    const { html, finalUrl } = await fetchPageAny(link);
    const m = /<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*content=["']([^"']+)/i.exec(html)
      || /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html);
    return m ? new URL(m[1].replace(/&amp;/g, '&'), finalUrl).toString() : undefined;
  } catch { return undefined; }
}

export interface ThumbResult {
  thumbnailUrl: string; w: number; h: number; hd: boolean; changed: boolean; source?: 'pornpics' | ''; noMatch?: boolean; kept?: boolean;
  /** When the AI was asked: it picked a picture, said none fit, or failed (the word-matching pick was used). */
  ai?: 'picked' | 'none' | 'failed';
  /** The AI's one-line reason, or what went wrong. */
  aiReason?: string;
}

/** Finds the largest working version of a video's thumbnail. Doesn't save. */
export async function bestVersion(thumb: string, link?: string, opts: { page?: boolean } = {}): Promise<ThumbResult | null> {
  let best: { url: string; w: number; h: number } | null = null;
  const now = thumb ? await measure(thumb) : null;
  if (now) best = { url: thumb, ...now };
  const consider = async (url?: string) => {
    if (!url || best && url === best.url) return;
    const s = await measure(url);
    if (s && (!best || s.w * s.h > best.w * best.h * 1.1)) best = { url, ...s };
  };
  if (!best || !isHd(best.w, best.h)) for (const c of thumb ? candidates(thumb) : []) { await consider(c); if (best && isHd(best.w, best.h)) break; }
  if ((!best || !isHd(best.w, best.h)) && link && opts.page !== false) {
    const pic = await pagePicture(link);
    await consider(pic);
    if (pic && (!best || !isHd(best.w, best.h))) for (const c of candidates(pic)) { await consider(c); if (best && isHd(best.w, best.h)) break; }
  }
  if (!best) return null;
  const b = best as { url: string; w: number; h: number };
  return { thumbnailUrl: b.url, w: b.w, h: b.h, hd: isHd(b.w, b.h), changed: b.url !== thumb };
}

export interface HdOptions {
  /** Look on pornpics.com at all. */
  pornpics?: boolean;
  /** Replace every picture with a pornpics match, even HD ones (otherwise only pictures that can't be made HD). */
  replaceAll?: boolean;
  /** Also redo videos whose picture already came from pornpics.com. */
  redo?: boolean;
  /** Pictures and galleries already given to other videos. */
  used?: Set<string>;
  /** Let the AI choose between the best few matches (and turn them all down when none fits). */
  ai?: boolean;
}

/**
 * Gives one stored video the best picture and saves it.
 *  - replaceAll: the best-matching HD picture from pornpics.com replaces whatever is there; with no good match
 *    the current picture is kept (enlarged when possible).
 *  - otherwise: the picture is enlarged, and only replaced from pornpics.com when it can't be made HD.
 */
export async function makeHd(doc: any, opts: HdOptions = {}): Promise<ThumbResult | null> {
  const fromPp = doc.thumbSource === 'pornpics' && doc.thumbHd !== false;
  const want = !!opts.pornpics && (!fromPp || !!opts.redo);
  if (opts.pornpics && fromPp && !opts.redo) return { thumbnailUrl: doc.thumbnailUrl, w: doc.thumbW || 0, h: doc.thumbH || 0, hd: true, changed: false, source: 'pornpics', kept: true };
  const used = opts.used || new Set<string>();
  // Redoing: this video's own current picture and gallery don't count as "used by another video".
  if (fromPp) { used.delete(doc.thumbnailUrl); used.delete(`g:${doc.thumbFrom}`); }
  let found: Match | null = null;
  let ai: { ai: AiOutcome; reason: string } | null = null;
  // With the AI on, it chooses between the best few matches; otherwise the best word match is used.
  const find = async (loose: boolean) => {
    if (!opts.ai) return findOnPornpics(doc, used, { loose }).catch(() => null);
    const a = await findWithAi(doc, used, { loose }).catch((e) => ({ match: null, ai: 'failed' as const, reason: String(e?.message || 'AI failed') }));
    ai = { ai: a.ai, reason: a.reason };
    return a.match;
  };
  if (want && opts.replaceAll) found = await find(true);
  let r: ThumbResult | null = found ? null : await bestVersion(doc.thumbnailUrl || '', doc.externalUrl || doc.videoUrl);
  if (!found && want && !opts.replaceAll && !r?.hd) found = await find(false);
  if (found) r = { thumbnailUrl: found.url, w: found.w, h: found.h, hd: true, changed: found.url !== doc.thumbnailUrl, source: 'pornpics' };
  else if (r) r.noMatch = want;
  const aiInfo = ai as { ai: AiOutcome; reason: string } | null;
  if (r && aiInfo) Object.assign(r, { ai: aiInfo.ai, aiReason: aiInfo.reason });
  // Re-read before saving so edits made meanwhile are kept; skip if the picture was changed meanwhile.
  const latest: any = await db.get('media', doc.id);
  if (!latest || (latest.thumbnailUrl || '') !== (doc.thumbnailUrl || '')) return r;
  const next = { ...latest, thumbChecked: new Date().toISOString() };
  if (r) Object.assign(next, { thumbnailUrl: r.thumbnailUrl, thumbW: r.w, thumbH: r.h, thumbHd: r.hd, ...(r.changed ? { thumbFocus: null } : {}) });
  else next.thumbHd = false;
  if (found) {
    // Keep the very first picture so it can be put back, and remember where the new one came from.
    Object.assign(next, { thumbOriginal: latest.thumbOriginal || latest.thumbnailUrl || '', thumbSource: 'pornpics', thumbFrom: found.page, thumbMatch: found.title, thumbScore: Math.round(found.score * 10) / 10, thumbAi: aiInfo?.ai === 'picked' ? aiInfo.reason || 'Picked by AI' : '' });
    // Tall pictures in a wide card: show the upper part (faces), not the middle. Wide ones fill the card as they are.
    next.thumbFocus = found.h > found.w * 1.05 ? { x: 50, y: 22, zoom: 1 } : null;
    used.add(found.url);
    if (found.page) used.add(`g:${found.page}`);
  } else if (r?.changed) { next.thumbSource = ''; next.thumbAi = ''; }
  await db.put('media', next);
  return r;
}

// --- Upgrading every video, in the background ---
export const job = { running: false, pornpics: false, replaceAll: false, ai: false, total: 0, done: 0, upgraded: 0, replaced: 0, kept: 0, noMatch: 0, hd: 0, notHd: 0, aiPicked: 0, aiNone: 0, aiFailed: 0, aiError: '', startedAt: '', finishedAt: '', queued: false };
type RunOpts = { onlyUnchecked?: boolean; pornpics?: boolean; replaceAll?: boolean; redo?: boolean; ai?: boolean };
let pendingRun: RunOpts | null = null;

/** Pictures and galleries already in use, so no two videos get the same one. */
export async function usedPictures(exceptId?: string): Promise<Set<string>> {
  const docs = await db.find<any>('media', { filter: { thumbSource: 'pornpics' }, limit: 500_000 });
  const used = new Set<string>();
  for (const d of docs) if (d.id !== exceptId) { used.add(d.thumbnailUrl); if (d.thumbFrom) used.add(`g:${d.thumbFrom}`); }
  return used;
}

/**
 * Runs over every video in the background (or only ones never checked). The "Make all HD" button enlarges pictures
 * and replaces only those that can't be made HD; with replaceAll (ticked by hand) every picture is replaced with its
 * best pornpics.com match. A request made while a run is going is queued.
 */
export async function upgradeAll(opts: RunOpts = {}) {
  if (job.running) {
    const p = pendingRun;
    pendingRun = { onlyUnchecked: !!(p?.onlyUnchecked ?? true) && !!opts.onlyUnchecked, pornpics: !!(p?.pornpics || opts.pornpics), replaceAll: !!(p?.replaceAll || opts.replaceAll), redo: !!(p?.redo || opts.redo), ai: !!(p?.ai || opts.ai) };
    job.queued = true;
    return job;
  }
  const docs: any[] = await db.find('media', { filter: opts.onlyUnchecked ? { thumbChecked: { $exists: false } } : {}, sort: { createdAt: -1 }, limit: 500_000 });
  const used = await usedPictures();
  Object.assign(job, { running: true, pornpics: !!opts.pornpics, replaceAll: !!opts.replaceAll, ai: !!opts.ai, total: docs.length, done: 0, upgraded: 0, replaced: 0, kept: 0, noMatch: 0, hd: 0, notHd: 0, aiPicked: 0, aiNone: 0, aiFailed: 0, aiError: '', startedAt: new Date().toISOString(), finishedAt: '', queued: false });
  (async () => {
    let i = 0;
    const worker = async () => {
      while (i < docs.length) {
        const d = docs[i++];
        try {
          const r = await makeHd(d, { pornpics: opts.pornpics, replaceAll: opts.replaceAll, redo: opts.redo, ai: opts.ai, used });
          if (r?.ai === 'picked') job.aiPicked++;
          else if (r?.ai === 'none') job.aiNone++;
          else if (r?.ai === 'failed') { job.aiFailed++; job.aiError ||= r.aiReason || ''; }
          if (r?.kept) job.kept++;
          else if (r?.source === 'pornpics') job.replaced++;
          else if (r?.changed) job.upgraded++;
          if (r?.noMatch) job.noMatch++;
          if (r?.hd) job.hd++; else job.notHd++;
        } catch { job.notHd++; }
        job.done++;
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    job.running = false; job.finishedAt = new Date().toISOString();
    // New pictures: rebuild the pages and the sitemap (its image entries) with them.
    if (job.upgraded || job.replaced) import('./seo').then((m) => m.notifySearchEngines([])).catch(() => {});
    if (pendingRun) { const n = pendingRun; pendingRun = null; upgradeAll(n).catch(() => {}); }
  })();
  return job;
}

// --- Finding a matching picture on pornpics.com ---
/** Words that say little about which video it is (they match almost anything on pornpics). */
const WEAK = new Set('the a an and or with in on of to for is at by from her his she he it its this that my your their our gets get got getting has have having be being into out up off over under after before while hot sexy sex porn porno xxx hd video videos full free new best amateur girl girls woman women guy man babe babes chick fuck fucks fucked fucking hard big small little young old teen teens pussy cock dick ass tits boobs naked nude solo pics pic picture pictures gallery photos photo scene part vol clip clips movie 1080p 720p 4k'.split(' '));
const tokens = (s: string) => foldText(String(s || '')).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !/^\d+$/.test(w));

interface Match { url: string; w: number; h: number; title: string; page: string; score: number }

/** What we know about a video, as weighted words: names count most, then title and tags, then the rest. */
function profileOf(v: any) {
  const host = foldText(String(v.creatorName || ''));
  const names = new Set<string>();
  for (const n of peopleOf({ title: v.title })) if (n !== host) names.add(n);
  // Tags of two or three words that look like a person's name ("Jane Doe")
  for (const t of v.tags || []) if (/^[A-Z][a-z'.]+(?:\s+[A-Z][a-z'.]+){1,2}$/.test(String(t).trim())) names.add(foldText(t));
  const weight = new Map<string, number>();
  const add = (w: string, n: number) => { if (!WEAK.has(w)) weight.set(w, Math.max(weight.get(w) || 0, n)); };
  for (const n of names) for (const w of tokens(n)) add(w, 3);
  for (const w of tokens(v.title)) add(w, 1.5);
  for (const t of v.tags || []) for (const w of tokens(t)) add(w, 1);
  for (const w of tokens(String(v.category || '').replace(/[-_]/g, ' '))) add(w, 0.8);
  for (const w of tokens(String(v.description || '').slice(0, 300))) add(w, 0.4);
  return { names: [...names], weight };
}

/** The searches to try for a video, most specific first. */
export function queriesFor(v: any): string[] {
  const { names, weight } = profileOf(v);
  const title = searchWordsFor(v);
  const strong = tokens(title).filter((w) => !WEAK.has(w));
  const tags = (v.tags || []).map((t: string) => String(t).trim()).filter((t: string) => t && !WEAK.has(foldText(t)));
  const q = new Set<string>();
  if (names.length) q.add(names.slice(0, 2).join(' '));
  if (names.length && strong.length) q.add(`${names[0]} ${strong.filter((w) => !tokens(names[0]).includes(w)).slice(0, 3).join(' ')}`.trim());
  if (strong.length) q.add(strong.slice(0, 6).join(' '));
  if (tags.length) q.add(tags.slice(0, 3).join(' '));
  const cat = String(v.category || '').replace(/[-_]+/g, ' ').trim();
  if (cat && tags.length) q.add(`${cat} ${tags[0]}`);
  if (!q.size) { const top = [...weight].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w); if (top.length) q.add(top.join(' ')); }
  return [...q].filter((x) => x.length >= 2).slice(0, 4);
}

/** How well a pornpics gallery matches the video: the weights of the video's words found in its description. */
function scoreFor(desc: string, weight: Map<string, number>, names: string[]): number {
  const have = new Set(tokens(desc));
  let s = 0;
  for (const [w, n] of weight) if (have.has(w)) s += n;
  const d = ` ${foldText(desc)} `;
  for (const n of names) if (d.includes(` ${n} `)) s += 4; // the whole name, not just one part of it
  return s;
}

// Be polite to pornpics.com: at most ~2 searches a second, and the same search is only made once per run.
let lastCall = 0;
const searchCache = new Map<string, Promise<FoundImage[]>>();
async function politeSearch(q: string) {
  const key = q.toLowerCase();
  if (!searchCache.has(key)) {
    const wait = Math.max(0, lastCall + 500 - Date.now());
    lastCall = Date.now() + wait;
    searchCache.set(key, new Promise((r) => setTimeout(r, wait)).then(() => searchPornpics(q, 30)).catch(() => []));
    if (searchCache.size > 500) searchCache.delete(searchCache.keys().next().value as string);
  }
  return searchCache.get(key)!;
}

/** Every photo in a pornpics gallery, at full size (the cover first). */
export async function galleryImages(page: string, cover?: string): Promise<string[]> {
  if (!page) return cover ? [cover] : [];
  const html = await politeFetch(page);
  const out: string[] = [];
  const add = (u: string) => {
    const full = big(u.startsWith('//') ? `https:${u}` : u);
    if (!out.includes(full)) out.push(full);
  };
  if (cover) add(cover);
  // Links to the full-size photos, then any photo address on the page (smaller copies are turned into full size).
  for (const m of html.matchAll(/href=["']((?:https?:)?\/\/[^"'\s]*pornpics[^"'\s/]*\/1280\/[^"'\s]+\.(?:jpe?g|png|webp))["']/gi)) add(m[1]);
  for (const m of html.matchAll(/((?:https?:)?\/\/[^"'\s]*pornpics[^"'\s/]*\/\d{3,4}\/[^"'\s]+\.(?:jpe?g|png|webp))/gi)) add(m[1]);
  return out.slice(0, 60);
}

async function politeFetch(url: string): Promise<string> {
  const wait = Math.max(0, lastCall + 500 - Date.now());
  lastCall = Date.now() + wait;
  await new Promise((r) => setTimeout(r, wait));
  try {
    const r = await fetch(url, { headers: { 'User-Agent': BROWSER_UA, Accept: 'text/html', Referer: `${PP}/` }, signal: AbortSignal.timeout(12000) });
    return r.ok ? await r.text() : '';
  } catch { return ''; }
}

/**
 * The best photo for a video card from a gallery: a wide HD photo if the gallery has one (it fills the card
 * without cropping), else the HD cover. Checks a few photos' real sizes, a few at a time.
 */
async function bestFromGallery(m: { url: string; preview: string; page: string }, used: Set<string>): Promise<{ url: string; w: number; h: number } | null> {
  const photos = (await galleryImages(m.page, m.url)).filter((u) => !used.has(u));
  let tall: { url: string; w: number; h: number } | null = null;
  for (let i = 0; i < Math.min(photos.length, 12); i += 4) {
    const sizes = await Promise.all(photos.slice(i, i + 4).map(async (url) => ({ url, size: await measure(url) })));
    for (const { url, size } of sizes) {
      if (!size || !isHd(size.w, size.h)) continue;
      if (size.w > size.h * 1.15) return { url, ...size };
      tall ||= { url, ...size };
    }
    if (tall && i >= 4) break; // a good tall photo and no wide one in the first few: good enough
  }
  if (tall) return tall;
  // No gallery page: the result's own picture (full size, then the smaller copy)
  for (const url of [m.url, m.preview]) { if (used.has(url)) continue; const size = await measure(url); if (size && isHd(size.w, size.h)) return { url, ...size }; }
  return null;
}

/**
 * Searches pornpics.com with the video's names, title, tags and category, scores every result against the video,
 * and returns the best photo from the best-matching gallery (HD, checked by loading it). Null when nothing
 * matches well enough. `loose` also accepts galleries that only share the category or a tag.
 */
export async function findOnPornpics(v: any, used = new Set<string>(), opts: { loose?: boolean } = {}): Promise<Match | null> {
  for (const m of (await rankMatches(v, used, opts)).slice(0, 4)) {
    const pick = await bestFromGallery(m, used);
    if (pick && claim(m, pick, used)) return { ...m, ...pick };
  }
  return null;
}

/** Search results for a video, scored and best first (pictures and galleries already used are left out). */
async function rankMatches(v: any, used: Set<string>, opts: { loose?: boolean }) {
  const { names, weight } = profileOf(v);
  if (!weight.size) return [];
  const seen = new Map<string, Match & { preview: string; landscape?: boolean }>();
  for (const q of queriesFor(v)) {
    for (const img of await politeSearch(q)) {
      if (seen.has(img.url) || used.has(img.url) || (img.source && used.has(`g:${img.source}`))) continue;
      const score = scoreFor(img.title, weight, names);
      seen.set(img.url, { url: img.url, preview: img.preview, w: img.w || 0, h: img.h || 0, title: img.title, page: img.source, score, landscape: img.w && img.h ? img.w > img.h : undefined });
    }
    // A strong match (a name, or several words) is good enough: stop searching.
    if ([...seen.values()].some((m) => m.score >= 4)) break;
  }
  // Needs at least one meaningful word in common (or, loosely, the category or a tag); ties go to wide pictures.
  const min = opts.loose ? 0.8 : 1;
  return [...seen.values()].filter((m) => m.score >= min).sort((a, b) => b.score - a.score || Number(!!b.landscape) - Number(!!a.landscape));
}

/** Takes a photo and its gallery for this video. Checked again after the wait: another video may have taken them meanwhile. */
function claim(m: { page: string }, pick: { url: string }, used: Set<string>) {
  if (used.has(pick.url) || (m.page && used.has(`g:${m.page}`))) return false;
  used.add(pick.url);
  if (m.page) used.add(`g:${m.page}`);
  return true;
}

type AiOutcome = 'picked' | 'none' | 'failed';

/**
 * Like findOnPornpics, but the AI chooses: the best HD photo from each of the top few matching galleries is
 * shown to it with the video's details and current picture, and it picks one or turns them all down. If the
 * AI isn't set up or fails, the best word match is used, as without it.
 */
export async function findWithAi(v: any, used = new Set<string>(), opts: { loose?: boolean } = {}): Promise<{ match: Match | null; ai: AiOutcome; reason: string }> {
  const options: (Match & { preview: string })[] = [];
  for (const m of (await rankMatches(v, used, opts)).slice(0, 6)) {
    const pick = await bestFromGallery(m, used);
    // The AI looks at the smaller copy (enough to judge, cheaper); it falls back to the full size.
    if (pick && !options.some((o) => o.url === pick.url)) options.push({ ...m, ...pick, preview: pick.url.replace(/(\/\/[^/]*pornpics[^/]*\/)1280\//, '$1460/') });
    if (options.length >= 4) break;
  }
  if (!options.length) return { match: null, ai: 'none', reason: 'No matching HD pictures were found on pornpics.com.' };
  const take = (i: number) => (claim(options[i], options[i], used) ? options[i] : null);
  try {
    const choice = await aiPickPicture(v, options, v.thumbnailUrl);
    if (choice.pick == null) return { match: null, ai: 'none', reason: choice.reason };
    const match = take(choice.pick);
    // Taken by another video while the AI was thinking: fall back to the next best one still free.
    if (match) return { match, ai: 'picked', reason: choice.reason };
  } catch (e: any) {
    const reason = String(e?.message || 'The AI failed');
    for (let i = 0; i < options.length; i++) { const match = take(i); if (match) return { match, ai: 'failed', reason }; }
    return { match: null, ai: 'failed', reason };
  }
  for (let i = 0; i < options.length; i++) { const match = take(i); if (match) return { match, ai: 'picked', reason: 'The AI\'s first choice was just taken by another video; used the next best match.' }; }
  return { match: null, ai: 'none', reason: 'The matching pictures were taken by other videos.' };
}

// --- pornpics.com search ---
export interface FoundImage { url: string; preview: string; title: string; source: string; w?: number; h?: number }
const PP = process.env.PORNPICS_BASE || 'https://www.pornpics.com';
const big = (u: string) => u.replace(/(\/\/[^/]*pornpics[^/]*\/)\d{3,4}\//, '$11280/');

/** Searches pornpics.com for pictures matching the words, returned at their largest size. */
export async function searchPornpics(q: string, limit = 24): Promise<FoundImage[]> {
  const words = q.replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!words) return [];
  const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json,text/html;q=0.9,*/*;q=0.8', Referer: `${PP}/`, 'X-Requested-With': 'XMLHttpRequest' };
  const out: FoundImage[] = [];
  const push = (preview: string, title: string, page: string, w?: number, h?: number) => {
    if (!preview || out.some((x) => x.preview === preview)) return;
    const p = preview.startsWith('//') ? 'https:' + preview : preview;
    out.push({ url: big(p), preview: p, title: title || words, source: page || PP, ...(w && h ? { w: Number(w), h: Number(h) } : {}) });
  };
  // 1. Their search API (JSON list of galleries)
  try {
    const r = await fetch(`${PP}/search/srch.php?q=${encodeURIComponent(words)}&lang=en&limit=${limit}&offset=0`, { headers, signal: AbortSignal.timeout(10000) });
    if (r.ok) {
      const data: any = await r.json().catch(() => null);
      for (const g of Array.isArray(data) ? data : data?.items || []) push(g.t_url_460 || g.t_url || g.thumb || '', g.desc || g.title || '', g.g_url ? new URL(g.g_url, PP).toString() : '', g.w, g.h);
    }
  } catch { /* fall back to the page */ }
  // 2. The search page itself
  if (!out.length) {
    try {
      const r = await fetch(`${PP}/?q=${encodeURIComponent(words)}`, { headers: { ...headers, Accept: 'text/html' }, signal: AbortSignal.timeout(12000) });
      const html = r.ok ? await r.text() : '';
      for (const m of html.matchAll(/<a[^>]+href=["']([^"']*\/galleries\/[^"']+)["'][^>]*>[\s\S]{0,600}?<img[^>]+(?:data-src|src)=["']([^"']+pornpics[^"']+\.(?:jpe?g|png|webp))["'][^>]*?(?:alt=["']([^"']*)["'])?/gi)) {
        push(m[2], (m[3] || '').trim(), new URL(m[1], PP).toString());
      }
      if (!out.length) for (const m of html.matchAll(/(?:https?:)?\/\/cdni\.pornpics\.\w+\/\d{3,4}\/[^"'\s)]+\.(?:jpe?g|png|webp)/gi)) push(m[0], '', '');
    } catch { /* nothing */ }
  }
  return out.slice(0, limit);
}

/** Words to search for a video: its title without site names and filler. */
export const searchWordsFor = (v: { title?: string; tags?: string[] }) =>
  String(v.title || '').replace(/\s*[-|–—]\s*[^-|–—]{2,30}$/, '').replace(/\b(hd|full|video|free|new|xxx|porn|\d{3,4}p)\b/gi, ' ').replace(/\s+/g, ' ').trim() || (v.tags || []).slice(0, 3).join(' ');
