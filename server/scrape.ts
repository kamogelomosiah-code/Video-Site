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
import { cleanQuality } from '../shared/video';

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
  /** Actors, performers, artists named in the page's data or cast list. */
  people?: string[];
  /** The site's own category / genre / section for this video. */
  genres?: string[];
  /** Readable text about the video: captions/transcript if the page has them, otherwise its main text. */
  text?: string;
  /** Every other picture of the video found on its page (for choosing the best thumbnail). */
  thumbnails?: string[];
  /** When the original site published it (ISO date). */
  uploadDate?: string;
  /** Views and rating (0–100) on the original site. */
  sourceViews?: number;
  sourceRating?: number;
  /** "4K", "1080p", "720p", "HD". */
  quality?: string;
  /** Studio, channel or network. */
  studio?: string;
}

export type ScrapeResult =
  | { url: string; ok: true; source: 'json-ld' | 'opengraph' | 'html' | 'oembed'; videos: ScrapedVideo[] }
  | { url: string; ok: false; error: string };

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const UA = 'Mozilla/5.0 (compatible; ElysianLinkPreview/1.0)';
/** Many sites only show their real pages to ordinary browsers. */
export const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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

export async function assertPublic(url: URL) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http and https links can be fetched');
  if (url.username || url.password) throw new Error('Links with a username or password are not allowed');
  if (allowPrivate()) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error(`Couldn't find the website "${host}"`);
  if (addrs.some((a) => isPrivateIp(a.address))) throw new Error('That address points to a private network and was not fetched');
}

