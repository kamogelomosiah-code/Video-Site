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
import { foldText, slugify } from '../shared/video';
import { prepareVideo, resolveCategories } from './videos';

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
/**
 * Adult video genres: the words that point to each one (titles, tags, the source site's labels). A site category
 * whose name matches a genre (or an alias, plural, "-videos" ending…) gets its words. When a video clearly fits a
 * genre the site has no category for yet, that category can be created (Add from URL, Auto-categorise).
 */
const GENRES: Record<string, { name: string; words: string[] }> = {
  amateur: { name: 'Amateur', words: ['amateur', 'homemade', 'home made', 'real couple', 'girlfriend', 'selfie', 'self shot', 'hidden cam', 'real amateur'] },
  anal: { name: 'Anal', words: ['anal', 'ass fuck', 'butt fuck', 'anal sex', 'buttplug', 'butt plug', 'ass to mouth', 'atm'] },
  asian: { name: 'Asian', words: ['asian', 'japanese', 'chinese', 'korean', 'thai', 'filipina', 'vietnamese', 'jav', 'japan'] },
  ebony: { name: 'Ebony', words: ['ebony', 'black girl', 'black woman', 'black babe', 'nubian', 'chocolate'] },
  african: { name: 'African', words: ['african', 'south african', 'mzansi', 'nigerian', 'kenyan', 'ghanaian', 'ghana', 'zulu', 'soweto', 'durban', 'joburg', 'johannesburg', 'cape town', 'lagos', 'nairobi'] },
  latina: { name: 'Latina', words: ['latina', 'latin', 'mexican', 'colombian', 'brazilian', 'puerto rican', 'venezuelan', 'argentinian', 'cuban'] },
  indian: { name: 'Indian', words: ['indian', 'desi', 'bollywood', 'hindi', 'tamil', 'bhabhi', 'punjabi'] },
  milf: { name: 'MILF', words: ['milf', 'milfs', 'cougar', 'hot mom', 'mom', 'housewife', 'mature mom'] },
  mature: { name: 'Mature', words: ['mature', 'granny', 'older woman', 'gilf', 'older lady', 'grandma'] },
  teen: { name: 'Teen (18+)', words: ['teen', '18 year old', '19 year old', '18yo', '19yo', 'college girl', 'coed', 'college'] },
  lesbian: { name: 'Lesbian', words: ['lesbian', 'girl on girl', 'girls kissing', 'sapphic', 'scissoring', 'strapon', 'strap on', 'pussy licking'] },
  gay: { name: 'Gay', words: ['gay', 'twink', 'gay sex', 'bareback', 'hunk', 'jock'] },
  trans: { name: 'Trans', words: ['trans', 'transgender', 'shemale', 'ladyboy', 'tgirl', 'ts'] },
  blonde: { name: 'Blonde', words: ['blonde', 'blond'] },
  brunette: { name: 'Brunette', words: ['brunette'] },
  redhead: { name: 'Redhead', words: ['redhead', 'ginger', 'red hair', 'red head'] },
  'big-tits': { name: 'Big Tits', words: ['big tits', 'big boobs', 'busty', 'huge tits', 'big natural tits', 'natural tits', 'big breasts', 'huge boobs'] },
  'big-ass': { name: 'Big Ass', words: ['big ass', 'big butt', 'booty', 'phat ass', 'pawg', 'thick ass', 'bubble butt', 'twerk'] },
  petite: { name: 'Petite', words: ['petite', 'tiny', 'skinny', 'small tits', 'tiny tits', 'flat chest', 'spinner'] },
  bbw: { name: 'BBW', words: ['bbw', 'chubby', 'plus size', 'curvy', 'thick', 'fat'] },
  blowjob: { name: 'Blowjob', words: ['blowjob', 'blow job', 'bj', 'oral', 'sucking', 'deepthroat', 'deep throat', 'cock sucking', 'sucks'] },
  handjob: { name: 'Handjob', words: ['handjob', 'hand job', 'jerking', 'tugjob', 'jerk off'] },
  hardcore: { name: 'Hardcore', words: ['hardcore', 'rough', 'pounding', 'hard sex', 'hard fuck', 'rough sex'] },
  threesome: { name: 'Threesome', words: ['threesome', '3some', 'ffm', 'mmf', 'three way', 'threeway'] },
  'group-sex': { name: 'Group Sex', words: ['gangbang', 'gang bang', 'orgy', 'group sex', 'foursome', 'swingers', 'swinger'] },
  interracial: { name: 'Interracial', words: ['interracial', 'bbc', 'black cock', 'ir'] },
  'big-dick': { name: 'Big Dick', words: ['big dick', 'big cock', 'huge cock', 'monster cock', 'huge dick', 'hung'] },
  pov: { name: 'POV', words: ['pov', 'point of view'] },
  solo: { name: 'Solo', words: ['solo', 'masturbation', 'masturbating', 'masturbates', 'fingering', 'dildo', 'vibrator', 'toy', 'toys', 'self pleasure'] },
  creampie: { name: 'Creampie', words: ['creampie', 'cream pie', 'cum inside', 'internal'] },
  cumshot: { name: 'Cumshot', words: ['cumshot', 'cum shot', 'facial', 'cum on', 'cumshots', 'bukkake', 'cum in mouth', 'swallow'] },
  squirt: { name: 'Squirt', words: ['squirt', 'squirting', 'squirts'] },
  public: { name: 'Public', words: ['public', 'outdoor', 'outdoors', 'outside', 'in the car', 'caught', 'flashing', 'exhibitionist', 'nature'] },
  massage: { name: 'Massage', words: ['massage', 'oil', 'oiled', 'oily', 'masseuse', 'nuru'] },
  bdsm: { name: 'BDSM', words: ['bdsm', 'bondage', 'tied up', 'domination', 'submissive', 'spanking', 'femdom', 'dominatrix', 'slave', 'choking'] },
  fetish: { name: 'Fetish', words: ['fetish', 'feet', 'foot', 'footjob', 'foot fetish', 'latex', 'pantyhose', 'leather', 'smoking'] },
  cosplay: { name: 'Cosplay', words: ['cosplay', 'costume', 'roleplay', 'role play', 'uniform', 'nurse', 'maid', 'police', 'superhero'] },
  hentai: { name: 'Hentai', words: ['hentai', 'anime', 'cartoon', '3d', 'animated', 'animation', 'sfm'] },
  couple: { name: 'Couple', words: ['couple', 'couples', 'husband', 'boyfriend', 'married', 'real couple'] },
  romantic: { name: 'Romantic', words: ['romantic', 'sensual', 'passionate', 'making love', 'erotic', 'intimate', 'slow sex'] },
  lingerie: { name: 'Lingerie', words: ['lingerie', 'stockings', 'underwear', 'panties', 'bra', 'garter', 'thong'] },
  webcam: { name: 'Webcam', words: ['webcam', 'cam girl', 'camgirl', 'cam show', 'live cam', 'cam model', 'chaturbate', 'onlyfans', 'only fans'] },
  casting: { name: 'Casting', words: ['casting', 'audition', 'first time', 'first porn', 'debut', 'interview'] },
  compilation: { name: 'Compilation', words: ['compilation', 'best of', 'collection', 'pmv', 'cumpilation'] },
  vintage: { name: 'Vintage', words: ['vintage', 'retro', 'classic', 'old school', '70s', '80s', '90s'] },
  cheating: { name: 'Cheating', words: ['cheating', 'cheats', 'cheat', 'affair', 'cuckold', 'hotwife', 'hot wife', 'cuck'] },
  'step-family': { name: 'Step Family', words: ['step sister', 'stepsister', 'step brother', 'stepbrother', 'step mom', 'stepmom', 'step dad', 'stepdad', 'step son', 'stepson', 'step daughter', 'stepdaughter', 'step family'] },
  shower: { name: 'Shower', words: ['shower', 'bath', 'bathroom', 'bathtub', 'wet'] },
  office: { name: 'Office', words: ['office', 'boss', 'secretary', 'coworker', 'co worker', 'at work', 'job interview'] },
  striptease: { name: 'Striptease', words: ['striptease', 'strip tease', 'stripper', 'stripping', 'lap dance', 'pole dance', 'strip club'] },
  'big-natural': { name: 'Natural', words: ['natural', 'all natural', 'no makeup', 'hairy', 'bush', 'unshaved'] },
  tattoo: { name: 'Tattooed', words: ['tattoo', 'tattooed', 'tattoos', 'inked', 'pierced', 'piercing'] },
  glamour: { name: 'Glamour', words: ['glamour', 'model', 'photoshoot', 'photo shoot', 'beautiful', 'babe', 'pin up', 'pinup', 'gorgeous', 'centerfold'] },
  vr: { name: 'VR 360°', words: ['vr', 'virtual reality', '360', 'vr porn', '180', 'oculus'] },
  '4k': { name: '4K UHD', words: ['4k', 'uhd', '2160p', 'ultra hd'] },
  bts: { name: 'Behind The Scenes', words: ['behind the scenes', 'bts', 'making of', 'bloopers', 'outtakes'] },
  exclusive: { name: 'Exclusive', words: ['exclusive', 'premium', 'only here', 'leaked'] },
  lifestyle: { name: 'Lifestyle', words: ['lifestyle', 'vlog', 'day in the life', 'daily life'] },
};
/** Other names a site might give a genre category. */
const GENRE_ALIASES: Record<string, string> = {
  milfs: 'milf', moms: 'milf', mom: 'milf', mother: 'milf', cougars: 'milf', 'mature-women': 'mature', grannies: 'mature',
  teens: 'teen', '18': 'teen', 'teen-18': 'teen', '18-teen': 'teen', 'teen-18-plus': 'teen', college: 'teen',
  lesbians: 'lesbian', 'girl-on-girl': 'lesbian', black: 'ebony', 'black-girls': 'ebony', japanese: 'asian', jav: 'asian',
  homemade: 'amateur', 'home-made': 'amateur', 'real-amateur': 'amateur', amateurs: 'amateur',
  'big-boobs': 'big-tits', busty: 'big-tits', boobs: 'big-tits', tits: 'big-tits', 'big-butt': 'big-ass', booty: 'big-ass', ass: 'big-ass',
  oral: 'blowjob', blowjobs: 'blowjob', bj: 'blowjob', handjobs: 'handjob', 'hard-core': 'hardcore', rough: 'hardcore',
  gangbang: 'group-sex', orgy: 'group-sex', orgies: 'group-sex', groupsex: 'group-sex', threesomes: 'threesome',
  bbc: 'interracial', 'big-cock': 'big-dick', masturbation: 'solo', toys: 'solo', creampies: 'creampie', facial: 'cumshot', cumshots: 'cumshot', facials: 'cumshot',
  outdoor: 'public', outdoors: 'public', bondage: 'bdsm', feet: 'fetish', 'foot-fetish': 'fetish', anime: 'hentai', cartoon: 'hentai', cartoons: 'hentai',
  couples: 'couple', sensual: 'romantic', erotic: 'romantic', cams: 'webcam', 'cam-girls': 'webcam', camgirls: 'webcam', compilations: 'compilation',
  retro: 'vintage', classic: 'vintage', cuckold: 'cheating', taboo: 'step-family', stepmom: 'step-family', family: 'step-family',
  strip: 'striptease', stripper: 'striptease', tattoos: 'tattoo', tattooed: 'tattoo', hairy: 'big-natural', natural: 'big-natural',
  '360': 'vr', 'vr-360': 'vr', uhd: '4k', '4k-uhd': '4k', 'behind-the-scenes': 'bts', shemale: 'trans', transgender: 'trans', ladyboy: 'trans',
  latinas: 'latina', asians: 'asian', indians: 'indian', redheads: 'redhead', blondes: 'blonde', brunettes: 'brunette', 'south-african': 'african', mzansi: 'african',
};
/** The genre a site category is about, from its name or slug ("MILFs", "milf-videos", "Big Boobs" → big-tits). */
export function genreOf(nameOrSlug: string): string | null {
  const base = slugify(String(nameOrSlug || '')).replace(/-(videos?|porn|sex|clips|movies|pics|xxx)$/, '').replace(/^(free|hot|best|sexy)-/, '');
  for (const k of [base, base.replace(/s$/, ''), base.replace(/es$/, '')]) {
    if (!k) continue;
    if (GENRES[k]) return k;
    if (GENRE_ALIASES[k]) return GENRE_ALIASES[k];
  }
  return null;
}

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
  // The creator is now the site a video came from ("example.com"): that's not a person.
  if (!/^[\w-]+(\.[\w-]+)+$/.test(String(v.creatorName || '').trim())) add(v.creatorName);
  const t = String(v.title || '');
  const dash = /^\s*([^\-–—|:]{2,40}?)\s+[-–—]\s+\S/.exec(t);
  if (dash) dash[1].split(/\s*(?:,|&| x | and )\s*/i).forEach(add);
  for (const m of t.matchAll(/\b(?:ft\.?|feat\.?|featuring|starring|starr?ing|with|by|prod\.? by|presents)\s+([A-Z][\w'.]*(?:\s+[A-Z][\w'.]*){0,2})/g)) add(m[1]);
  return [...out];
}

