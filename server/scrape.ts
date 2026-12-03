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
  /** Found as one of a grid of similar links, not clearly a video. */
  maybe?: boolean;
}

export type ScrapeResult =
  | { url: string; ok: true; source: 'json-ld' | 'opengraph' | 'html' | 'oembed'; videos: ScrapedVideo[] }
  | { url: string; ok: false; error: string };

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const UA = 'Mozilla/5.0 (compatible; ElysianLinkPreview/1.0)';
/** Many sites only show their real pages to ordinary browsers. */
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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

async function fetchPage(input: string, opts: { browserLike?: boolean; anyText?: boolean } = {}): Promise<{ finalUrl: string; html: string }> {
  let url = new URL(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: opts.browserLike
        ? { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', 'Upgrade-Insecure-Requests': '1' }
        : { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, url);
      continue;
    }
    if (!res.ok) throw new Error(`The website answered ${res.status}`);
    const type = res.headers.get('content-type') || '';
    if (!/html|xml/i.test(type) && !(opts.anyText && /text\/plain/i.test(type))) throw new Error(`That link isn't a web page (${type.split(';')[0] || 'unknown type'})`);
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

const VIDEO_PATH = /\/(?:videos?|watch|v|clips?|embed|movies?|episodes?|shows?|play|player|media|vod|film|stream|tv|reels?|shorts?)(?:\/|[?=-])|[?&](?:v|video|vid|video_id)=|\.(?:mp4|webm|m3u8|mov)(?:$|\?)/i;
/** Paths that are menus, not videos (ignored when guessing which links are video cards). */
const NOT_ITEMS = /^\/(?:tags?|categor(?:y|ies)|page|search|login|signin|sign-in|register|signup|account|about|contact|privacy|terms|legal|help|faq|author|authors|users?|profile|cart|shop|store|blog\/?$|feed|rss|wp-|cdn-cgi)(?:\/|$)/i;
const strip = (html: string) => decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '));
const imgOf = (html: string, base: string) => {
  const tag = /<img\b[^>]*>/i.exec(html)?.[0] || /<source\b[^>]*srcset[^>]*>/i.exec(html)?.[0];
  let src = '', alt = '';
  if (tag) {
    const a = attrs(tag);
    const srcset = (a['data-srcset'] || a.srcset || '').split(',').map((x) => x.trim().split(/\s+/)[0]).filter(Boolean).pop() || '';
    src = a['data-src'] || a['data-lazy-src'] || a['data-original'] || a['data-thumb'] || a['data-lazy'] || (a.src && !a.src.startsWith('data:') ? a.src : '') || srcset;
    alt = a.alt || a.title || '';
  }
  // Pictures set as a CSS background (common on video grids).
  if (!src) src = /background(?:-image)?\s*:\s*url\((['"]?)([^'")]+)\1\)/i.exec(html)?.[2] || /data-(?:bg|background|poster|thumb)=["']([^"']+)/i.exec(html)?.[1] || '';
  return { src: abs(decode(src), base), alt };
};
const durationIn = (text: string) => /\b(\d{1,2}:)?\d{1,2}:\d{2}\b/.exec(text)?.[0];
const sameHost = (a: string, b: string) => { try { return new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, ''); } catch { return false; } };
const noHash = (u: string) => u.replace(/#.*$/, '');

/** Objects in a page's own data (Next.js, Nuxt, window.__STATE__ …) that look like videos. */
function videosInData(node: unknown, pageUrl: string, out: ScrapedVideo[], depth = 0) {
  if (depth > 40 || out.length > 400 || !node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) videosInData(n, pageUrl, out, depth + 1); return; }
  const o = node as Record<string, any>;
  const str = (...keys: string[]) => { for (const k of keys) { const v = o[k]; if (typeof v === 'string' && v.trim()) return v.trim(); if (v && typeof v === 'object' && typeof v.url === 'string') return v.url; } return ''; };
  const title = str('title', 'name', 'headline', 'label', 'caption');
  const link = str('url', 'href', 'link', 'permalink', 'canonicalUrl', 'canonical_url', 'videoUrl', 'video_url', 'embedUrl', 'embed_url', 'contentUrl', 'shareUrl', 'watchUrl', 'path', 'uri');
  const thumb = str('thumbnail', 'thumbnailUrl', 'thumbnail_url', 'thumb', 'thumbUrl', 'image', 'imageUrl', 'poster', 'cover', 'preview', 'picture', 'img', 'still');
  const dur = o.duration ?? o.length ?? o.durationSeconds ?? o.lengthSeconds;
  if (title && title.length < 300 && link && (thumb || dur !== undefined || VIDEO_PATH.test(link) || knownVideo(link))) {
    const k = knownVideo(link);
    const full = k?.link || (link.startsWith('/') || /^https?:/i.test(link) ? abs(link, pageUrl) : '');
    if (full && (k || sameHost(full, pageUrl) || /\.(mp4|webm|m3u8)(\?|$)/i.test(full))) {
      const tags = Array.isArray(o.tags) ? o.tags.map((t: any) => (typeof t === 'string' ? t : t?.name)).filter(Boolean).slice(0, 20) : undefined;
      out.push({
        title: decode(title), link: full, thumbnail: thumb ? abs(thumb, pageUrl) : k?.thumb,
        duration: typeof dur === 'number' ? Math.round(dur) : typeof dur === 'string' ? (isoSeconds(dur) ?? dur) : undefined,
        description: typeof o.description === 'string' ? decode(o.description).slice(0, 2000) : undefined,
        tags, creator: str('author', 'creator', 'channel', 'channelName', 'uploader', 'artist', 'performer') || (typeof o.author?.name === 'string' ? o.author.name : undefined),
      });
    }
  }
  for (const v of Object.values(o)) if (v && typeof v === 'object') videosInData(v, pageUrl, out, depth + 1);
}

/** JSON the page carries for its own scripts. */
function pageData(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const a = attrs(`<script ${m[1]}>`);
    const body = m[2].trim();
    if (!body || /ld\+json/i.test(a.type || '')) continue;
    try {
      if (/json/i.test(a.type || '') || a.id === '__NEXT_DATA__') { out.push(JSON.parse(body)); continue; }
      // window.__INITIAL_STATE__ = {...};  /  var ytInitialData = {...};
      for (const s of body.matchAll(/(?:window\.|var |let |const |self\.)?[\w$.[\]"']{3,60}\s*=\s*(\{[\s\S]{20,}?\})\s*;?\s*(?=$|\n|(?:window|var|let|const|self)\b)/g)) {
        try { out.push(JSON.parse(s[1])); } catch { /* not plain JSON */ }
      }
    } catch { /* ignore */ }
  }
  return out;
}

/**
 * Finds every video a page shows or links to:
 *  - structured data (JSON-LD VideoObject) and the page's own data (Next.js / Nuxt / state objects),
 *  - embedded players (YouTube, Vimeo, Dailymotion, TikTok, Facebook) and links to them,
 *  - video files in <video> tags and in scripts,
 *  - video "cards" on the site itself: links with a picture whose address looks like a video page,
 *    or a run of similar links with pictures (a grid of items), marked as "maybe".
 */
export function scanPage(html: string, pageUrl: string): ScrapedVideo[] {
  html = html.slice(0, MAX_BYTES);
  const found = new Map<string, ScrapedVideo>();
  const put = (v: ScrapedVideo) => {
    if (!v.link || !/^https?:/i.test(v.link)) return;
    const key = noHash(v.link).replace(/\/$/, '');
    if (key === noHash(pageUrl).replace(/\/$/, '') && !knownVideo(v.link)) return;
    const had = found.get(key);
    if (!had) found.set(key, { ...v, title: (v.title || '').slice(0, 200) });
    else {
      if (!had.title || (had.title.length < 4 && v.title)) had.title = (v.title || '').slice(0, 200);
      had.thumbnail ||= v.thumbnail;
      had.duration ||= v.duration;
      had.description ||= v.description;
      had.creator ||= v.creator;
      if (!had.tags?.length && v.tags?.length) had.tags = v.tags;
      if (had.maybe && !v.maybe) had.maybe = false;
    }
  };

  // 1. Structured data
  for (const o of readJsonLd(html)) {
    const link = abs(asText(o.url) || asText(o.contentUrl) || asText(o.embedUrl), pageUrl);
    if (!link) continue;
    const k = knownVideo(link);
    const kw = Array.isArray(o.keywords) ? o.keywords.map(String) : typeof o.keywords === 'string' ? o.keywords.split(',').map((x: string) => x.trim()) : undefined;
    put({
      title: decode(asText(o.name) || asText(o.headline)),
      link: k?.link || link,
      thumbnail: abs(asText(o.thumbnailUrl) || asText(o.thumbnail) || asText(o.image), pageUrl) || k?.thumb,
      description: decode(asText(o.description)).slice(0, 2000),
      duration: isoSeconds(o.duration),
      tags: kw?.filter(Boolean).slice(0, 20),
      creator: decode(asText(o.author?.name ?? o.author) || asText(o.creator?.name ?? o.creator) || asText(o.actor?.name ?? o.actor)),
    });
  }
  // 2. The page's own data
  const fromData: ScrapedVideo[] = [];
  for (const d of pageData(html)) videosInData(d, pageUrl, fromData);
  fromData.forEach(put);
  // 3. Embedded players
  for (const m of html.matchAll(/<(?:iframe|embed|object)\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const k = knownVideo(a.src || a['data-src'] || a['data-lazy-src'] || a.data || '');
    if (k) put({ title: a.title || '', link: k.link, thumbnail: k.thumb });
  }
  // 4. Video files
  for (const m of html.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>/gi)) {
    const a = attrs(`<video ${m[1]}>`);
    const src = a.src || a['data-src'] || attrs(/<source\b[^>]*>/i.exec(m[2])?.[0] || '').src || '';
    if (src && !src.startsWith('blob:')) put({ title: a.title || a['aria-label'] || '', link: abs(src, pageUrl), thumbnail: abs(a.poster || a['data-poster'] || '', pageUrl) });
  }
  // 5. Links: to video sites, or video cards on this site
  const cards: Array<ScrapedVideo & { shape: string }> = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,5000}?)<\/a>/gi)) {
    const a = attrs(`<a ${m[1]}>`);
    const href = noHash(abs(a.href || '', pageUrl));
    if (!/^https?:/i.test(href)) continue;
    const inner = m[2];
    const img = imgOf(`${m[1]} ${inner}`, pageUrl);
    const text = strip(inner);
    const title = a.title || a['aria-label'] || a['data-title'] || (text.length > 3 ? text.replace(/\b(\d{1,2}:)?\d{1,2}:\d{2}\b/, '').replace(/\s+/g, ' ').trim() : '') || img.alt;
    const k = knownVideo(href);
    if (k) { put({ title, link: k.link, thumbnail: img.src || k.thumb, duration: durationIn(text) }); continue; }
    if (!sameHost(href, pageUrl) || !img.src) continue;
    const u = new URL(href);
    if (NOT_ITEMS.test(u.pathname) || u.pathname === '/' ) continue;
    const item = { title, link: href, thumbnail: img.src, duration: durationIn(text) };
    if (VIDEO_PATH.test(u.pathname + u.search)) put(item);
    else {
      const segs = u.pathname.split('/').filter(Boolean);
      cards.push({ ...item, shape: `${segs.length > 1 ? segs[0] : ''}/${segs.length}` });
    }
  }
  // A run of similar links with pictures is a grid of items: offer them, marked "maybe".
  const groups = new Map<string, typeof cards>();
  for (const c of cards) groups.set(c.shape, [...(groups.get(c.shape) || []), c]);
  for (const g of groups.values()) {
    const distinct = new Set(g.map((c) => c.link)).size;
    if (distinct >= 4) for (const { shape, ...c } of g) put({ ...c, duration: c.duration, maybe: !c.duration });
  }
  // 6. Bare links in scripts and data attributes
  for (const m of html.matchAll(/(?:https?:)?\\?\/\\?\/(?:www\.)?(?:youtube\.com\\?\/(?:watch\?v=|embed\\?\/|shorts\\?\/)|youtu\.be\\?\/|player\.vimeo\.com\\?\/video\\?\/|(?:www\.)?dailymotion\.com\\?\/(?:embed\\?\/)?video\\?\/)[\w-]+/gi)) {
    const k = knownVideo(m[0].replace(/\\\//g, '/'));
    if (k) put({ title: '', link: k.link, thumbnail: k.thumb });
  }
  // 7. Video files mentioned in scripts (players set up by JavaScript), when little else was found
  if (found.size < 3) {
    for (const m of html.matchAll(/https?:\\?\/\\?\/[^"'\s<>()]+?\.(?:mp4|m3u8|webm)(?:\?[^"'\s<>()]*)?/gi)) put({ title: '', link: m[0].replace(/\\\//g, '/') });
  }
  // 8. The page's own player
  const { first } = readMeta(html);
  const og = first('og:video:secure_url', 'og:video:url', 'og:video', 'twitter:player');
  if (og) { const k = knownVideo(og); if (k) put({ title: first('og:title'), link: k.link, thumbnail: first('og:image') || k.thumb }); }
  return [...found.values()].slice(0, 500);
}

/** The address of the next page of a list, if the page has one. */
export function nextPageOf(html: string, pageUrl: string): string {
  const ok = (h: string) => { const u = noHash(abs(decode(h || ''), pageUrl)); return u && u !== noHash(pageUrl) && sameHost(u, pageUrl) ? u : ''; };
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) { const a = attrs(m[0]); if (/\bnext\b/i.test(a.rel || '') && ok(a.href)) return ok(a.href); }
  const NEXT = /^\s*(?:next(?: page)?|older(?: posts| videos)?|more videos|load more|show more|suivant|siguiente|weiter|próxima|›|»|→|>|>>)\s*$/i;
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,400}?)<\/a>/gi)) {
    const a = attrs(`<a ${m[1]}>`);
    const label = `${a.rel || ''} ${a['aria-label'] || ''} ${a.title || ''} ${a.class || ''}`;
    const text = strip(m[2]);
    if ((/\bnext\b/i.test(a.rel || '') || /\bnext\b|pagination-next|page-next|nav-next/i.test(label) || NEXT.test(text)) && !/\bprev|previous\b/i.test(label) && ok(a.href)) return ok(a.href);
  }
  // Numbered pages: ?page=3 → ?page=4, /page/3 → /page/4, or a link to page 2 from the first page.
  const u = new URL(pageUrl);
  for (const k of ['page', 'p', 'pg', 'paged', 'pageNumber']) {
    const n = Number(u.searchParams.get(k));
    if (n >= 1) { u.searchParams.set(k, String(n + 1)); return u.toString(); }
  }
  const pm = /\/page\/(\d+)\/?$/.exec(u.pathname);
  if (pm) { u.pathname = u.pathname.replace(/\/page\/\d+\/?$/, `/page/${Number(pm[1]) + 1}/`); return u.toString(); }
  for (const m of html.matchAll(/href=["']([^"']*(?:[?&](?:page|p|pg|paged)=2\b|\/page\/2\/?)[^"']*)["']/gi)) if (ok(m[1])) return ok(m[1]);
  return '';
}

/** Video sitemaps (sitemap.xml with <video:video> entries): many video sites list everything there. */
async function fromSitemaps(siteUrl: string, max = 300): Promise<ScrapedVideo[]> {
  const origin = new URL(siteUrl).origin;
  const queue: string[] = [];
  try {
    const robots = await fetchText(`${origin}/robots.txt`);
    for (const m of robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)) queue.push(m[1]);
  } catch { /* none */ }
  if (!queue.length) queue.push(`${origin}/sitemap.xml`, `${origin}/video-sitemap.xml`, `${origin}/sitemap_index.xml`);
  const out: ScrapedVideo[] = [];
  const seen = new Set<string>();
  let reads = 0;
  while (queue.length && reads < 8 && out.length < max) {
    const url = queue.shift()!;
    if (seen.has(url)) continue;
    seen.add(url);
    reads++;
    let xml = '';
    try { xml = await fetchText(url); } catch { continue; }
    const tag = (s: string, t: string) => decode((new RegExp(`<${t}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`, 'i').exec(s)?.[1]) || '');
    for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
      const v = /<video:video>([\s\S]*?)<\/video:video>/i.exec(m[1])?.[1];
      if (!v) continue;
      const loc = tag(m[1], 'loc');
      const k = knownVideo(tag(v, 'video:player_loc')) || knownVideo(loc);
      out.push({
        title: tag(v, 'video:title'), link: k?.link || loc, thumbnail: tag(v, 'video:thumbnail_loc') || k?.thumb,
        description: tag(v, 'video:description').slice(0, 2000), duration: Number(tag(v, 'video:duration')) || undefined,
        tags: [...v.matchAll(/<video:tag>([\s\S]*?)<\/video:tag>/gi)].map((t) => decode(t[1])).slice(0, 20),
        creator: tag(v, 'video:uploader') || undefined,
      });
      if (out.length >= max) break;
    }
    // A sitemap index: look into the ones that sound like videos first.
    const children = [...xml.matchAll(/<sitemap>[\s\S]*?<loc>([\s\S]*?)<\/loc>/gi)].map((x) => decode(x[1]));
    children.sort((a, b) => Number(/video/i.test(b)) - Number(/video/i.test(a)));
    queue.unshift(...children.filter((c) => /video/i.test(c)).slice(0, 4));
  }
  return out;
}
async function fetchText(url: string) { return (await fetchPage(url, { anyText: true })).html; }

