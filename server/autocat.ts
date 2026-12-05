/**
 * Automatic categories.
 *
 * Every new video without a category is placed by reading its title, tags, description and the person in it
 * (the creator, or the artist/actor named in the title like "Artist - Song" or "ft. Name"). Three signals add up:
 *  1. Keywords: the category's own name, its tags (Admin → Categories), and a built-in list of common words
 *     (e.g. "highlights", "goal" → Sport; "official video", "remix" → Music).
 *  2. What it has learned: words that are common in videos already in each category.
 *  3. The person: if most of an artist's or actor's videos are in one category, new ones go there too.
 * A video is only placed when one category clearly wins; otherwise it is left for you.
 */
import { db } from './db';
import { foldText } from '../shared/video';

const STOP = new Set('the a an and or of to in on at for with by from is are was be this that it its my your our new full video videos official hd 4k part ep episode vs x de la el en le les und der die das'.split(' '));

/** Common words for typical categories. A category gets them when its name or slug matches a key here. */
const DICTIONARY: Record<string, string[]> = {
  music: ['music', 'song', 'songs', 'official music video', 'official audio', 'lyrics', 'lyric', 'remix', 'feat', 'ft', 'album', 'single', 'live performance', 'concert', 'acoustic', 'cover', 'dj', 'mix', 'amapiano', 'afrobeats', 'hip hop', 'rap', 'gospel', 'jazz', 'kwaito', 'gqom', 'rnb', 'beat', 'freestyle', 'choir'],
  comedy: ['comedy', 'funny', 'prank', 'skit', 'stand up', 'standup', 'jokes', 'joke', 'laugh', 'hilarious', 'parody', 'roast', 'meme', 'sketch', 'comedian'],
  sport: ['sport', 'sports', 'goal', 'goals', 'highlights', 'match', 'football', 'soccer', 'rugby', 'cricket', 'nba', 'basketball', 'tennis', 'boxing', 'ufc', 'mma', 'f1', 'race', 'league', 'cup', 'psl', 'premier league', 'champions league', 'tournament', 'skills', 'training', 'workout', 'fitness'],
  travel: ['travel', 'trip', 'tour', 'vlog', 'explore', 'exploring', 'city', 'beach', 'safari', 'road trip', 'hotel', 'adventure', 'visit', 'journey', 'destination', 'hiking', 'mountain', 'island'],
  news: ['news', 'breaking', 'report', 'update', 'interview', 'press', 'politics', 'election', 'debate', 'analysis', 'headlines'],
  gaming: ['gaming', 'game', 'gameplay', 'walkthrough', 'lets play', 'fortnite', 'minecraft', 'fifa', 'call of duty', 'gta', 'playstation', 'xbox', 'nintendo', 'esports', 'speedrun'],
  food: ['food', 'recipe', 'recipes', 'cooking', 'cook', 'kitchen', 'chef', 'baking', 'braai', 'restaurant', 'eating', 'mukbang', 'street food', 'tasting'],
  education: ['education', 'tutorial', 'how to', 'explained', 'learn', 'lesson', 'course', 'guide', 'tips', 'study', 'lecture', 'science', 'history', 'maths', 'documentary'],
  film: ['film', 'movie', 'movies', 'trailer', 'teaser', 'scene', 'short film', 'cinema', 'series', 'season', 'drama', 'actor', 'actress', 'behind the scenes'],
  kids: ['kids', 'children', 'cartoon', 'nursery', 'animation', 'toys', 'learning for kids'],
  fashion: ['fashion', 'style', 'outfit', 'makeup', 'beauty', 'hair', 'skincare', 'lookbook', 'runway', 'grwm'],
  tech: ['tech', 'technology', 'review', 'unboxing', 'iphone', 'android', 'laptop', 'gadget', 'coding', 'programming', 'ai', 'setup'],
  dance: ['dance', 'dancing', 'choreography', 'dance challenge', 'moves'],
  animals: ['animals', 'animal', 'wildlife', 'pets', 'dog', 'dogs', 'cat', 'cats', 'lion', 'elephant', 'zoo'],
};
const ALIASES: Record<string, string> = { sports: 'sport', movies: 'film', films: 'film', 'film-tv': 'film', entertainment: 'film', learning: 'education', cooking: 'food', games: 'gaming', 'music-videos': 'music', technology: 'tech', 'kids-family': 'kids', pets: 'animals', beauty: 'fashion', funny: 'comedy' };

const words = (s: string) => foldText(s).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));
const phraseIn = (hay: string, phrase: string) => new RegExp(`(^|[^a-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:s|es)?([^a-z0-9]|$)`).test(hay);

