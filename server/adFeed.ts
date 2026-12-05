/**
 * Ads from your other websites (partner feeds).
 *
 * An ad of type "feed" points at a JSON address on another site. Each time its space is shown, one item from
 * that feed is used. The feed is read on the server (cached for 10 minutes), so any API key stays private.
 *
 * Accepted shapes: a list, or an object holding the list under ads / items / data / results / creatives / banners
 * (or under your own path, e.g. "data.campaigns"). For each item we look for:
 *   picture: image, imageUrl, image_url, img, banner, bannerUrl, creative, thumbnail, picture
 *   link:    url, link, href, clickUrl, click_url, targetUrl, landingPage, landing_url
 *   title:   title, name, headline, alt
 *   html:    html, snippet (used when there's no picture)
 */
import { fetchJsonSafe } from './scrape';

export interface FeedAd { imageUrl?: string; targetUrl?: string; title?: string; html?: string }
export interface FeedConfig { feedUrl?: string; feedPath?: string; feedKeyHeader?: string; feedKey?: string }

const cache = new Map<string, { at: number; items: FeedAd[]; error?: string }>();
const TTL = 10 * 60 * 1000;

const first = (o: any, keys: string[]) => {
  for (const k of keys) {
    const v = o?.[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (v && typeof v === 'object' && typeof v.url === 'string') return v.url;
  }
  return '';
};
const httpsOnly = (u: string) => (/^https?:\/\//i.test(u) ? u : '');

function listIn(data: any, path?: string): any[] {
  if (path) {
    const v = path.split('.').filter(Boolean).reduce((o, k) => (o == null ? o : o[k]), data);
    return Array.isArray(v) ? v : [];
  }
  if (Array.isArray(data)) return data;
  for (const k of ['ads', 'items', 'data', 'results', 'creatives', 'banners', 'campaigns', 'offers']) {
    if (Array.isArray(data?.[k])) return data[k];
    if (data?.[k] && typeof data[k] === 'object') { const inner = listIn(data[k]); if (inner.length) return inner; }
  }
  return [];
}

export function normaliseFeed(data: any, path?: string): FeedAd[] {
  return listIn(data, path)
    .map((o): FeedAd => ({
      imageUrl: httpsOnly(first(o, ['image', 'imageUrl', 'image_url', 'img', 'banner', 'bannerUrl', 'banner_url', 'creative', 'creativeUrl', 'thumbnail', 'picture'])),
      targetUrl: httpsOnly(first(o, ['url', 'link', 'href', 'clickUrl', 'click_url', 'targetUrl', 'target_url', 'landingPage', 'landing_url'])),
      title: first(o, ['title', 'name', 'headline', 'alt']).slice(0, 120),
      html: first(o, ['html', 'snippet']).slice(0, 20000),
    }))
    .filter((a) => a.imageUrl || a.html)
    .slice(0, 200);
}

export async function readFeed(cfg: FeedConfig, opts: { fresh?: boolean } = {}): Promise<FeedAd[]> {
  if (!cfg.feedUrl) throw new Error('Add the feed address');
  const key = JSON.stringify([cfg.feedUrl, cfg.feedPath, cfg.feedKeyHeader, cfg.feedKey]);
  const hit = cache.get(key);
  if (!opts.fresh && hit && Date.now() - hit.at < TTL) {
    if (hit.error) throw new Error(hit.error);
    return hit.items;
  }
  const headers: Record<string, string> = {};
  if (cfg.feedKey) {
    const name = (cfg.feedKeyHeader || 'Authorization').trim();
    headers[name] = name.toLowerCase() === 'authorization' && !/^(bearer|basic|token)\s/i.test(cfg.feedKey) ? `Bearer ${cfg.feedKey}` : cfg.feedKey;
  }
  try {
    const items = normaliseFeed(await fetchJsonSafe(cfg.feedUrl, headers), cfg.feedPath);
    if (!items.length) throw new Error('The feed answered, but no ads with a picture (or HTML) were found in it');
    cache.set(key, { at: Date.now(), items });
    return items;
  } catch (e: any) {
    // Remember failures for a minute, so a broken partner site doesn't slow every page.
    cache.set(key, { at: Date.now() - TTL + 60_000, items: [], error: e.message });
    throw e;
  }
}
