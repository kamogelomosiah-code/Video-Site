/**
 * AI help for HD thumbnails.
 *  - aiReady(): whether an OpenRouter key is set (the same key as "Clean up metadata with AI").
 *  - aiPickPicture(video, options, current): shows a vision model the video's details, its current picture and a
 *    few HD candidates, and asks which candidate is the best thumbnail for that video (or none of them).
 *
 * The model only chooses. Pictures still come from the HD search in thumbs.ts, so every picture it can pick is
 * already HD and already checked to load. If the AI isn't set up, refuses or fails, the caller falls back to the
 * word-matching pick.
 */
import { config } from './config';
import { assertPublic, BROWSER_UA } from './scrape';

export const aiReady = () => !!config.openRouterApiKey;

export interface AiOption { url: string; preview?: string; title: string; w: number; h: number }
export interface AiChoice {
  /** Index into the options, or null when none of them fits the video. */
  pick: number | null;
  /** One short sentence from the model on why. */
  reason: string;
}

const MAX_IMAGE_BYTES = 1_500_000;

/**
 * Downloads a picture and returns it as a data: URL, so the model sees it even when the image host blocks
 * hotlinking. Smaller copies are preferred (they're enough to judge and cost less). Null if it doesn't load.
 */
async function asDataUrl(url?: string): Promise<string | null> {
  if (!url) return null;
  try {
    const u = new URL(url.replace(/^\/\//, 'https://'));
    await assertPublic(u);
    const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': BROWSER_UA, Referer: `${u.origin}/` } });
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!r.ok || !r.body || !/^image\/(jpeg|png|webp|gif)$/i.test(type)) return null;
    const chunks: Buffer[] = [];
    let got = 0;
    const reader = r.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (got > MAX_IMAGE_BYTES) { reader.cancel().catch(() => {}); return null; }
      chunks.push(Buffer.from(value));
    }
    return `data:${type};base64,${Buffer.concat(chunks).toString('base64')}`;
  } catch { return null; }
}

const SYSTEM = [
  'You choose thumbnails for an adult video directory. All content must involve adults only.',
  'You get a video\'s details, sometimes its current thumbnail (a frame from the real video, which may be small or blurry), and numbered candidate pictures.',
  'Pick the candidate that is most likely from the same video or scene (same people, setting, outfits) and that works best as a thumbnail: sharp, well lit, people clearly visible, wide rather than tall, no big text, logos or watermarks.',
  'Never pick a picture in which anyone could look under 18. If a candidate could, treat it as unusable.',
  'If no candidate plausibly matches the video, answer with pick null rather than guessing.',
  'Return only a JSON object: {"pick": <candidate number or null>, "reason": "<one short sentence>"}.',
].join(' ');

/**
 * Asks the AI which option is the best thumbnail for the video. Throws when the AI isn't set up or doesn't give a
 * usable answer, so the caller can fall back to the word-matching pick.
 */
export async function aiPickPicture(v: any, options: AiOption[], current?: string): Promise<AiChoice> {
  if (!aiReady()) throw new Error('AI is not set up. Set OPENROUTER_API_KEY on the server.');
  if (!options.length) return { pick: null, reason: 'No candidates to choose from.' };
  const [cur, ...imgs] = await Promise.all([asDataUrl(current), ...options.map((o) => asDataUrl(o.preview || o.url).then((d) => d || (o.preview ? asDataUrl(o.url) : null)))]);
  // Only pictures the model can actually see are offered; numbers map back to the original options.
  const shown = options.map((o, i) => ({ o, i, img: imgs[i] })).filter((x) => x.img);
  if (!shown.length) throw new Error('None of the candidate pictures could be loaded for the AI.');
  const details = {
    title: String(v.title || '').slice(0, 200),
    tags: (v.tags || []).slice(0, 20),
    category: String(v.category || ''),
    description: String(v.description || '').slice(0, 500),
  };
  const content: any[] = [{ type: 'text', text: `Video: ${JSON.stringify(details)}` }];
  if (cur) content.push({ type: 'text', text: 'Current thumbnail (reference only, not a candidate):' }, { type: 'image_url', image_url: { url: cur, detail: 'low' } });
  shown.forEach((x, n) => content.push(
    { type: 'text', text: `Candidate ${n + 1}: ${x.o.w} × ${x.o.h}, gallery title "${String(x.o.title || '').slice(0, 150)}"` },
    { type: 'image_url', image_url: { url: x.img, detail: 'low' } },
  ));

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.openRouterApiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': config.publicUrl || 'http://localhost',
      'X-Title': 'Afroflix thumbnail picker',
    },
    body: JSON.stringify({
      model: config.openRouterVisionModel,
      temperature: 0,
      max_tokens: 200,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }],
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(`The AI provider answered HTTP ${response.status}`);
  const data: any = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  const json = /\{[\s\S]*\}/.exec(typeof text === 'string' ? text : '')?.[0];
  if (!json) throw new Error('The AI gave no usable answer');
  const answer = JSON.parse(json);
  const reason = String(answer.reason || '').trim().slice(0, 200);
  if (answer.pick === null || answer.pick === 'null' || answer.pick === 0) return { pick: null, reason: reason || 'None of the pictures matched the video.' };
  const n = Number(answer.pick);
  if (!Number.isInteger(n) || n < 1 || n > shown.length) throw new Error('The AI picked a picture that was not offered');
  return { pick: shown[n - 1].i, reason };
}