async function fetchPage(input: string, opts: { browserLike?: boolean; anyText?: boolean; ua?: string } = {}): Promise<{ finalUrl: string; html: string }> {
  let url = new URL(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(url);
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: opts.browserLike
        ? { 'User-Agent': BROWSER_UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9', 'Upgrade-Insecure-Requests': '1' }
        : { 'User-Agent': opts.ua || UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'en-US,en;q=0.9' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location')!, url);
      continue;
    }
    if (!res.ok) throw new Error(`The website answered ${res.status}`);
    const type = res.headers.get('content-type') || '';
    if (!/html|xml/i.test(type) && !(opts.anyText && /text\/|octet-stream|application\/x-subrip/i.test(type))) throw new Error(`That link isn't a web page (${type.split(';')[0] || 'unknown type'})`);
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

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** True when the site can't be reached at all (no such site, refused, timed out), as opposed to a page error. */
export const isDeadError = (e: any) => /Couldn't find the website|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|fetch failed|took too long|TimeoutError/i.test(`${e?.name} ${e?.message} ${e?.cause?.code || ''}`);

/**
 * Reads a page, trying several ways before giving up: as a desktop browser, as a phone, as a link preview,
 * then the http:// and www./bare variants of the address. Sites that block one often allow another.
 */
export async function fetchPageAny(input: string): Promise<{ finalUrl: string; html: string }> {
  const tries: Array<[string, { browserLike?: boolean; ua?: string }]> = [[input, { browserLike: true }], [input, { ua: MOBILE_UA }], [input, {}]];
  try {
    const u = new URL(input);
    const alt = new URL(input);
    alt.hostname = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`;
    tries.push([alt.toString(), { browserLike: true }]);
    if (u.protocol === 'https:') { const h = new URL(input); h.protocol = 'http:'; tries.push([h.toString(), { browserLike: true }]); }
  } catch { /* invalid; the first try reports it */ }
  let last: any = null;
  for (const [url, opts] of tries) {
    try {
      return await fetchPage(url, opts);
    } catch (e: any) {
      last = e;
      if (/private network|Only http|username or password|isn't a web page/.test(e?.message || '')) throw e; // trying again won't help
    }
  }
  throw last;
}

/** Whether an image address answers (used to pick the biggest thumbnail a site offers). */
export async function imageExists(url: string): Promise<boolean> {
  try {
    const u = new URL(url);
    await assertPublic(u);
    const r = await fetch(u, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(5000), headers: { 'User-Agent': BROWSER_UA } });
    return r.ok && /image/i.test(r.headers.get('content-type') || 'image') && Number(r.headers.get('content-length') || 2000) > 1500;
  } catch {
    return false;
  }
}

/**
 * The sharpest version of a thumbnail address: known image hosts and common resizing patterns
 * (WordPress "-300x169", ?w=320, =s320, /thumbs/small/…) are rewritten to the full-size picture.
 */
export function upgradeThumb(url?: string): string | undefined {
  if (!url) return url;
  let u = url.replace(/^\/\//, 'https://');
  u = u.replace(/(i\.vimeocdn\.com\/video\/\d+)-d_\d+x\d+/, '$1-d_1280x720').replace(/(i\.vimeocdn\.com\/video\/\d+)_\d+x\d+/, '$1_1280x720');
  u = u.replace(/-(?:[1-5]\d{2}|\d{2})x\d{2,3}(\.(?:jpe?g|png|webp))(\?|$)/i, '$1$2'); // WordPress small sizes (under 600 px wide)
  u = u.replace(/(googleusercontent\.com\/[^=?#]+)=[swh]\d+[^?#]*/i, '$1=s1280');
  try {
    const x = new URL(u);
    for (const k of ['w', 'width', 'h', 'height', 'resize', 'fit', 'quality', 'q']) {
      const v = x.searchParams.get(k);
      if (v && /^\d+$/.test(v) && Number(v) < 640 && (k === 'w' || k === 'width')) x.searchParams.set(k, '1280');
      if (v && /^\d+$/.test(v) && Number(v) < 360 && (k === 'h' || k === 'height')) x.searchParams.set(k, '720');
    }
    u = x.toString();
  } catch { /* leave as is */ }
  return u;
}

/**
 * Swaps each thumbnail for the biggest version the site has (full-HD on YouTube, full-size on WordPress and image CDNs).
 * A bigger address is only used after checking it really loads, so a guess never breaks a picture.
 */
async function bestThumbs(list: ScrapedVideo[], max = 120) {
  const todo: Array<{ v: ScrapedVideo; tries: string[] }> = [];
  for (const v of list) {
    if (!v.thumbnail) continue;
    v.thumbnail = v.thumbnail.replace(/^\/\//, 'https://');
    const tries: string[] = [];
    if (/ytimg\.com\/vi(?:_webp)?\/[\w-]{11}\/(?:default|mqdefault|hqdefault|sddefault)\./.test(v.thumbnail)) {
      tries.push(v.thumbnail.replace(/(default|mqdefault|hqdefault|sddefault)(\.\w+)/, 'maxresdefault$2'), v.thumbnail.replace(/(default|mqdefault|hqdefault|sddefault)(\.\w+)/, 'sddefault$2'));
    } else {
      const up = upgradeThumb(v.thumbnail);
      if (up && up !== v.thumbnail) tries.push(up);
    }
    if (tries.length) todo.push({ v, tries });
  }
  await pool(todo.slice(0, max), 8, async ({ v, tries }) => {
    for (const t of tries) if (await imageExists(t)) { v.thumbnail = t; return; }
  });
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

const names = (v: unknown): string[] => {
  const out: string[] = [];
  for (const x of ([] as unknown[]).concat(v ?? [])) {
    const n = typeof x === 'string' ? x : (x as any)?.name;
    if (typeof n === 'string') out.push(...n.split(/\s*,\s*/));
  }
  return [...new Set(out.map((n) => decode(n)).filter((n) => n.length > 1 && n.length < 60))].slice(0, 12);
};
/** People named in a VideoObject (actors, performers, artists). */
const ldPeople = (o: any) => names([...[].concat(o.actor ?? []), ...[].concat(o.actors ?? []), ...[].concat(o.performer ?? []), ...[].concat(o.byArtist ?? []), ...[].concat(o.director ?? [])]);
/** The site's own genre / category / section for a video. */
const ldGenres = (o: any) => names([...[].concat(o.genre ?? []), ...[].concat(o.articleSection ?? []), ...[].concat(o.category ?? [])]);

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
          people: ldPeople(o),
          genres: ldGenres(o),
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

/** Reads JSON from a public address with extra headers (used for partner ad feeds). Private networks are refused. */
export async function fetchJsonSafe(input: string, headers: Record<string, string> = {}): Promise<any> {
  let url = new URL(input);
  for (let hop = 0; hop <= 3; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': UA, Accept: 'application/json', ...headers } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = new URL(res.headers.get('location')!, url); continue; }
    if (!res.ok) throw new Error(`The feed answered ${res.status}`);
    const text = await res.text();
    if (text.length > 2 * 1024 * 1024) throw new Error('The feed is too large (over 2 MB)');
    try { return JSON.parse(text); } catch { throw new Error("The feed didn't return JSON"); }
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
      if (v.people?.length) had.people = [...new Set([...(had.people || []), ...v.people])];
      if (v.genres?.length) had.genres = [...new Set([...(had.genres || []), ...v.genres])];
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
      people: ldPeople(o),
      genres: ldGenres(o),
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
    // A video-like address, or a picture with a running time on it (12:30), is a video card.
    if (VIDEO_PATH.test(u.pathname + u.search) || item.duration) put(item);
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

/** RSS / Atom feeds: many sites list their newest videos there, with pictures. */
async function fromFeeds(html: string, pageUrl: string, max = 200): Promise<ScrapedVideo[]> {
  const origin = new URL(pageUrl).origin;
  const urls = new Set<string>();
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (/alternate/i.test(a.rel || '') && /rss|atom/i.test(a.type || '') && a.href) urls.add(abs(a.href, pageUrl));
  }
  if (!urls.size) for (const p of ['/feed', '/rss', '/feed.xml', '/rss.xml', '/videos/feed', '/atom.xml']) urls.add(origin + p);
  const out: ScrapedVideo[] = [];
  for (const url of [...urls].slice(0, 4)) {
    let xml = '';
    try { xml = await fetchText(url); } catch { continue; }
    if (!/<(rss|feed)\b/i.test(xml)) continue;
    const tag = (s: string, t: string) => decode(new RegExp(`<${t}\\b[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`, 'i').exec(s)?.[1] || '');
    for (const m of xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)) {
      const it = m[0];
      const link = tag(it, 'link') || attrs(/<link\b[^>]*>/i.exec(it)?.[0] || '').href || '';
      const media = attrs(/<media:content\b[^>]*>/i.exec(it)?.[0] || '');
      const enc = attrs(/<enclosure\b[^>]*>/i.exec(it)?.[0] || '');
      const thumb = attrs(/<media:thumbnail\b[^>]*>/i.exec(it)?.[0] || '').url || (/image/i.test(enc.type || '') ? enc.url : '') || imgOf(tag(it, 'description') || tag(it, 'content:encoded'), pageUrl).src;
      const body = tag(it, 'content:encoded') + ' ' + tag(it, 'description');
      const k = knownVideo(media.url || '') || knownVideo(link) || knownVideo(body);
      const isVideo = k || /video/i.test(`${media.type || ''} ${media.medium || ''} ${enc.type || ''}`) || VIDEO_PATH.test(link) || /<iframe|<video/i.test(body);
      if (!isVideo || !link) continue;
      out.push({
        title: tag(it, 'title') || tag(it, 'media:title'), link: k?.link || abs(link, pageUrl), thumbnail: thumb ? abs(thumb, pageUrl) : k?.thumb,
        description: strip(tag(it, 'description')).slice(0, 2000) || undefined,
        duration: Number(media.duration) || undefined,
        tags: [...it.matchAll(/<category\b[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/category>/gi)].map((c) => decode(c[1])).filter(Boolean).slice(0, 15),
        creator: tag(it, 'dc:creator') || tag(it, 'author') || undefined,
      });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Same-site pages that look like lists of videos (Videos, Latest, Popular, Trending, a category…), best first. */
function listingLinks(html: string, pageUrl: string, max = 8): string[] {
  const seen = new Set<string>();
  const scored: Array<{ url: string; score: number }> = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi)) {
    const a = attrs(`<a ${m[1]}>`);
    const url = noHash(abs(a.href || '', pageUrl));
    if (!url || seen.has(url) || !sameHost(url, pageUrl) || url === noHash(pageUrl)) continue;
    seen.add(url);
    const path = new URL(url).pathname.toLowerCase();
    const text = strip(m[2]).toLowerCase();
    if (/^\/(?:login|signin|register|signup|account|privacy|terms|contact|about|help|faq|cart|dmca)/.test(path)) continue;
    let score = 0;
    if (/\b(videos?|watch|latest|newest|new|popular|trending|top|most[- ]viewed|recent|browse|clips|movies|episodes|channels?)\b/.test(`${path} ${text}`)) score += 3;
    if (/\/(?:categor(?:y|ies)|tags?|genres?|channels?|playlists?)\//.test(path)) score += 2;
    if (VIDEO_PATH.test(path)) score += 1;
    if (score) scored.push({ url, score });
  }
  return scored.sort((x, y) => y.score - x.score).slice(0, max).map((x) => x.url);
}

/** The site's own search: its search form, or an OpenSearch description, filled with words from the link. */
function siteSearchUrls(html: string, pageUrl: string, terms: string[]): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const f = attrs(`<form ${m[1]}>`);
    if ((f.method || 'get').toLowerCase() !== 'get') continue;
    const input = [...m[2].matchAll(/<input\b[^>]*>/gi)].map((i) => attrs(i[0])).find((i) => i.type === 'search' || /^(q|s|search|query|k|keyword|keywords|term|search_query)$/i.test(i.name || ''));
    if (!input?.name) continue;
    const action = abs(f.action || pageUrl, pageUrl);
    if (!sameHost(action, pageUrl)) continue;
    for (const t of terms) { const u = new URL(action); u.searchParams.set(input.name, t); out.push(u.toString()); }
    break;
  }
  if (!out.length) {
    const origin = new URL(pageUrl).origin;
    for (const t of terms) out.push(`${origin}/search?q=${encodeURIComponent(t)}`, `${origin}/?s=${encodeURIComponent(t)}`);
  }
  return [...new Set(out)].slice(0, 4);
}

/** Words from the link and page title worth searching the site for (e.g. /videos/cape-town-road-trip → "cape town road trip"). */
function searchTerms(pageUrl: string, html: string): string[] {
  const u = new URL(pageUrl);
  const fromPath = u.pathname.split('/').filter((x) => x.length > 2 && !/^\d+$/.test(x) && !/^(videos?|watch|tag|tags|category|categories|search|page|c|v)$/i.test(x)).pop()?.replace(/[-_+]+/g, ' ').replace(/\.\w+$/, '');
  const q = u.searchParams.get('q') || u.searchParams.get('s') || u.searchParams.get('search');
  const title = readMeta(html).first('og:title') || readMeta(html).title;
  const short = title.split(/\s[-|–—]\s/)[0].split(' ').slice(0, 4).join(' ');
  return [...new Set([q, fromPath, short].filter((x): x is string => !!x && x.length > 2))].slice(0, 2);
}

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

/** Captions or a transcript for the video, as plain text (WebVTT / SRT / JSON-LD transcript). */
async function captionsOf(html: string, pageUrl: string): Promise<string> {
  for (const o of readJsonLd(html)) if (typeof o.transcript === 'string' && o.transcript.length > 40) return decode(o.transcript).slice(0, 6000);
  const track = [...html.matchAll(/<track\b[^>]*>/gi)].map((m) => attrs(m[0])).find((a) => a.src && /captions|subtitles/i.test(a.kind || 'subtitles'));
  const src = track?.src || /["'](https?:[^"']+\.(?:vtt|srt))["']/i.exec(html)?.[1];
  if (!src) return '';
  try {
    const raw = (await fetchPage(abs(src, pageUrl), { anyText: true })).html;
    return decode(raw.replace(/^WEBVTT.*$/m, '').replace(/^\d+\s*$/gm, '').replace(/[\d:.,]+\s*-->\s*[\d:.,]+.*$/gm, '').replace(/<[^>]+>/g, ' ')).slice(0, 6000);
  } catch {
    return '';
  }
}

/** The readable part of a video page: its main heading and paragraphs, without menus, scripts or footers. */
function mainText(html: string): string {
  const body = html.replace(/<(script|style|nav|header|footer|aside|form|noscript)\b[\s\S]*?<\/\1>/gi, ' ');
  const main = /<(main|article)\b[\s\S]*?<\/\1>/i.exec(body)?.[0] || body;
  const parts = [...main.matchAll(/<(h1|h2|p|li|dd)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => strip(m[2])).filter((t) => t.length > 20);
  return parts.join(' ').slice(0, 2500);
}

/** People listed under "Starring", "Cast", "Actors", "Models", "Pornstars", "Artists" and similar labels. */
function castOf(html: string): string[] {
  const out: string[] = [];
  const LABEL = /(?:starring|cast|actors?|actress(?:es)?|performers?|models?|pornstars?|artists?|featuring|with)\b/i;
  for (const m of html.matchAll(/<(?:div|span|p|li|dt|section|ul)\b([^>]*)>([\s\S]{0,2500}?)<\/(?:div|span|p|li|dt|section|ul)>/gi)) {
    const head = `${m[1]} ${strip(m[2]).slice(0, 30)}`;
    if (!LABEL.test(head)) continue;
    for (const a of m[2].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
      const n = strip(a[1]);
      if (n.length > 2 && n.length < 40 && /^[\p{L}][\p{L} .'-]+$/u.test(n) && n.split(' ').length <= 4) out.push(n);
    }
    if (out.length >= 8) break;
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (/^(?:video:actor|og:video:actor|actor)$/i.test(a.property || a.name || '') && a.content && !/^https?:/.test(a.content)) out.push(a.content);
  }
  return [...new Set(out)].slice(0, 10);
}

/**
 * The tags, categories and performers a video page links to (tube sites list them as links like /tags/…,
 * /categories/…, /pornstars/…). Links inside menus, headers, footers and sidebars are skipped: those list every
 * category on the site, not this video's.
 */
export function linkedLabelsOf(html: string, pageUrl: string): { tags: string[]; genres: string[]; people: string[] } {
  const tags: string[] = [], genres: string[] = [], people: string[] = [];
  let host = '';
  try { host = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { /* relative only */ }
  // Remove the site-wide parts of the page first.
  const body = html
    .replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(div|ul|section)\b[^>]*(?:class|id)=["'][^"']*\b(?:nav|navbar|menu|header|footer|sidebar|dropdown|top-?bar|main-?menu|mega)\b[^"']*["'][^>]*>[\s\S]*?<\/\1>/gi, ' ');
  for (const m of body.matchAll(/<a\b([^>]*)>([\s\S]{1,200}?)<\/a>/gi)) {
    const href = /href=["']([^"']+)["']/i.exec(m[1])?.[1];
    if (!href) continue;
    let path = '';
    try { const u = new URL(decode(href), pageUrl); if (host && u.hostname.replace(/^www\./, '') !== host) continue; path = u.pathname.toLowerCase(); } catch { continue; }
    const text = strip(m[2]).replace(/\s+/g, ' ').replace(/^#/, '').trim();
    if (text.length < 2 || text.length > 40 || /^(more|all|see all|view all|\+\d+|\d+)$/i.test(text)) continue;
    if (/\/(pornstars?|models?|stars?|actors?|actress(?:es)?|performers?|celebrit(?:y|ies)|cast|girls?)\/[^/]+/.test(path)) people.push(text);
    else if (/\/(categories|category|cat|genres?|niches?)\/[^/]+/.test(path)) genres.push(text);
    else if (/\/(tags?|keywords?|topics?|search\/tags?)\/[^/]+/.test(path) || /[?&](tag|keyword)=/.test(path)) tags.push(text);
  }
  const uniq = (a: string[], n: number) => [...new Set(a.map((x) => decode(x)))].slice(0, n);
  // Still dozens of category links: probably a list of all categories somewhere in the page; ignore them.
  return { tags: uniq(tags, 25), genres: genres.length > 12 ? [] : uniq(genres, 8), people: people.length > 15 ? [] : uniq(people, 10) };
}

/** Breadcrumb trail names (Home › Music › …), a good hint of the site's own category. */
function breadcrumbsOf(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (n: any) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { if ([].concat(n['@type'] || []).includes('BreadcrumbList' as never)) for (const it of n.itemListElement || []) { const nm = it?.name || it?.item?.name; if (typeof nm === 'string') out.push(nm); } Object.values(n).forEach(walk); } };
      walk(JSON.parse(m[1]));
    } catch { /* ignore */ }
  }
  return [...new Set(out.map((x) => decode(x)).filter((x) => x.length > 1 && x.length < 40 && !/^home$/i.test(x)))].slice(0, -1).slice(0, 4);
}

// --- Everything else a video page says about the video ---

/** "1.2M" → 1200000, "12,345" → 12345. */
function countOf(raw: string): number | undefined {
  const m = /^([\d][\d,. ]*)\s*([kmb])?$/i.exec(String(raw).trim());
  if (!m) return undefined;
  let n = Number(m[1].replace(/[, ]/g, '').replace(/\.(?=\d{3}\b)/g, ''));
  if (!isFinite(n)) return undefined;
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase() as 'k' | 'm' | 'b'] || 1;
  n = Math.round(n * mult);
  return n > 0 && n < 1e11 ? n : undefined;
}
/** A count from schema.org interaction statistics, for one kind of action (WatchAction, LikeAction). */
function interactions(o: any, kind: string): number | undefined {
  for (const s of ([] as any[]).concat(o?.interactionStatistic ?? [])) {
    const t = asText(s?.interactionType?.['@type'] ?? s?.interactionType);
    if (new RegExp(kind, 'i').test(t)) { const n = Number(s.userInteractionCount); if (n > 0) return Math.round(n); }
  }
  const legacy = /UserPlays:(\d+)/i.exec(String(o?.interactionCount || ''));
  return kind === 'Watch' && legacy ? Number(legacy[1]) : undefined;
}
const dateOf = (v: unknown) => { const t = Date.parse(asText(v)); return isFinite(t) && t > 0 && t < Date.now() + 86400000 ? new Date(t).toISOString() : undefined; };
/** Pictures that are not photos of the video: logos, icons, avatars, sprites, tracking pixels. */
const NOT_A_PHOTO = /(?:logo|favicon|icon|avatar|sprite|placeholder|blank|pixel|spacer|loading|lazy|badge|flag|emoji)[^/]*$|\.svg(?:\?|$)|\.gif(?:\?|$)|\/vtt\/|storyboard/i;

/**
 * Reads everything else a video's page says about it: every picture of it (structured data, preview tags,
 * the player's poster, image links), when it was published, views, likes and rating on that site, the
 * quality (4K, 1080p…) and the studio or channel.
 */
export function pageDetails(html: string, pageUrl: string): Pick<ScrapedVideo, 'thumbnails' | 'uploadDate' | 'sourceViews' | 'sourceRating' | 'quality' | 'studio'> {
  const out: ReturnType<typeof pageDetails> = {};
  const { meta, first } = readMeta(html);
  const pics: string[] = [];
  const add = (u: unknown) => { const x = abs(decode(asText(u)), pageUrl); if (x && /^https?:/i.test(x) && !NOT_A_PHOTO.test(x)) pics.push(x); };
  const objects = readJsonLd(html);
  const o = objects[0];
  if (o) {
    for (const k of ['thumbnailUrl', 'thumbnail', 'image']) for (const x of ([] as unknown[]).concat(o[k] ?? [])) add(x);
    out.uploadDate = dateOf(o.uploadDate || o.datePublished || o.dateCreated);
    out.sourceViews = interactions(o, 'Watch');
    const r = o.aggregateRating;
    if (r) {
      const v = Number(r.ratingValue), best = Number(r.bestRating) || (Number(r.ratingValue) > 5 ? 100 : 5);
      if (v > 0 && best > 0) out.sourceRating = Math.max(1, Math.min(100, Math.round((v / best) * 100)));
    }
    if (!out.sourceRating) {
      const likes = interactions(o, 'Like'), dislikes = interactions(o, 'Dislike');
      if (likes && dislikes !== undefined && likes + dislikes > 10) out.sourceRating = Math.round((likes / (likes + dislikes)) * 100);
    }
    const h = Number(o.height?.value ?? o.height), q = asText(o.videoQuality);
    out.quality = cleanQuality(q) || (h >= 2160 ? '4K' : h >= 1440 ? '1440p' : h >= 1080 ? '1080p' : h >= 720 ? '720p' : undefined);
    const studio = asText(o.productionCompany?.name ?? o.productionCompany) || asText(o.sourceOrganization?.name);
    if (studio) out.studio = decode(studio).slice(0, 80);
  }
  for (const k of ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'thumbnailurl', 'image']) for (const x of meta.get(k) || []) add(x);
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) { const a = attrs(m[0]); if (/\bimage_src\b/i.test(a.rel || '') && a.href) add(a.href); }
  for (const m of html.matchAll(/<video\b[^>]*>/gi)) { const a = attrs(m[0]); add(a.poster || a['data-poster']); }
  for (const m of html.matchAll(/\bdata-(?:poster|preview|thumb(?:nail)?|image)=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/gi)) add(m[1]);
  out.thumbnails = [...new Set(pics)].slice(0, 12);
  out.uploadDate ||= dateOf(first('og:video:release_date', 'video:release_date', 'article:published_time', 'uploaddate', 'datepublished', 'date'));
  if (!out.quality) {
    const h = Number(first('og:video:height', 'video:height'));
    out.quality = h >= 2160 ? '4K' : h >= 1080 ? '1080p' : h >= 720 ? '720p' : undefined;
  }
  // The page itself: "1.2M views", "92%" ratings, quality badges, studio/channel links.
  const body = html.replace(/<(script|style|nav|header|footer|aside|noscript)\b[\s\S]*?<\/\1>/gi, ' ');
  if (!out.sourceViews) {
    const v = /([\d][\d,. ]{0,12}\s*[kmb]?)\s*(?:<[^>]+>\s*)*(?:views|plays|watched)\b/i.exec(body);
    if (v) out.sourceViews = countOf(v[1]);
  }
  if (!out.sourceRating) {
    const r = /class=["'][^"']*\b(?:rating|percent|votes?|likes?)[^"']*["'][^>]*>\s*(?:<[^>]+>\s*)*(\d{1,3})\s*%/i.exec(body);
    if (r && Number(r[1]) > 0 && Number(r[1]) <= 100) out.sourceRating = Number(r[1]);
  }
  if (!out.quality) {
    const q = /class=["'][^"']*\b(?:hd|quality|resolution|video-?hd|is-?hd)\b[^"']*["'][^>]*>\s*([^<]{1,12})</i.exec(body);
    out.quality = cleanQuality(q?.[1]) || cleanQuality(/\b(4k|2160p|1080p|720p)\b/i.exec(first('og:title') || '')?.[1]);
  }
  if (!out.studio) {
    let host = '';
    try { host = new URL(pageUrl).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    for (const m of body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{1,120}?)<\/a>/gi)) {
      let path = '';
      try { const u = new URL(decode(m[1]), pageUrl); if (host && u.hostname.replace(/^www\./, '') !== host) continue; path = u.pathname.toLowerCase(); } catch { continue; }
      const text = strip(m[2]).trim();
      if (/^\/(?:channels?|studios?|sites?|networks?|brands?|producers?|paysites?)\/[^/]+/.test(path) && text.length > 1 && text.length < 50) { out.studio = decode(text); break; }
    }
  }
  for (const k of Object.keys(out) as (keyof typeof out)[]) if (out[k] === undefined || (Array.isArray(out[k]) && !(out[k] as unknown[]).length)) delete out[k];
  return out;
}

/** Copies what a page said onto a found video, keeping anything already known. */
function mergeDetails(v: ScrapedVideo, d: ReturnType<typeof pageDetails>) {
  if (d.thumbnails?.length) v.thumbnails = [...new Set([...(v.thumbnails || []), ...d.thumbnails])].filter((u) => u !== v.thumbnail).slice(0, 12);
  v.uploadDate ||= d.uploadDate;
  v.sourceViews ||= d.sourceViews;
  v.sourceRating ||= d.sourceRating;
  v.quality ||= d.quality;
  v.studio ||= d.studio;
}

/** Opens each video's own page (on the same site) for its description, tags, people, captions and best picture. */
async function openEach(list: ScrapedVideo[], max: number, deadline: number) {
  const todo = list.filter((v) => !knownVideo(v.link) && !/\.(mp4|webm|m3u8|mov)(\?|$)/i.test(v.link)).slice(0, max);
  await pool(todo, 5, async (v) => {
    if (Date.now() > deadline) return;
    try {
      const page = await fetchPage(v.link, { browserLike: true });
      const found = extractVideos(page.html, page.finalUrl);
      const d = found.videos[0];
      const { first, meta } = readMeta(page.html);
      const looksLikeVideo = found.source === 'json-ld' || !!first('og:video', 'og:video:url', 'twitter:player') || /video/i.test(first('og:type')) || /<video\b|<iframe\b[^>]*(youtube|vimeo|dailymotion|player)/i.test(page.html);
      if (d) {
        if (!v.title || v.title.length < 4) v.title = d.title;
        // The video page's own preview picture is usually the full-size one; list pages use small copies.
        if (d.thumbnail && (!v.thumbnail || Number(first('og:image:width')) >= 640 || /-\d{2,3}x\d{2,3}\.|[?&]w=\d{2,3}\b|small|thumb_?s|\/s\//i.test(v.thumbnail))) v.thumbnail = d.thumbnail;
        v.description ||= d.description;
        v.duration ||= d.duration;
        v.creator ||= d.creator;
        if (d.tags?.length) v.tags = [...new Set([...(v.tags || []), ...d.tags])].slice(0, 25);
        if (d.people?.length) v.people = [...new Set([...(v.people || []), ...d.people])];
        if (d.genres?.length) v.genres = [...new Set([...(v.genres || []), ...d.genres])];
        if (d.title && (d.duration || looksLikeVideo)) v.maybe = false; // the page really describes a video
      }
      const kw = first('keywords');
      const extra = [...(meta.get('article:tag') || []), ...(meta.get('video:tag') || []), ...(kw ? kw.split(',') : [])].map((x) => x.trim()).filter(Boolean);
      if (extra.length) v.tags = [...new Set([...(v.tags || []), ...extra])].slice(0, 25);
      // The tags, categories and performers the page links to.
      const linked = linkedLabelsOf(page.html, page.finalUrl);
      if (linked.tags.length) v.tags = [...new Set([...(v.tags || []), ...linked.tags])].slice(0, 30);
      if (linked.people.length) v.people = [...new Set([...(v.people || []), ...linked.people])].slice(0, 10);
      const section = [...(meta.get('article:section') || []), ...(meta.get('category') || []), ...breadcrumbsOf(page.html), ...linked.genres];
      if (section.length) v.genres = [...new Set([...(v.genres || []), ...section])].slice(0, 10);
      const cast = castOf(page.html);
      if (cast.length) v.people = [...new Set([...(v.people || []), ...cast])].slice(0, 10);
      if (!v.creator && v.people?.length) v.creator = v.people[0];
      mergeDetails(v, pageDetails(page.html, page.finalUrl));
      const said = await captionsOf(page.html, page.finalUrl);
      v.text = (said || mainText(page.html)).slice(0, 4000) || undefined;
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
 * It keeps trying different ways until it has real videos:
 *   the page itself (several browser identities) → its "Next" pages → its RSS/Atom feeds → a real browser
 *   (for pages built with JavaScript) → the site's video sitemap → the site's video/listing pages →
 *   the site's own search, with words from the link → finally the page itself as one item.
 * It only comes back empty when the site can't be reached at all.
 */
export async function scanUrl(input: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const url = input.trim();
  const maxPages = Math.max(1, Math.min(20, opts.pages ?? 1));
  const deadline = Date.now() + 110_000;
  const via = new Set<string>();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) throw new Error('Only http and https links can be fetched');
    const start = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    new URL(start);
    const all = new Map<string, ScrapedVideo>();
    const add = (list: ScrapedVideo[], how: string) => {
      let n = 0;
      for (const v of list) {
        if (!v.link) continue;
        const k = noHash(v.link).replace(/\/$/, '');
        const had = all.get(k);
        if (!had) { all.set(k, v); n++; }
        else if (had.maybe && !v.maybe) { all.set(k, { ...had, ...v, title: had.title || v.title }); }
      }
      if (n) via.add(how);
      return n;
    };
    const real = () => [...all.values()].filter((v) => !v.maybe).length;
    const enough = () => real() >= 3;
    const pages: string[] = [];
    let first: { finalUrl: string; html: string } | null = null;
    // 1. The page and its "Next" pages
    let next = start;
    while (next && pages.length < maxPages && Date.now() < deadline) {
      let page: { finalUrl: string; html: string };
      try { page = pages.length ? await fetchPage(next, { browserLike: true }) : await fetchPageAny(next); } catch (e) { if (!pages.length) throw e; break; }
      if (pages.includes(page.finalUrl)) break;
      pages.push(page.finalUrl);
      first ||= page;
      const added = add(scanPage(page.html, page.finalUrl), 'page');
      if (pages.length > 1 && !added) break;
      next = nextPageOf(page.html, page.finalUrl);
      if (next && pages.length < maxPages) await new Promise((r) => setTimeout(r, 250));
    }
    const base = first?.finalUrl || start;
    const html = first?.html || '';
    // 2. The page may be a single video
    if (real() < 1) {
      const single = extractVideos(html, base).videos.filter((v) => v.thumbnail || v.duration);
      if (single.length && (readJsonLd(html).length || /video/i.test(readMeta(html).first('og:type', 'og:video', 'twitter:player')))) add(single, 'page');
    }
    // 3. Feeds
    if (!enough() && Date.now() < deadline) add(await fromFeeds(html, base).catch(() => []), 'feed');
    // 4. A real browser, for pages built with JavaScript
    if (!enough() && opts.browser !== false && Date.now() < deadline) {
      const r = await renderInBrowser(base);
      if (r) add(scanPage(r.html, r.finalUrl), 'browser');
    }
    // 5. The site's video sitemap
    if (!enough() && Date.now() < deadline) add(await fromSitemaps(base).catch(() => []), 'sitemap');
    // 6. The site's video and listing pages (Videos, Latest, a category…)
    if (!enough() && Date.now() < deadline) {
      for (const u of listingLinks(html, base, 6)) {
        if (enough() || Date.now() > deadline - 30_000) break;
        try { const pg = await fetchPage(u, { browserLike: true }); add(scanPage(pg.html, pg.finalUrl), 'site pages'); } catch { /* next */ }
      }
    }
    // 7. The site's own search, with words from the link and title
    if (!enough() && html && Date.now() < deadline) {
      for (const u of siteSearchUrls(html, base, searchTerms(base, html))) {
        if (enough() || Date.now() > deadline - 30_000) break;
        try { const pg = await fetchPage(u, { browserLike: true }); add(scanPage(pg.html, pg.finalUrl), 'site search'); } catch { /* next */ }
      }
    }
    // 8. Known video sites (YouTube, Vimeo…) answer oEmbed even when their page can't be read
    if (!all.size) {
      const single = await scrapeUrl(start);
      // A page that only has a title and picture may not be a video: let the person decide.
      if (single.ok) add(single.videos.map((v) => ({ ...v, maybe: !knownVideo(v.link) && !v.duration && single.source !== 'json-ld' })), single.source === 'oembed' ? 'oembed' : 'page');
    }
    // 9. Last resort: the page itself, so a working link always gives something to check
    if (!all.size && first) {
      const v = extractVideos(html, base).videos[0] || { title: readMeta(html).title, link: base };
      if (v.title) add([{ ...v, link: base, maybe: true }], 'page');
    }
    let videos = [...all.values()];
    if (!videos.length) return { url, ok: false, error: 'The page opened, but it has no videos, links or title to read. If it needs a login, try a link to one video instead.' };
    videos = videos.slice(0, 500);
    if (opts.details !== false) await openEach(videos, 60, deadline - 10_000);
    videos = await enrich(videos);
    await bestThumbs(videos);
    for (const v of videos) {
      if (!v.title) v.title = decodeURIComponent(v.link.split(/[?#]/)[0].split('/').filter(Boolean).pop() || 'Video').replace(/[-_]+/g, ' ').replace(/\.(mp4|webm|m3u8|mov|html?|php)$/i, '').replace(/^\d+\s+/, '');
      v.title = v.title.replace(/\s+[-|–—]\s+[^-|–—]{2,40}$/, (m) => (v.title.length > 30 ? '' : m)).trim(); // drop " | Site name"
    }
    // Real videos first, then "maybe" items; within each, the ones with the most details first.
    const richness = (v: ScrapedVideo) => Number(!!v.thumbnail) + Number(!!v.duration) + Number(!!v.description) + Number(!!v.tags?.length);
    videos.sort((a, b) => Number(!!a.maybe) - Number(!!b.maybe) || richness(b) - richness(a));
    return { url, ok: true, source: 'html', videos, pages, via: [...via] };
  } catch (e: any) {
    const dead = isDeadError(e);
    const msg = e?.name === 'TimeoutError' ? 'The website took too long to answer (tried several ways)'
      : e?.code === 'ERR_INVALID_URL' ? "That isn't a valid web address"
      : dead ? `${e?.message || 'Could not reach that website'}. The link looks dead.`
      : `${e?.message || 'Could not fetch that page'} (tried as a browser, a phone and without www)`;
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
    try { page = await fetchPageAny(start); } catch (e) { pageError = e; }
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
    videos = videos.slice(0, 200);
    // One video's page: add the tags, categories and performers it links to, and its breadcrumb trail.
    if (page && videos.length === 1) {
      const v = videos[0];
      const linked = linkedLabelsOf(page.html, page.finalUrl);
      v.tags = [...new Set([...(v.tags || []), ...linked.tags])].slice(0, 30);
      v.people = [...new Set([...(v.people || []), ...linked.people, ...castOf(page.html)])].slice(0, 10);
      v.genres = [...new Set([...(v.genres || []), ...breadcrumbsOf(page.html), ...linked.genres])].slice(0, 10);
      mergeDetails(v, pageDetails(page.html, page.finalUrl));
    }
    await bestThumbs(videos, 10);
    return { url, ok: true, source, videos };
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
