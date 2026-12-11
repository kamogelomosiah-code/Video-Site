/**
 * Choosing a video's thumbnail: gathers every picture we can find for it (its current and original
 * picture, the pictures on its own page, ones saved when it was added, and matching pornpics.com photos),
 * measures them, ranks them, and can ask an AI model that looks at pictures to pick the best one.
 *
 * Ranking without AI: pictures from the video's own page are certainly of this video; sharp (HD) and
 * wide pictures fill a 16:9 card best; pornpics photos count by how well their description matches the
 * video's names, title and tags.
 */
import { config } from './config';
import { linkOf } from './videos';
import { assertPublic, BROWSER_UA, extractVideos, fetchPageAny, pageDetails } from './scrape';
import { HD_WIDTH, matchScore, measure, searchPornpics, searchWordsFor } from './thumbs';

export type CandidateSource = 'current' | 'original' | 'page' | 'saved' | 'pornpics';
export interface Candidate {
  url: string;
  /** A smaller copy for showing in the grid (pornpics offers one). */
  preview?: string;
  source: CandidateSource;
  /** What the picture is described as (pornpics gallery name). */
  title?: string;
  w?: number;
  h?: number;
  score: number;
  reasons: string[];
}

const SOURCE_LABEL: Record<CandidateSource, string> = {
  current: 'the picture it has now',
  original: 'its original picture',
  page: "from the video's own page",
  saved: 'found when it was added',
  pornpics: 'pornpics.com',
};

/** A score for one picture, with the reasons in plain words. */
export function rate(c: Omit<Candidate, 'score' | 'reasons'>, match = 0): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  const { w = 0, h = 0 } = c;
  if (w >= HD_WIDTH || h >= 700) { score += 3; reasons.push(`HD (${w} × ${h})`); }
  else if (w >= 640) { score += 1.5; reasons.push(`medium size (${w} × ${h})`); }
  else if (w) { score -= 2; reasons.push(`small (${w} × ${h})`); }
  if (w && h) {
    const r = w / h;
    if (r >= 1.3 && r <= 2.1) { score += 2; reasons.push('wide: fills the card'); }
    else if (r >= 1) score += 0.5;
    else { score -= 1; reasons.push('tall: the card shows its middle part'); }
  }
  if (c.source === 'page' || c.source === 'current' || c.source === 'original' || c.source === 'saved') { score += 2.5; reasons.push(SOURCE_LABEL[c.source]); }
  if (c.source === 'pornpics') {
    if (match > 0) { score += Math.min(4, match * 0.6); reasons.push(`matches “${(c.title || '').slice(0, 60)}”`); }
    else reasons.push('pornpics.com (loose match)');
  }
  return { score: Math.round(score * 10) / 10, reasons };
}

async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) await fn(items[next++]); }));
}

