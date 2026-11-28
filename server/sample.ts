/**
 * Sample content: fills the site with ~64 videos (varied real photos, 8 categories, tags, views and likes)
 * and 4 hero slides, so you can see how everything looks when the site is full.
 * Everything added is marked `sample: true`, and "Remove sample content" deletes exactly that and nothing else.
 * Pictures come from picsum.photos (free photos; each sample always gets the same one).
 */
import { db, newId } from './db';
import { applyClean, clearTrendingCache, prepareVideo, resolveCategories } from './videos';
import { normalizeVideo, slugify } from '../shared/video';

const pic = (seed: string, w = 1280, h = 720) => `https://picsum.photos/seed/${encodeURIComponent(seed)}/${w}/${h}`;

const SETS: Array<{ category: string; creators: string[]; tags: string[]; titles: string[] }> = [
  { category: 'Comedy', creators: ['Laugh Lab', 'Punchline Co'], tags: ['funny', 'skit', 'prank', 'standup'], titles: ['Office prank goes wrong', 'Late night stand-up set', 'When the Wi-Fi drops mid-call', 'Grandma reviews energy drinks', 'The worst job interview ever', 'Taxi driver improv challenge', 'Roommates split the bill', 'Monday morning in 60 seconds'] },
  { category: 'Music', creators: ['Indie Rooms', 'Rooftop Sessions'], tags: ['live', 'acoustic', 'concert', 'amapiano'], titles: ['Rooftop acoustic session', 'Unplugged at the café', 'Amapiano sunset mix', 'Street piano in Braamfontein', 'Jazz trio after hours', 'Choir covers a pop hit', 'Festival main stage highlights', 'Bedroom producer beat build'] },
  { category: 'Sport', creators: ['Pitchside', 'Fast Break TV'], tags: ['football', 'goals', 'highlights', 'training'], titles: ['Top ten goals of the season', 'Derby day highlights', 'Morning sprint training', 'Last-minute winner', 'Skate park best tricks', 'Marathon finish line moments', 'Boxing gym fundamentals', 'Five-a-side worldie'] },
  { category: 'Travel', creators: ['Roam Diaries', 'Weekend Away'], tags: ['travel', 'roadtrip', 'beach', 'city'], titles: ['Cape Town in 48 hours', 'Garden Route road trip', 'Hidden beaches of the coast', 'Street food tour of Durban', 'Drakensberg sunrise hike', 'A day on the Blue Train', 'Zanzibar island hopping', 'Night markets you must see'] },
  { category: 'Food', creators: ['Kitchen Kasi', 'Plate Up'], tags: ['recipe', 'cooking', 'braai', 'streetfood'], titles: ['Perfect braai in 20 minutes', 'Bunny chow, the real way', 'Five-minute breakfast ideas', 'Koeksisters from scratch', 'One-pot pap and chakalaka', 'Street burger taste test', 'Baking bread for beginners', 'Chef reacts to fast food'] },
  { category: 'Gaming', creators: ['Pixel Den', 'Loot Run'], tags: ['gaming', 'esports', 'speedrun', 'review'], titles: ['Speedrun world record attempt', 'Top 5 indie games this month', 'Esports final last round', 'Building a budget gaming PC', 'Co-op chaos with friends', 'Retro console unboxing', 'Mobile game tier list', 'Boss fight with no damage'] },
  { category: 'Nature', creators: ['Wild Lens', 'Green Trails'], tags: ['wildlife', 'nature', 'safari', 'ocean'], titles: ['Lions at golden hour', 'Whale watching in Hermanus', 'Storm rolling over the veld', 'Macro world of insects', 'Kruger night drive', 'Penguins at Boulders Beach', 'Waterfall chasing', 'Desert after the rain'] },
  { category: 'Tech', creators: ['Byte Size', 'Circuit Lab'], tags: ['tech', 'review', 'howto', 'ai'], titles: ['Phone camera shootout', 'Build an AI app in 10 minutes', 'Smart home on a budget', 'Laptop buying guide', 'Is this gadget worth it?', 'Coding a website from zero', 'Drone flight test', 'Best free apps this year'] },
];

const rand = (seed: number) => {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
};

export async function sampleStatus() {
  return { videos: await db.count('media', { sample: true }), slides: await db.count('hero_slides', { sample: true }) };
}

export async function addSampleContent(userId: string) {
  if ((await db.count('media', { sample: true })) > 0) return { added: 0, slides: 0, note: 'Sample content is already on the site.' };
  const r = rand(42);
  const { map } = await resolveCategories(SETS.map((s) => s.category), { create: true });
  const now = Date.now();
  const docs: any[] = [];
  SETS.forEach((set, si) => {
    set.titles.forEach((title, ti) => {
      const n = normalizeVideo({
        title,
        link: `https://example.com/sample/${slugify(title)}`,
        thumbnail: pic(`${set.category}-${ti}`),
        description: `${title}: a sample video to show how the site looks when it is full. ${set.category} · ${set.creators[ti % 2]}.`,
        category: set.category,
        tags: [set.tags[ti % 4], set.tags[(ti + 1) % 4]],
        duration: `${2 + Math.floor(r() * 20)}:${String(Math.floor(r() * 60)).padStart(2, '0')}`,
        creator: set.creators[ti % 2],
      });
      if (!n.ok) return;
      const created = new Date(now - Math.floor(r() * 30 * 86400000) - (si * 8 + ti) * 60000).toISOString();
      const doc = prepareVideo(applyClean({ id: newId(), views: Math.floor(Math.pow(r(), 2) * 25000), createdAt: created, updatedAt: created, uploadedBy: userId, userId }, n.video, map.get(set.category) || ''));
      doc.likes = Math.floor(r() * 400);
      doc.dislikes = Math.floor(r() * 20);
      doc.featured = ti === 0 && si < 6; // a few start in Trending
      doc.sample = true;
      docs.push(doc);
    });
  });
  await db.putMany('media', docs);
  const slides = [
    { title: 'Summer sounds', text: 'Live sets and rooftop sessions, all in one place', callout: 'New', imageUrl: pic('hero-music', 1920, 820), link: '/c/music', buttonLabel: 'Listen now' },
    { title: 'Road trip season', text: 'The coast, the mountains and everything between', callout: 'Travel', imageUrl: pic('hero-travel', 1920, 820), link: '/c/travel', buttonLabel: 'Start exploring' },
    { title: 'Goals of the week', text: 'The best moments from this weekend', callout: 'Sport', imageUrl: pic('hero-sport', 1920, 820), link: '/c/sport', buttonLabel: 'Watch highlights' },
    { title: 'Into the wild', text: 'Nature like you have never seen it', callout: 'Nature', imageUrl: pic('hero-nature', 1920, 820), link: '/c/nature', buttonLabel: 'Watch now' },
  ];
  const t = new Date().toISOString();
  for (const [i, s] of slides.entries()) await db.put('hero_slides', { id: newId(), ...s, order: 100 + i, active: true, sample: true, createdAt: t, updatedAt: t });
  clearTrendingCache();
  return { added: docs.length, slides: slides.length };
}

export async function removeSampleContent() {
  const ids = (await db.find('media', { filter: { sample: true }, limit: 10000 })).map((d: any) => d.id);
  const videos = await db.removeWhere('media', { sample: true });
  if (ids.length) await db.removeWhere('reactions', { mediaId: { $in: ids } });
  const slides = await db.removeWhere('hero_slides', { sample: true });
  clearTrendingCache();
  return { videos, slides };
}