/**
 * Optional: open the page in a real (headless) browser for sites that build their pages with JavaScript.
 * Used only when the normal read finds little, and only if Playwright is installed on the server
 * (set SCRAPE_BROWSER=off to never use it). Every request the browser makes is checked like ours.
 */
async function renderInBrowser(url: string): Promise<{ finalUrl: string; html: string } | null> {
  if (process.env.SCRAPE_BROWSER === 'off') return null;
  let pw: any = null;
  for (const name of ['playwright', 'playwright-core']) { try { pw = await import(name); break; } catch { /* not installed */ } }
  if (!pw?.chromium) return null;
  let browser: any;
  try {
    const exe = process.env.CHROMIUM_PATH;
    browser = await pw.chromium.launch({ headless: true, args: ['--no-sandbox'], ...(exe ? { executablePath: exe } : {}) });
    const page = await browser.newPage({ userAgent: BROWSER_UA });
    await page.route('**/*', async (route: any) => {
      const req = route.request();
      if (['font', 'media', 'image'].includes(req.resourceType())) return route.abort();
      try { await assertPublic(new URL(req.url())); return route.continue(); } catch { return route.abort(); }
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 4000); await page.waitForTimeout(600); } // lazy-loaded grids
    return { finalUrl: page.url(), html: (await page.content()).slice(0, MAX_BYTES) };
  } catch {
    return null;
  } finally {
    await browser?.close().catch(() => {});
  }
}