/** The artist or actor of a video: its creator, or a name in the title ("Artist - Song", "ft. Name", "starring Name"). */
export function peopleOf(v: { title?: string; creatorName?: string }): string[] {
  const out = new Set<string>();
  const add = (s?: string) => {
    const n = foldText(String(s || '')).replace(/\s+/g, ' ').trim();
    if (n.length >= 2 && n.length <= 40 && n.split(' ').length <= 4) out.add(n);
  };
  add(v.creatorName);
  const t = String(v.title || '');
  const dash = /^\s*([^\-–—|:]{2,40}?)\s+[-–—]\s+\S/.exec(t);
  if (dash) dash[1].split(/\s*(?:,|&| x | and )\s*/i).forEach(add);
  for (const m of t.matchAll(/\b(?:ft\.?|feat\.?|featuring|starring|starr?ing|with|by|prod\.? by|presents)\s+([A-Z][\w'.]*(?:\s+[A-Z][\w'.]*){0,2})/g)) add(m[1]);
  return [...out];
}

interface Model {
  cats: Array<{ slug: string; name: string; keywords: string[] }>;
  learned: Map<string, Map<string, number>>; // category → word → count
  totals: Map<string, number>; // category → number of words
  people: Map<string, Map<string, number>>; // person → category → count
  vocab: number;
}
let model: { at: number; m: Model } | null = null;
export const clearAutoCategoryModel = () => { model = null; };

async function build(): Promise<Model> {
  const catDocs: any[] = (await db.list('categories')).filter((c: any) => c.active !== false);
  const cats = catDocs.map((c) => {
    const key = ALIASES[c.slug] || ALIASES[foldText(c.name)] || c.slug;
    const dict = DICTIONARY[key] || DICTIONARY[foldText(c.name)] || [];
    const own = [c.name, c.slug.replace(/-/g, ' '), ...(c.tags || [])].map((x: string) => foldText(String(x))).filter(Boolean);
    return { slug: c.slug, name: c.name, keywords: [...new Set([...own, ...dict])] };
  });
  const learned = new Map<string, Map<string, number>>();
  const totals = new Map<string, number>();
  const people = new Map<string, Map<string, number>>();
  const vocab = new Set<string>();
  // Learn from the most recent 5,000 categorised videos.
  const docs: any[] = await db.find('media', { filter: { categoryKey: { $ne: '' } }, sort: { createdAt: -1 }, limit: 5000 });
  for (const d of docs) {
    const c = d.categoryKey;
    if (!c) continue;
    const m = learned.get(c) || new Map<string, number>();
    for (const w of new Set(words(`${d.title} ${(d.tags || []).join(' ')}`))) {
      m.set(w, (m.get(w) || 0) + 1);
      totals.set(c, (totals.get(c) || 0) + 1);
      vocab.add(w);
    }
    learned.set(c, m);
    for (const p of peopleOf(d)) {
      const pm = people.get(p) || new Map<string, number>();
      pm.set(c, (pm.get(c) || 0) + 1);
      people.set(p, pm);
    }
  }
  return { cats, learned, totals, people, vocab: vocab.size || 1 };
}

async function getModel(): Promise<Model> {
  if (!model || Date.now() - model.at > 5 * 60_000) model = { at: Date.now(), m: await build() };
  return model.m;
}

/** What we know about a video. people, genres and text come from its page when it was scraped. */
export interface VideoText {
  title?: string; tags?: string[]; description?: string; creatorName?: string;
  /** Actors, performers or artists named on the video's page. */
  people?: string[];
  /** The source site's own category, genre, section or breadcrumb for the video. */
  genres?: string[];
  /** Captions / transcript, or the page's main text. */
  text?: string;
}

export interface CategoryGuess { slug: string; name: string; confidence: number; reasons: string[] }
export interface CategoryRanking { guess: CategoryGuess | null; candidates: Array<{ slug: string; name: string }> }

/** The best category (or null when unsure) plus the likeliest few, so a person can choose quickly. */
export async function rankCategories(v: VideoText): Promise<CategoryRanking> {
  const box: { scores?: Array<{ slug: string; name: string; score: number }> } = {};
  const guess = await guessCategory(v, box);
  return { guess, candidates: (box.scores || []).filter((c) => c.score > 0).slice(0, 3).map(({ slug, name }) => ({ slug, name })) };
}

