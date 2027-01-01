import { isBlocked } from './safety';

type ExternalVideo = {
  title: string;
  thumb: string;
  embed: string;
  length: string;
  source: 'Eporner' | 'RedTube';
};

type ExternalSearchResult = {
  videos: ExternalVideo[];
  unavailable: string[];
};

const TTL = 10 * 60 * 1000;
const cache = new Map<string, { time: number; data: unknown }>();
export const EXTERNAL_VIDEO_ORDERS = ['latest', 'most-popular', 'top-rated', 'top-weekly', 'longest'] as const;
export type ExternalVideoOrder = (typeof EXTERNAL_VIDEO_ORDERS)[number];

async function getJSON(url: string): Promise<any> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.time < TTL) return hit.data;
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`API returned ${response.status}`);
  const data: unknown = await response.json();
  if (cache.size > 500) cache.clear();
  cache.set(url, { time: Date.now(), data });
  return data;
}

function secureUrl(value: unknown): string {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
}

function officialEmbed(value: unknown, source: ExternalVideo['source']): string {
  const embed = secureUrl(value);
  if (!embed) return '';
  const host = new URL(embed).hostname.toLowerCase();
  const official = source === 'Eporner'
    ? host === 'eporner.com' || host.endsWith('.eporner.com')
    : host === 'redtube.com' || host.endsWith('.redtube.com');
  return official ? embed : '';
}

async function eporner(q: string, page: number, order: ExternalVideoOrder): Promise<ExternalVideo[]> {
  const params = new URLSearchParams({
    query: q || 'all',
    page: String(page),
    per_page: '24',
    order,
    thumbsize: 'big',
    gay: '0',
    lq: '0',
    format: 'json',
  });
  const data = await getJSON(`https://www.eporner.com/api/v2/video/search/?${params}`);
  if (!Array.isArray(data?.videos)) throw new Error('Invalid Eporner response');
  return data.videos.flatMap((video: any) => {
    const embed = officialEmbed(video?.embed, 'Eporner');
    if (!embed) return [];
    return [{
      title: String(video?.title || ''),
      thumb: secureUrl(video?.default_thumb?.src),
      embed,
      length: String(video?.length_min || ''),
      source: 'Eporner' as const,
    }];
  });
}

async function redtube(q: string, page: number): Promise<ExternalVideo[]> {
  const params = new URLSearchParams({
    data: 'redtube.Videos.searchVideos',
    output: 'json',
    search: q,
    page: String(page),
    thumbsize: 'big',
  });
  const data = await getJSON(`https://api.redtube.com/?${params}`);
  if (!Array.isArray(data?.videos)) throw new Error('Invalid RedTube response');
  return data.videos.flatMap(({ video }: { video?: any }) => {
    const embed = officialEmbed(video?.embed_url, 'RedTube');
    if (!embed) return [];
    return [{
      title: String(video?.title || ''),
      thumb: secureUrl(video?.default_thumb),
      embed,
      length: String(video?.duration || ''),
      source: 'RedTube' as const,
    }];
  });
}

export async function searchExternalVideos(
  q: string,
  page: number,
  order: ExternalVideoOrder,
): Promise<ExternalSearchResult> {
  const results = await Promise.allSettled([
    eporner(q, page, order),
    redtube(q, page),
  ]);
  const videos = results.flatMap((result) => result.status === 'fulfilled' ? result.value : []).filter((video) => !isBlocked(video));
  const unavailable = results.flatMap((result, index) => result.status === 'rejected' ? [index === 0 ? 'Eporner' : 'RedTube'] : []);
  results.forEach((result) => {
    if (result.status === 'rejected') console.warn(`[external videos] ${result.reason?.message || 'API request failed'}`);
  });
  return { videos, unavailable };
}