/** Fills in missing titles and pictures from the video sites' oEmbed services, a few at a time. */
async function enrich(list: ScrapedVideo[], max = 80): Promise<ScrapedVideo[]> {
  const todo = list.map((v, i) => ({ v, i })).filter(({ v }) => (!v.title || !v.thumbnail || !v.creator) && oembedUrlFor(v.link)).slice(0, max);
  await pool(todo, 6, async ({ v, i }) => {
    const o = await fetchJson(oembedUrlFor(v.link)).catch(() => null);
    list[i] = mergeOembed(v, o, v.link) || v;
    if (o?.title && (!v.title || v.title.length < 4)) list[i].title = decode(String(o.title));
  });
  return list;
}

/** Opens each video's own page (on the same site) for its description, tags, length and people. */
async function openEach(list: ScrapedVideo[], max: number, deadline: number) {
  const todo = list.filter((v) => !knownVideo(v.link) && !/\.(mp4|webm|m3u8|mov)(\?|$)/i.test(v.link) && (!v.description || !v.tags?.length)).slice(0, max);
  await pool(todo, 4, async (v) => {
    if (Date.now() > deadline) return;
    try {
      const page = await fetchPage(v.link, { browserLike: true });
      const d = extractVideos(page.html, page.finalUrl).videos[0];
      const { first, meta } = readMeta(page.html);
      if (d) {
        if (!v.title || v.title.length < 4) v.title = d.title;
        v.thumbnail ||= d.thumbnail;
        v.description ||= d.description;
        v.duration ||= d.duration;
        v.creator ||= d.creator;
        if (d.tags?.length) v.tags = [...new Set([...(v.tags || []), ...d.tags])].slice(0, 25);
        v.maybe = false; // the page describes a video
      }
      const kw = first('keywords');
      const extra = [...(meta.get('article:tag') || []), ...(meta.get('video:tag') || []), ...(kw ? kw.split(',') : [])].map((x) => x.trim()).filter(Boolean);
      if (extra.length) v.tags = [...new Set([...(v.tags || []), ...extra])].slice(0, 25);
      // People named on the page ("Starring", "Cast", "Actor") help the categories.
      if (!v.creator) {
        const cast = /(?:starring|cast|actors?|performers?|models?|artists?)\s*:?\s*<\/?[^>]*>\s*(?:<[^>]+>\s*)*([A-Z][^<]{2,60})/i.exec(page.html)?.[1];
        if (cast) v.creator = decode(cast).split(/,| and |&/)[0].trim().slice(0, 60);
      }
    } catch { /* keep what the list showed */ }
  });
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}

