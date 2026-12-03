/**
 * "Add from URL": fetch a web page and read the video details it publishes for link
 * previews and search engines (OpenGraph / Twitter tags and JSON-LD VideoObject).
 *
 * Safety: admin-only, http/https only, never fetches private or internal network addresses
 * (checked again after every redirect), 10 s timeout, 3 MB page limit.
 */
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { config } from './config';

export interface ScrapedVideo {
  title: string;
  link: string;
  thumbnail?: string;
  description?: string;
  duration?: number | string;
  tags?: string[];
  creator?: string;
}

export type ScrapeResult =
  | { url: string; ok: true; source: 'json-ld' | 'opengraph' | 'html' | 'oembed'; videos: ScrapedVideo[] }
  | { url: string; ok: false; error: string };

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const UA = 'Mozilla/5.0 (compatible; ElysianLinkPreview/1.0)';

// --- Network safety ---

function isPrivateIp(ip: string): boolean {
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const v = ip.toLowerCase();
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

/** Local testing can allow private addresses; production never does. */
const allowPrivate = () => !config.isProd && process.env.SCRAPE_ALLOW_PRIVATE === '1';

async function assertPublic(url: URL) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https links can be fetched');
  if (url.username || url.password) throw new Error('Links with a username or password are not allowed');
  if (allowPrivate()) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error(`Couldn't find the website "${host}"`);
  if (addrs.some((a) => isPrivateIp(a.address))) throw new Error('That address points to a private network and was not fetched');
}

async function fetchPage(input: string): Promise<{ finalUrl: string; html: string }> {
  let url = new URL(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, url);
      continue;
    }
    if (!res.ok) throw new Error(`The website answered ${res.status}`);
    const type = res.headers.get('content-type') || '';
    if (!/html|xml/i.test(type)) throw new Error(`That link isn't a web page (${type.split(';')[0] || 'unknown type'})`);
    // Read at most MAX_BYTES.
    const reader = res.body!.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        break;
      }
      parts.push(value);
    }
    return { finalUrl: url.toString(), html: Buffer.concat(parts).toString('utf8') };
  }
  throw new Error('Too many redirects');
}

// --- Reading the page ---

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return out;
}

function readMeta(html: string) {
  const meta = new Map<string, string[]>();
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const key = (a.property || a.name || a.itemprop || '').toLowerCase();
    if (key && a.content) meta.set(key, [...(meta.get(key) || []), a.content]);
  }
  const first = (...keys: string[]) => {
    for (const k of keys) if (meta.get(k)?.[0]) return meta.get(k)![0];
    return '';
  };
  let canonical = '';
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a.rel || '').toLowerCase().split(/\s+/).includes('canonical') && a.href) canonical = a.href;
  }
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
  return { meta, first, canonical, title };
}

/** ISO 8601 durations like PT1H2M3S → seconds. */
function isoSeconds(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  const m = String(v || '').match(/^P(?:\d+D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!m) return undefined;
  const s = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
  return s > 0 ? Math.round(s) : undefined;
}

const asText = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return asText(v[0]);
  if (v && typeof v === 'object') return asText((v as any).url || (v as any).contentUrl || (v as any).name || '');
  return '';
};

function findVideoObjects(node: unknown, out: any[] = []): any[] {
  if (Array.isArray(node)) node.forEach((n) => findVideoObjects(n, out));
  else if (node && typeof node === 'object') {
    const types = ([] as unknown[]).concat((node as any)['@type'] || []).map(String);
    if (types.includes('VideoObject')) out.push(node);
    for (const [k, v] of Object.entries(node)) if (k !== '@context') findVideoObjects(v, out);
  }
  return out;
}

function readJsonLd(html: string): any[] {
  const found: any[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      findVideoObjects(JSON.parse(m[1].trim()), found);
    } catch {
      /* ignore broken JSON-LD */
    }
  }
  return found;
}

const abs = (u: string, base: string) => {
  if (!u) return '';
  try {
    return new URL(u, base).toString();
  } catch {
    return '';
  }
};