/** Every picture worth considering for a video, best first. `q` searches pornpics.com with other words. */
export async function thumbCandidates(doc: any, opts: { q?: string; page?: boolean; pornpics?: boolean } = {}): Promise<{ q: string; candidates: Candidate[] }> {
  const q = (opts.q || searchWordsFor(doc)).trim();
  const raw: Array<Omit<Candidate, 'score' | 'reasons'> & { match?: number }> = [];
  const seen = new Set<string>();
  const add = (url: string | undefined, source: CandidateSource, extra: Partial<Candidate> & { match?: number } = {}) => {
    if (!url || seen.has(url) || !/^(https?:)?\/\/|^\/api\/files\//.test(url)) return;
    seen.add(url);
    raw.push({ url, source, ...extra });
  };
  add(doc.thumbnailUrl, 'current', { w: doc.thumbW || undefined, h: doc.thumbH || undefined });
  add(doc.thumbOriginal, 'original');
  for (const u of doc.thumbCandidates || []) add(u, 'saved');

  const link = linkOf(doc);
  const jobs: Promise<void>[] = [];
  // The video's own page: its preview picture, the pictures in its structured data and the player's poster.
  if (opts.page !== false && /^https?:\/\//.test(link)) {
    jobs.push((async () => {
      try {
        const page = await fetchPageAny(link);
        const main = extractVideos(page.html, page.finalUrl).videos[0]?.thumbnail;
        add(main, 'page');
        for (const u of pageDetails(page.html, page.finalUrl).thumbnails || []) add(u, 'page');
      } catch { /* the page may be down or blocked: the other pictures still count */ }
    })());
  }
  if (opts.pornpics !== false && q) {
    jobs.push((async () => {
      try {
        for (const img of await searchPornpics(q, 16)) {
          // Pornpics' full-size photos are 1280 wide; the search gives the preview's shape.
          const scale = img.w ? 1280 / img.w : 0;
          add(img.url, 'pornpics', { preview: img.preview, title: img.title, w: img.w ? 1280 : undefined, h: img.h && scale ? Math.round(img.h * scale) : undefined, match: matchScore(doc, img.title) });
        }
      } catch { /* search failed */ }
    })());
  }
  await Promise.all(jobs);

  // Measure the pictures whose size we don't know yet (a few at a time; unreachable ones are dropped).
  const unknown = raw.filter((c) => !c.w && !c.url.startsWith('/api/files/'));
  const dead = new Set<string>();
  await pool(unknown, 6, async (c) => {
    const s = await measure(c.url);
    if (s) { c.w = s.w; c.h = s.h; } else if (c.source !== 'current') dead.add(c.url);
  });
  const candidates = raw
    .filter((c) => !dead.has(c.url))
    .map(({ match, ...c }) => ({ ...c, ...rate(c, match) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 30);
  return { q, candidates };
}

// ---------- AI pick ----------

/** Downloads a picture (up to 700 KB) as a data: address, so the AI service doesn't need to reach the image host. */
async function asDataUrl(url: string): Promise<string | null> {
  try {
    const u = new URL(url);
    await assertPublic(u);
    const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': BROWSER_UA, Referer: `${u.origin}/` } });
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 700_000) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch { return null; }
}

export interface AiPick { best: string; ranking: string[]; why: string; model: string }

/**
 * Shows up to 8 pictures to an AI model that can see images and asks which makes the best card picture
 * for this video. Throws with a plain message when AI isn't set up or the model won't judge them
 * (some models refuse adult pictures).
 */
export async function aiPick(doc: any, list: Array<{ url: string; preview?: string }>): Promise<AiPick> {
  if (!config.openRouterApiKey) throw Object.assign(new Error('AI is not set up. Add OPENROUTER_API_KEY on the server to let AI choose pictures.'), { status: 503 });
  const picked = list.slice(0, 8);
  const images = await Promise.all(picked.map((c) => asDataUrl(c.preview || c.url)));
  const usable = picked.map((c, i) => ({ c, img: images[i] })).filter((x): x is { c: { url: string; preview?: string }; img: string } => !!x.img);
  if (usable.length < 2) throw Object.assign(new Error('Not enough pictures could be downloaded for AI to compare.'), { status: 422 });
  const about = { title: doc.title, actors: doc.actors || [], tags: (doc.tags || []).slice(0, 15), category: doc.category || '' };
  const content: any[] = [{ type: 'text', text: `The video: ${JSON.stringify(about)}. ${usable.length} pictures follow, numbered 1 to ${usable.length}.` }];
  usable.forEach((x, i) => content.push({ type: 'text', text: `Picture ${i + 1}:` }, { type: 'image_url', image_url: { url: x.img } }));
  let res: Response;
  try {
    res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.openRouterApiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': config.publicUrl || 'http://localhost',
        'X-Title': 'Video thumbnail picker',
      },
      body: JSON.stringify({
        model: config.openRouterVisionModel,
        temperature: 0,
        max_tokens: 300,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You choose the thumbnail for a video listing on an adults-only (18+) video directory; every performer is an adult. ' +
              'Judge each numbered picture only as the card picture for this video: it shows the people or scene the title describes, it is sharp and well lit, the subject is clear, ' +
              'it still works cropped to a wide 16:9 card, and it has no large text, watermarks, logos or collage grids. ' +
              'Reply with JSON only: {"best": <picture number>, "ranking": [picture numbers, best first], "why": "<one short sentence>"}',
          },
          { role: 'user', content },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (e: any) {
    throw Object.assign(new Error(e?.name === 'TimeoutError' ? 'The AI took too long. Try again.' : 'Could not reach the AI service.'), { status: 504 });
  }
  if (!res.ok) {
    console.warn(`[ai-pick] OpenRouter returned HTTP ${res.status}`);
    throw Object.assign(new Error(res.status === 400 || res.status === 403 ? 'The AI model would not look at these pictures. The list is ranked by size and match instead.' : 'The AI service could not answer. Try again.'), { status: 502 });
  }
  const data: any = await res.json().catch(() => null);
  let answer: any = null;
  try { answer = JSON.parse(String(data?.choices?.[0]?.message?.content || '').replace(/^```(?:json)?|```$/g, '').trim()); } catch { /* below */ }
  const n = Number(answer?.best);
  if (!answer || !Number.isInteger(n) || n < 1 || n > usable.length) {
    throw Object.assign(new Error('The AI model would not judge these pictures. The list is ranked by size and match instead.'), { status: 502 });
  }
  const order = [n, ...(Array.isArray(answer.ranking) ? answer.ranking.map(Number) : [])].filter((x, i, a) => Number.isInteger(x) && x >= 1 && x <= usable.length && a.indexOf(x) === i);
  return {
    best: usable[n - 1].c.url,
    ranking: order.map((x) => usable[x - 1].c.url),
    why: String(answer.why || '').trim().slice(0, 200),
    model: config.openRouterVisionModel,
  };
}