export interface ScanOptions { pages?: number; details?: boolean; browser?: boolean }
export type ScanResult = ScrapeResult & { pages?: string[]; via?: string[] };

/**
 * Scan a page (and the pages after it) for every video; returns them as a list to choose from (nothing is saved).
 * Order of attempts: the page itself → following "Next" pages → the site's video sitemap → a real browser.
 */
export async function scanUrl(input: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const url = input.trim();
  const maxPages = Math.max(1, Math.min(20, opts.pages ?? 1));
  const deadline = Date.now() + 100_000;
  const via = new Set<string>();
  try {
    const start = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    new URL(start);
    const all = new Map<string, ScrapedVideo>();
    const add = (list: ScrapedVideo[]) => { let n = 0; for (const v of list) { const k = noHash(v.link).replace(/\/$/, ''); if (!all.has(k)) { all.set(k, v); n++; } } return n; };
    const pages: string[] = [];
    let next = start;
    let firstHtml = '';
    let firstError: any = null;
    while (next && pages.length < maxPages && Date.now() < deadline) {
      let page: { finalUrl: string; html: string };
      try { page = await fetchPage(next, { browserLike: true }); } catch (e) { if (!pages.length) firstError = e; break; }
      if (pages.includes(page.finalUrl)) break;
      pages.push(page.finalUrl);
      if (!firstHtml) firstHtml = page.html;
      const added = add(scanPage(page.html, page.finalUrl));
      if (added) via.add('page');
      if (pages.length > 1 && !added) break; // the "next" page showed nothing new
      next = nextPageOf(page.html, page.finalUrl);
      if (next && pages.length < maxPages) await new Promise((r) => setTimeout(r, 250)); // be polite
    }
    // Few or none: try a real browser (pages built with JavaScript), then the site's video sitemap.
    const real = () => [...all.values()].filter((v) => !v.maybe).length;
    if (firstError) throw firstError; // the link itself didn't open
    if (real() < 2 && opts.browser !== false && Date.now() < deadline) {
      const r = await renderInBrowser(pages[0] || start);
      if (r && add(scanPage(r.html, r.finalUrl))) via.add('browser');
    }
    if (real() < 2 && Date.now() < deadline) {
      if (add(await fromSitemaps(pages[0] || start).catch(() => []))) via.add('sitemap');
    }
    // The page itself may be a single video: use the normal reader.
    if (all.size <= 1) {
      const single = await scrapeUrl(start);
      if (single.ok && add(single.videos)) via.add('page');
    }
    let videos = [...all.values()];
    if (!videos.length) {
      if (firstError) throw firstError;
      return { url, ok: false, error: firstHtml ? "No videos found on that page. If the site needs a login or builds its pages with JavaScript, try a link to one video's page." : 'No videos found on that page' };
    }
    videos = videos.slice(0, 500);
    if (opts.details !== false) await openEach(videos, 60, deadline - 10_000);
    videos = await enrich(videos);
    for (const v of videos) if (!v.title) v.title = decodeURIComponent(v.link.split(/[?#]/)[0].split('/').filter(Boolean).pop() || 'Video').replace(/[-_]+/g, ' ').replace(/\.(mp4|webm|m3u8|mov)$/i, '').replace(/^\d+\s+/, '');
    // Real videos first, "maybe" items after.
    videos.sort((a, b) => Number(!!a.maybe) - Number(!!b.maybe));
    return { url, ok: true, source: 'html', videos, pages, via: [...via] };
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