/** Turns a fetched page into one or more videos. */
export function extractVideos(html: string, pageUrl: string): { source: 'json-ld' | 'opengraph' | 'html'; videos: ScrapedVideo[] } {
  const { first, meta, canonical, title } = readMeta(html);
  const siteName = first('og:site_name');
  const pageLink = abs(first('og:url') || canonical, pageUrl) || pageUrl;
  const metaTags = [...(meta.get('video:tag') || []), ...(meta.get('og:video:tag') || []), ...(meta.get('article:tag') || [])];
  const keywords = first('keywords');

  const objects = readJsonLd(html);
  if (objects.length) {
    const videos = objects
      .map((o): ScrapedVideo => {
        const kw = Array.isArray(o.keywords) ? o.keywords.map(String) : typeof o.keywords === 'string' ? o.keywords.split(',') : [];
        return {
          title: decode(asText(o.name) || asText(o.headline)),
          // With one video on the page, the page itself is the link; with several, each video's own address.
          link: objects.length === 1 ? pageLink : abs(asText(o.url) || asText(o.mainEntityOfPage) || asText(o.embedUrl), pageUrl) || pageLink,
          thumbnail: abs(asText(o.thumbnailUrl) || asText(o.thumbnail) || asText(o.image), pageUrl),
          description: decode(asText(o.description)).slice(0, 5000),
          duration: isoSeconds(o.duration),
          tags: (kw.length ? kw : metaTags).map((t: string) => t.trim()).filter(Boolean).slice(0, 30),
          creator: decode(asText(o.author?.name ?? o.author) || asText(o.creator?.name ?? o.creator) || asText(o.publisher?.name) || siteName),
        };
      })
      .filter((v) => v.title && v.link);
    // Fill gaps in a single video from the page's preview tags.
    if (videos.length === 1) {
      const v = videos[0];
      v.thumbnail ||= abs(first('og:image:secure_url', 'og:image', 'twitter:image'), pageUrl);
      v.description ||= first('og:description', 'twitter:description', 'description');
    }
    if (videos.length) return { source: 'json-ld', videos: dedupe(videos) };
  }

  const ogTitle = first('og:title', 'twitter:title');
  const video: ScrapedVideo = {
    title: ogTitle || title,
    link: pageLink,
    thumbnail: abs(first('og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'), pageUrl),
    description: first('og:description', 'twitter:description', 'description').slice(0, 5000),
    duration: Number(first('og:video:duration', 'video:duration')) || isoSeconds(first('duration')) || undefined,
    tags: (metaTags.length ? metaTags : keywords.split(',')).map((t) => t.trim()).filter(Boolean).slice(0, 30),
    creator: first('author', 'article:author') || siteName,
  };
  if (!video.title) return { source: 'html', videos: [] };
  return { source: ogTitle ? 'opengraph' : 'html', videos: [video] };
}

function dedupe(list: ScrapedVideo[]) {
  const seen = new Set<string>();
  return list.filter((v) => (seen.has(v.link) ? false : (seen.add(v.link), true)));
}

// --- oEmbed: the official "tell me about this link" service many video sites offer ---

const OEMBED_PROVIDERS: Array<[RegExp, (u: string) => string]> = [
  [/(^|\.)(youtube\.com|youtu\.be)$/i, (u) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`],
  [/(^|\.)vimeo\.com$/i, (u) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`],
  [/(^|\.)(dailymotion\.com|dai\.ly)$/i, (u) => `https://www.dailymotion.com/services/oembed?format=json&url=${encodeURIComponent(u)}`],
  [/(^|\.)tiktok\.com$/i, (u) => `https://www.tiktok.com/oembed?url=${encodeURIComponent(u)}`],
];

/** The page's own oEmbed link, or a known provider's, for this address. */
export function oembedUrlFor(pageUrl: string, html = ''): string {
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (/json\+oembed/i.test(a.type || '') && a.href) return abs(a.href, pageUrl);
  }
  let host = '';
  try { host = new URL(pageUrl).hostname; } catch { return ''; }
  const hit = OEMBED_PROVIDERS.find(([re]) => re.test(host));
  return hit ? hit[1](pageUrl) : '';
}