/** The best category for a video, or null when no category clearly wins. */
export async function guessCategory(v: VideoText, box?: { scores?: Array<{ slug: string; name: string; score: number }> }): Promise<CategoryGuess | null> {
  const m = await getModel();
  if (!m.cats.length) return null;
  const title = foldText(String(v.title || ''));
  const tags = (v.tags || []).map((t) => foldText(String(t)));
  const desc = foldText(`${v.description || ''} ${String(v.text || '').slice(0, 3000)}`).slice(0, 4000);
  const genres = (v.genres || []).map((g) => foldText(String(g))).filter(Boolean);
  const strong = `${title} ${tags.join(' ')}`;
  const ws = words(strong);
  const ppl = [...new Set([...peopleOf(v), ...(v.people || []).map((x) => foldText(String(x)).replace(/\s+/g, ' ').trim()).filter((x) => x.length > 1)])];
  // Anyone the site already knows (from earlier videos) named anywhere in the title, tags or description.
  const toks = foldText(`${v.title || ''} | ${(v.tags || []).join(' | ')} | ${String(v.description || '').slice(0, 600)}`).split(/[^a-z0-9']+/).filter(Boolean);
  for (let n = 3; n >= 1; n--) for (let i = 0; i + n <= toks.length; i++) {
    const name = toks.slice(i, i + n).join(' ');
    const pm = m.people.get(name);
    if (pm && (n > 1 || name.length >= 5) && [...pm.values()].reduce((a, b) => a + b, 0) >= 2 && !ppl.includes(name)) ppl.push(name);
  }
  const scores = m.cats.map((c) => {
    let score = 0;
    const reasons: string[] = [];
    // 0. The source site's own label: the strongest signal when it names this category.
    const own = [foldText(c.name), c.slug.replace(/-/g, ' ')];
    for (const g of genres) {
      if (own.some((o) => g === o || phraseIn(g, o) || phraseIn(o, g))) { score += 8; reasons.unshift(`labelled “${g}” on its site`); break; }
      if (c.keywords.some((k) => phraseIn(g, k))) { score += 4; reasons.push(`site label “${g}”`); break; }
    }
    // 1. Keywords (title and tags count most; captions, description and page text a little, capped).
    let textHits = 0;
    for (const k of c.keywords) {
      if (phraseIn(strong, k)) { score += 3; if (reasons.length < 3) reasons.push(`“${k}”`); }
      else if (desc && phraseIn(desc, k)) textHits++;
    }
    if (textHits) { score += Math.min(4, textHits * 0.75); if (textHits >= 3) reasons.push('words in its description/captions'); }
    // 2. Learned words (how typical these words are for this category versus the others).
    const lw = m.learned.get(c.slug);
    const total = m.totals.get(c.slug) || 0;
    if (lw && total) {
      let s = 0;
      for (const w of ws) {
        const here = (lw.get(w) || 0) / total;
        if (!here) continue;
        let elsewhere = 0, n = 0;
        for (const [slug, other] of m.learned) if (slug !== c.slug) { elsewhere += (other.get(w) || 0) / (m.totals.get(slug) || 1); n++; }
        s += Math.log((here + 1e-3) / ((n ? elsewhere / n : 0) + 1e-3));
      }
      if (desc) {
        let d = 0;
        for (const w of new Set(words(desc).slice(0, 400))) {
          const here = (lw.get(w) || 0) / total;
          if (here) d += Math.log((here + 1e-3) / 2e-3);
        }
        s += Math.min(3, d * 0.05);
      }
      if (s > 0) { score += Math.min(6, s * 0.6); if (s > 2) reasons.push('similar videos'); }
    }
    // 3. The person: where their other videos are.
    for (const p of ppl) {
      const pm = m.people.get(p);
      if (!pm) continue;
      const all = [...pm.values()].reduce((a, b) => a + b, 0);
      const here = pm.get(c.slug) || 0;
      if (here && all) { score += 6 * (here / all) * Math.min(1, all / 2); reasons.push(`${p}'s other videos`); }
    }
    return { slug: c.slug, name: c.name, score, reasons };
  }).sort((a, b) => b.score - a.score);
  if (box) box.scores = scores;
  const [best, next] = scores;
  if (!best || best.score < 2.5 || best.score < (next?.score || 0) * 1.25) return null;
  const confidence = Math.min(1, (best.score - (next?.score || 0)) / 8 + 0.4);
  return { slug: best.slug, name: best.name, confidence: Math.round(confidence * 100) / 100, reasons: [...new Set(best.reasons)].slice(0, 3) };
}

/** Puts every video without a category (or every video, if `all`) into its best category. */
export async function autoCategoriseAll(opts: { all?: boolean; dryRun?: boolean } = {}): Promise<{ checked: number; changed: number; examples: Array<{ title: string; category: string }> }> {
  clearAutoCategoryModel();
  const filter = opts.all ? {} : { categoryKey: '' };
  let checked = 0, changed = 0;
  const examples: Array<{ title: string; category: string }> = [];
  // Take the list first, so videos being updated don't shift the pages underneath us.
  const ids = (await db.find<any>('media', { filter, sort: { createdAt: -1 }, limit: 100_000 })).map((d) => d.id);
  for (let i = 0; i < ids.length; i += 500) {
    const batch: any[] = await db.find('media', { filter: { id: { $in: ids.slice(i, i + 500) } } });
    const updates: any[] = [];
    for (const d of batch) {
      checked++;
      const g = await guessCategory(d);
      if (g && g.slug !== d.categoryKey) {
        changed++;
        if (examples.length < 8) examples.push({ title: d.title, category: g.name });
        updates.push({ ...d, category: g.slug, categoryKey: g.slug, autoCategory: true, updatedAt: new Date().toISOString() });
      }
    }
    if (!opts.dryRun && updates.length) await db.putMany('media', updates);
  }
  return { checked, changed, examples };
}