interface Model {
  cats: Array<{ slug: string; name: string; keywords: string[]; isNew?: boolean }>;
  learned: Map<string, Map<string, number>>; // category → word → count
  totals: Map<string, number>; // category → number of words
  people: Map<string, Map<string, number>>; // person → category → count
  vocab: number;
}
let model: { at: number; m: Model } | null = null;
export const clearAutoCategoryModel = () => { model = null; };

async function build(): Promise<Model> {
  const catDocs: any[] = (await db.list('categories')).filter((c: any) => c.active !== false);
  const covered = new Set<string>();
  const cats: Model['cats'] = catDocs.map((c) => {
    const key = ALIASES[c.slug] || ALIASES[foldText(c.name)] || c.slug;
    const dict = DICTIONARY[key] || DICTIONARY[foldText(c.name)] || [];
    const genre = genreOf(c.slug) || genreOf(c.name);
    if (genre) covered.add(genre);
    const own = [c.name, c.slug.replace(/-/g, ' '), ...(c.tags || [])].map((x: string) => foldText(String(x))).filter(Boolean);
    return { slug: c.slug, name: c.name, keywords: [...new Set([...own, ...dict, ...(genre ? GENRES[genre].words : [])])] };
  });
  // Genres the site has no category for yet: offered as new categories when a video clearly fits one.
  for (const [slug, g] of Object.entries(GENRES)) {
    if (covered.has(slug) || cats.some((c) => c.slug === slug)) continue;
    cats.push({ slug, name: g.name, keywords: [...new Set([foldText(g.name), slug.replace(/-/g, ' '), ...g.words])], isNew: true });
  }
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
    for (const p of [...peopleOf(d), ...(d.actors || []).map((actor: string) => foldText(actor))]) {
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

export interface CategoryGuess {
  slug: string; name: string; confidence: number; reasons: string[];
  /** A well-known genre the site has no category for yet (it is created when the video is saved). */
  isNew?: boolean;
  /** Other categories the video clearly fits too (added to its tags, so it shows on those pages as well). */
  also?: string[];
}
export interface CategoryRanking { guess: CategoryGuess | null; candidates: Array<{ slug: string; name: string; isNew?: boolean }> }

/** The best category (or null when unsure) plus the likeliest few, so a person can choose quickly. */
export async function rankCategories(v: VideoText, opts: { allowNew?: boolean } = { allowNew: true }): Promise<CategoryRanking> {
  const box: { scores?: Array<{ slug: string; name: string; score: number; isNew?: boolean }> } = {};
  const guess = await guessCategory(v, box, opts);
  return { guess, candidates: (box.scores || []).filter((c) => c.score > 0 && (!c.isNew || opts.allowNew)).slice(0, 3).map(({ slug, name, isNew }) => ({ slug, name, ...(isNew ? { isNew } : {}) })) };
}

/** Creates the category for a guess of a genre the site doesn't have yet. Returns its slug. */
export async function ensureCategory(g: CategoryGuess): Promise<string> {
  if (!g.isNew) return g.slug;
  const { map } = await resolveCategories([g.name], { create: true });
  clearAutoCategoryModel();
  return map.get(g.name) || g.slug;
}

/** Adds the names of the other categories a video fits to its tags (so it is listed on those pages too). */
export function withAlso(tags: string[] | undefined, g: CategoryGuess | null): string[] {
  const out = [...(tags || [])];
  const have = new Set(out.map((t) => foldText(String(t))));
  for (const a of g?.also || []) if (!have.has(foldText(a))) { out.push(a.toLowerCase()); have.add(foldText(a)); }
  return out.slice(0, 40);
}

/** The best category for a video, or null when no category clearly wins. */
export async function guessCategory(v: VideoText, box?: { scores?: Array<{ slug: string; name: string; score: number; isNew?: boolean }> }, opts: { allowNew?: boolean } = {}): Promise<CategoryGuess | null> {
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
    return { slug: c.slug, name: c.name, score, reasons, isNew: c.isNew };
  }).sort((a, b) => b.score - a.score || Number(!!a.isNew) - Number(!!b.isNew));
  // New (not yet created) genres only count when allowed, and need strong evidence: the source site's own label,
  // or two of its words in the title or tags.
  const usable = scores.filter((c) => !c.isNew || (opts.allowNew && c.score >= 6));
  if (box) box.scores = scores.filter((c) => !c.isNew || opts.allowNew);
  const [best, next] = usable;
  if (!best || best.score < 2.5) return null;
  // A close second means unsure, unless both clearly fit (e.g. "MILFs" and "Big Boobs"): then the first is the
  // category and the other is added as a tag below. A brand-new genre never wins a close call.
  const close = best.score < (next?.score || 0) * 1.25;
  if (close && (best.score < 6 || best.isNew)) return null;
  const confidence = Math.min(1, (best.score - (next?.score || 0)) / 8 + 0.4);
  // Other existing categories it clearly fits as well.
  const also = usable.slice(1).filter((c) => !c.isNew && c.score >= 4 && c.score >= best.score * 0.5).slice(0, 3).map((c) => c.name);
  return { slug: best.slug, name: best.name, confidence: Math.round(confidence * 100) / 100, reasons: [...new Set(best.reasons)].slice(0, 3), ...(best.isNew ? { isNew: true } : {}), ...(also.length ? { also } : {}) };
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
      const g = await guessCategory({ ...d, people: [...(d.people || []), ...(d.actors || [])] }, undefined, { allowNew: true });
      if (g && g.slug !== d.categoryKey) {
        changed++;
        if (examples.length < 8) examples.push({ title: d.title, category: g.name + (g.isNew ? ' (new)' : '') });
        const slug = opts.dryRun ? g.slug : await ensureCategory(g);
        const tags = withAlso(d.tags, g);
        updates.push(prepareVideo({ ...d, category: slug, tags, autoCategory: true, updatedAt: new Date().toISOString() }));
      }
    }
    if (!opts.dryRun && updates.length) await db.putMany('media', updates);
  }
  return { checked, changed, examples };
}