async function fetchJson(input: string): Promise<any> {
  let url = new URL(input);
  for (let hop = 0; hop <= 3; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': UA, Accept: 'application/json' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = new URL(res.headers.get('location')!, url); continue; }
    if (!res.ok) throw new Error(`oEmbed answered ${res.status}`);
    const text = await res.text();
    if (text.length > 1024 * 1024) throw new Error('oEmbed reply too large');
    return JSON.parse(text);
  }
  throw new Error('Too many redirects');
}

/** Fills the gaps in a scraped video from an oEmbed reply. */
function mergeOembed(v: ScrapedVideo | undefined, o: any, link: string, preferTitle = false): ScrapedVideo | undefined {
  if (!o || typeof o !== 'object') return v;
  const str = (x: unknown) => (typeof x === 'string' ? decode(x) : '');
  const out: ScrapedVideo = v ? { ...v } : { title: '', link };
  // A bare <title> is often "Video - Site name"; the video's own oEmbed title is better.
  out.title = (preferTitle && str(o.title)) || out.title || str(o.title);
  out.creator ||= str(o.author_name) || str(o.provider_name);
  out.thumbnail ||= /^https?:\/\//i.test(String(o.thumbnail_url || '')) ? String(o.thumbnail_url) : '';
  if (!out.duration && Number(o.duration) > 0) out.duration = Math.round(Number(o.duration));
  out.description ||= str(o.description).slice(0, 5000);
  return out.title ? out : v;
}

// --- Page scan: every video on a page (embeds, links to video sites, video files, video cards) ---

