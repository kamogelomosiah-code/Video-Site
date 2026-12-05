/**
 * HD thumbnails.
 *  - measure(url): the real width × height of an image, read from the first bytes only (JPEG, PNG, GIF, WebP).
 *  - makeHd(video): tries bigger versions of the thumbnail (known hosts, resize patterns, the video page's own
 *    picture) and keeps the largest one that really loads. Records thumbW / thumbH / thumbHd on the video.
 *  - upgradeAll(): runs makeHd over every video in the background, with progress.
 *  - searchPornpics(q): pictures from pornpics.com for a video, biggest size, to pick a replacement.
 */
import { db } from './db';
import { assertPublic, BROWSER_UA, upgradeThumb, fetchPageAny } from './scrape';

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

export interface ThumbResult { thumbnailUrl: string; w: number; h: number; hd: boolean; changed: boolean }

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

/** Upgrades one stored video and saves it. */
export async function makeHd(doc: any): Promise<ThumbResult | null> {
  const r = await bestVersion(doc.thumbnailUrl || '', doc.externalUrl || doc.videoUrl);
  // Re-read before saving so edits made meanwhile are kept; skip if the picture was changed meanwhile.
  const latest: any = await db.get('media', doc.id);
  if (!latest || (latest.thumbnailUrl || '') !== (doc.thumbnailUrl || '')) return r;
  const next = { ...latest, thumbChecked: new Date().toISOString() };
  if (r) Object.assign(next, { thumbnailUrl: r.thumbnailUrl, thumbW: r.w, thumbH: r.h, thumbHd: r.hd, ...(r.changed ? { thumbFocus: null } : {}) });
  else next.thumbHd = false;
  await db.put('media', next);
  return r;
}

// --- Upgrading every video, in the background ---
export const job = { running: false, total: 0, done: 0, upgraded: 0, hd: 0, notHd: 0, startedAt: '', finishedAt: '' };

export async function upgradeAll(opts: { onlyUnchecked?: boolean } = {}) {
  if (job.running) return job;
  const docs: any[] = await db.find('media', { filter: opts.onlyUnchecked ? { thumbChecked: { $exists: false } } : {}, limit: 500_000 });
  Object.assign(job, { running: true, total: docs.length, done: 0, upgraded: 0, hd: 0, notHd: 0, startedAt: new Date().toISOString(), finishedAt: '' });
  (async () => {
    let i = 0;
    const worker = async () => {
      while (i < docs.length) {
        const d = docs[i++];
        try { const r = await makeHd(d); if (r?.changed) job.upgraded++; if (r?.hd) job.hd++; else job.notHd++; } catch { job.notHd++; }
        job.done++;
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    job.running = false; job.finishedAt = new Date().toISOString();
  })();
  return job;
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
  const push = (preview: string, title: string, page: string) => {
    if (!preview || out.some((x) => x.preview === preview)) return;
    const p = preview.startsWith('//') ? 'https:' + preview : preview;
    out.push({ url: big(p), preview: p, title: title || words, source: page || PP });
  };
  // 1. Their search API (JSON list of galleries)
  try {
    const r = await fetch(`${PP}/search/srch.php?q=${encodeURIComponent(words)}&lang=en&limit=${limit}&offset=0`, { headers, signal: AbortSignal.timeout(10000) });
    if (r.ok) {
      const data: any = await r.json().catch(() => null);
      for (const g of Array.isArray(data) ? data : data?.items || []) push(g.t_url_460 || g.t_url || g.thumb || '', g.desc || g.title || '', g.g_url ? new URL(g.g_url, PP).toString() : '');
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