type Known = { link: string; thumb?: string };
/** Recognises a link to a video on a known video site and returns its standard address (and picture). */
export function knownVideo(raw: string): Known | null {
  let m: RegExpExecArray | null;
  const u = raw.replace(/&amp;/g, '&');
  if ((m = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s"']*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([\w-]{11})/i.exec(u)))
    return { link: `https://www.youtube.com/watch?v=${m[1]}`, thumb: `https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg` };
  if ((m = /(?:player\.vimeo\.com\/video\/|vimeo\.com\/(?:channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?)(\d{6,12})(?![\w])/i.exec(u)))
    return { link: `https://vimeo.com/${m[1]}` };
  if ((m = /(?:dailymotion\.com\/(?:embed\/)?video\/|dai\.ly\/)(x[a-z0-9]{4,12})/i.exec(u)))
    return { link: `https://www.dailymotion.com/video/${m[1]}`, thumb: `https://www.dailymotion.com/thumbnail/video/${m[1]}` };
  if ((m = /(https?:\/\/(?:www\.)?tiktok\.com\/@[\w.-]+\/video\/\d+)/i.exec(u))) return { link: m[1] };
  if ((m = /(https?:\/\/(?:www\.)?(?:facebook\.com\/[^"'\s]*\/videos\/\d+|fb\.watch\/[\w-]+))/i.exec(u))) return { link: m[1] };
  return null;
}

const VIDEO_PATH = /\/(?:videos?|watch|v|clips?|embed|movies?|episodes?|shows?|play|player|media)(?:\/|[?=-])|[?&](?:v|video|vid)=|\.(?:mp4|webm|m3u8|mov)(?:$|\?)/i;
const strip = (html: string) => decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '));
const imgOf = (html: string, base: string) => {
  const tag = /<img\b[^>]*>/i.exec(html)?.[0];
  if (!tag) return { src: '', alt: '' };
  const a = attrs(tag);
  const srcset = (a['data-srcset'] || a.srcset || '').split(',').map((x) => x.trim().split(/\s+/)[0]).filter(Boolean).pop() || '';
  const src = a['data-src'] || a['data-lazy-src'] || a['data-original'] || (a.src && !a.src.startsWith('data:') ? a.src : '') || srcset;
  return { src: abs(src, base), alt: a.alt || a.title || '' };
};
const durationIn = (text: string) => /\b(\d{1,2}:)?\d{1,2}:\d{2}\b/.exec(text)?.[0];

/**
 * Finds every video a page shows or links to:
 *  - structured data (JSON-LD VideoObject),
 *  - embedded players (YouTube, Vimeo, Dailymotion, TikTok, Facebook) and links to them,
 *  - video files in <video> tags,
 *  - video "cards" on the site itself: a link with a picture whose address looks like a video page.
 */
export function scanPage(html: string, pageUrl: string): ScrapedVideo[] {
  html = html.slice(0, MAX_BYTES);
  const found = new Map<string, ScrapedVideo>();
  const put = (v: ScrapedVideo) => {
    if (!v.link) return;
    const key = v.link.replace(/#.*$/, '').replace(/\/$/, '');
    const had = found.get(key);
    if (!had) found.set(key, { ...v, title: v.title.slice(0, 200) });
    else {
      had.title ||= v.title.slice(0, 200);
      had.thumbnail ||= v.thumbnail;
      had.duration ||= v.duration;
      had.description ||= v.description;
    }
  };
  let pageHost = '';
  try { pageHost = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { /* ignore */ }

  // 1. Structured data
  const objects = readJsonLd(html);
  for (const o of objects) {
    const link = abs(asText(o.url) || asText(o.contentUrl) || asText(o.embedUrl), pageUrl);
    if (!link) continue;
    const k = knownVideo(link);
    put({
      title: decode(asText(o.name) || asText(o.headline)),
      link: k?.link || link,
      thumbnail: abs(asText(o.thumbnailUrl) || asText(o.thumbnail) || asText(o.image), pageUrl) || k?.thumb,
      description: decode(asText(o.description)).slice(0, 2000),
      duration: isoSeconds(o.duration),
      creator: decode(asText(o.author?.name ?? o.author) || asText(o.creator?.name ?? o.creator)),
    });
  }
  // 2. Embedded players
  for (const m of html.matchAll(/<(?:iframe|embed)\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const k = knownVideo(a.src || a['data-src'] || '');
    if (k) put({ title: a.title || '', link: k.link, thumbnail: k.thumb });
  }
  // 3. Video files
  for (const m of html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/gi)) {
    const a = attrs(`<video ${m[1]}>`);
    const src = a.src || attrs(/<source\b[^>]*>/i.exec(m[2])?.[0] || '').src || '';
    if (src && !src.startsWith('blob:')) put({ title: a.title || a['aria-label'] || '', link: abs(src, pageUrl), thumbnail: abs(a.poster || '', pageUrl) });
  }
  // 4. Links: to video sites, or video cards on this site
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,4000}?)<\/a>/gi)) {
    const a = attrs(`<a ${m[1]}>`);
    const href = abs(a.href || '', pageUrl);
    if (!/^https?:/i.test(href)) continue;
    const inner = m[2];
    const img = imgOf(inner, pageUrl);
    const text = strip(inner);
    const title = a.title || a['aria-label'] || (text.length > 3 ? text.replace(/\b(\d{1,2}:)?\d{1,2}:\d{2}\b/, '').trim() : '') || img.alt;
    const k = knownVideo(href);
    if (k) { put({ title, link: k.link, thumbnail: img.src || k.thumb, duration: durationIn(text) }); continue; }
    let sameSite = false;
    try { sameSite = new URL(href).hostname.replace(/^www\./, '') === pageHost; } catch { /* ignore */ }
    if (sameSite && img.src && VIDEO_PATH.test(new URL(href).pathname + new URL(href).search) && href.replace(/#.*$/, '') !== pageUrl.replace(/#.*$/, '')) {
      put({ title, link: href, thumbnail: img.src, duration: durationIn(text) });
    }
  }
  // 5. Bare links in scripts/data attributes (e.g. data-video-id or JSON in the page)
  for (const m of html.matchAll(/(?:https?:)?\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/|player\.vimeo\.com\/video\/|(?:www\.)?dailymotion\.com\/(?:embed\/)?video\/)[\w-]+/gi)) {
    const k = knownVideo(m[0]);
    if (k) put({ title: '', link: k.link, thumbnail: k.thumb });
  }
  return [...found.values()].slice(0, 300);
}

/** Fills in missing titles and pictures from the video sites' oEmbed services, a few at a time. */
async function enrich(list: ScrapedVideo[], max = 60): Promise<ScrapedVideo[]> {
  const todo = list.map((v, i) => ({ v, i })).filter(({ v }) => (!v.title || !v.thumbnail || !v.creator) && oembedUrlFor(v.link)).slice(0, max);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const { v, i } = todo[next++];
      const o = await fetchJson(oembedUrlFor(v.link)).catch(() => null);
      list[i] = mergeOembed(v, o, v.link) || v;
      if (o?.title && v.title && v.title.length < 4) list[i].title = decode(String(o.title));
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, todo.length) }, worker));
  return list;
}

/** Scan a page for every video on it; returns them as a list to choose from (nothing is saved). */
export async function scanUrl(input: string): Promise<ScrapeResult> {
  const url = input.trim();
  try {
    const start = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    new URL(start);
    const page = await fetchPage(start);
    let videos = scanPage(page.html, page.finalUrl);
    // The page itself may be a single video (no list): fall back to the normal reader.
    if (videos.length <= 1) {
      const single = await scrapeUrl(start);
      if (single.ok) {
        const seen = new Set(videos.map((v) => v.link));
        videos = [...videos, ...single.videos.filter((v) => !seen.has(v.link))];
      }
    }
    videos = await enrich(videos);
    // Untitled leftovers get a readable name from their address.
    for (const v of videos) if (!v.title) v.title = decodeURIComponent(v.link.split(/[?#]/)[0].split('/').filter(Boolean).pop() || 'Video').replace(/[-_]+/g, ' ').replace(/\.(mp4|webm|m3u8|mov)$/i, '');
    if (!videos.length) return { url, ok: false, error: 'No videos found on that page' };
    return { url, ok: true, source: 'html', videos: videos.slice(0, 200) };
  } catch (e: any) {
    const msg = e?.name === 'TimeoutError' ? 'The website took too long to answer' : e?.code === 'ERR_INVALID_URL' ? "That isn't a valid web address" : e?.message || 'Could not fetch that page';
    return { url, ok: false, error: msg };
  }
}

export async function scrapeUrl(input: string): Promise<ScrapeResult> {
  const url = input.trim();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) {
      return { url, ok: false, error: 'Only http and https links can be fetched' };
    }
    const start = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    new URL(start); // throws ERR_INVALID_URL for nonsense
    // Read the page. Some sites (YouTube, for one) block or hide details from simple fetches,
    // so a failed page read is not the end: their oEmbed service may still answer.
    let page: { finalUrl: string; html: string } | null = null;
    let pageError: any = null;
    try { page = await fetchPage(start); } catch (e) { pageError = e; }
    const found = page ? extractVideos(page.html, page.finalUrl) : { source: 'html' as const, videos: [] as ScrapedVideo[] };
    let source: 'json-ld' | 'opengraph' | 'html' | 'oembed' = found.source;
    let videos = found.videos;
    if (videos.length <= 1) {
      const pageUrl = page?.finalUrl || start;
      const oUrl = oembedUrlFor(pageUrl, page?.html);
      if (oUrl) {
        const o = await fetchJson(oUrl).catch(() => null);
        const merged = mergeOembed(videos[0], o, pageUrl, found.source === 'html');
        if (merged) {
          if (!videos.length) source = 'oembed';
          videos = [merged];
        }
      }
    }
    if (!videos.length) {
      if (pageError) throw pageError;
      return { url, ok: false, error: 'No video details found on that page' };
    }
    return { url, ok: true, source, videos: videos.slice(0, 200) };
  } catch (e: any) {
    const msg =
      e?.name === 'TimeoutError' ? 'The website took too long to answer'
      : e?.code === 'ERR_INVALID_URL' ? "That isn't a valid web address"
      : e?.message || 'Could not fetch that page';
    return { url, ok: false, error: msg };
  }
}

/** Fetch several pages, a few at a time. */
export async function scrapeMany(urls: string[], concurrency = 4): Promise<ScrapeResult[]> {
  const results: ScrapeResult[] = new Array(urls.length);
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      results[i] = await scrapeUrl(urls[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return results;
}
