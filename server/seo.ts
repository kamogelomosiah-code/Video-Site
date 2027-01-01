/**
 * Search engines and link previews.
 *
 * Every public page is sent with its own title, description, canonical address, social preview
 * tags and structured data (JSON-LD), plus real HTML content (headings, text and links) that
 * crawlers can read without running JavaScript. The app then takes over in the browser.
 * Also: sitemaps (with images), robots.txt and IndexNow pings when videos are added.
 */
import { adCodeHtml } from '../shared/adcode';
import { bump, isBot } from './analytics';
import type { Request, Response } from 'express';
import zlib from 'zlib';
import crypto from 'crypto';
import { config } from './config';
import { db } from './db';
import { getSettings, heroSlides } from './routes/public';
import { linkOf, similarTo, toPublic, trending, videoFilter } from './videos';
import { clearSearchCaches, searchVideos } from './search';
import { categoriesWithCounts, clearDiscoverCache } from './discover';
import { actorPath, categoryPath, embedUrlFor, isMediaFile, isoDuration, pageTitle, summary, tagLabel, tagPath, videoPath } from '../shared/seo';
import { actorDetails, actorIndex, listActors } from './actors';
import { actorSlug } from '../shared/video';
import { CARD_SIZES, pictureSet } from '../shared/image';
import type { SiteSettings } from '../shared/types';
import { isBlocked } from './safety';

export const originOf = (req: Request) => (config.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const abs = (origin: string, u?: string) => (!u ? '' : /^https?:\/\//i.test(u) ? u : `${origin}${u.startsWith('/') ? '' : '/'}${u}`);
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

interface Page {
  status: number;
  redirect?: string;
  title: string;
  description: string;
  canonical?: string;
  robots: string;
  image?: string;
  type?: 'website' | 'video.other' | 'profile';
  jsonld: object[];
  body: string;
  preloadImage?: string;
  /** Set when the preloaded picture is shown as a card (so the lighter size is preloaded). */
  preloadSizes?: string;
}

// ---------- Small HTML building blocks for the crawlable content ----------

const STYLE = `<style>.ssr{max-width:1200px;margin:0 auto;padding:24px 16px;font-family:Poppins,system-ui,sans-serif;color:#e4e4e7;background:#09090b}.ssr a{color:#fbbf24;text-decoration:none}.ssr h1{font-size:1.6rem;margin:0 0 8px}.ssr h2{font-size:1.15rem;margin:28px 0 12px}.ssr p{color:#a1a1aa;line-height:1.6}.ssr ul{list-style:none;padding:0;margin:0}.ssr .g{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:16px}.ssr .g img{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;background:#18181b}.ssr .g span{display:block;margin-top:6px;color:#f4f4f5;font-size:.9rem}.ssr .chips{display:flex;flex-wrap:wrap;gap:8px}.ssr .chips a{border:1px solid #3f3f46;border-radius:8px;padding:4px 10px;color:#d4d4d8}.ssr .hero{width:100%;max-width:768px;aspect-ratio:16/9;object-fit:cover;border-radius:20px}</style>`;

/** A picture tag: lighter sizes where the image host has them, and no referrer (image hosts that block hotlinking). */
function picture(origin: string, url: string, alt: string, attrs: string, sizes?: string): string {
  const set = sizes ? pictureSet(url) : null;
  return `<img src="${esc(set ? set.small : abs(origin, url))}"${set ? ` srcset="${esc(set.srcSet)}" sizes="${esc(sizes!)}"` : ''} alt="${esc(alt)}" ${attrs} referrerpolicy="no-referrer">`;
}
function videoList(origin: string, items: any[], eager = 0): string {
  return `<ul class="g">${items
    .map((v, i) => `<li><a href="${esc(videoPath(v))}">${picture(origin, v.thumbnailUrl, v.title, `width="320" height="180"${i < eager ? '' : ' loading="lazy"'} decoding="async"`, CARD_SIZES)}<span>${esc(v.title)}</span></a></li>`)
    .join('')}</ul>`;
}
/** The site's own social pages, from Settings. */
const socialLinksOf = (s: SiteSettings) => String(s.socialLinks || '').split(/\s+/).filter((x) => /^https:\/\//i.test(x));
/** The most used tags among some videos (links to related topics help search engines and people). */
function topTags(items: any[], n = 12, skip: string[] = []): string[] {
  const count = new Map<string, number>();
  const not = new Set(skip.map((x) => x.toLowerCase()));
  for (const v of items) for (const t of new Set<string>((v.tags || []).map((x: string) => String(x).toLowerCase()))) if (!not.has(t) && t.length > 1) count.set(t, (count.get(t) || 0) + 1);
  return [...count].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
}
const chips = (links: Array<[string, string]>) => `<nav class="chips">${links.map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join('')}</nav>`;
const breadcrumbs = (origin: string, list: Array<[string, string]>) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: list.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: origin + path })),
});
const itemList = (origin: string, items: any[]) => ({
  '@context': 'https://schema.org',
  '@type': 'ItemList',
  itemListElement: items.slice(0, 30).map((v, i) => ({ '@type': 'ListItem', position: i + 1, url: origin + videoPath(v), name: v.title })),
});

/** Categories that have videos (the same list visitors see). */
async function activeCategories(): Promise<any[]> {
  return categoriesWithCounts();
}
async function latest(filter: any, limit = 48): Promise<any[]> {
  return db.find('media', { filter, sort: { createdAt: -1 }, limit });
}

// ---------- One function per kind of page ----------

async function homePage(req: Request, s: SiteSettings, origin: string): Promise<Page> {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const cat = String(req.query.category || '');
  if (cat && cat !== 'all') return { status: 301, redirect: categoryPath(cat), title: '', description: '', robots: '', jsonld: [], body: '' };
  const cats = await activeCategories();
  const catLinks = chips(cats.map((c) => [categoryPath(c.slug), c.name]));
  if (q) {
    const items = (await searchVideos(q, { limit: 24 })).items;
    return {
      status: 200,
      title: pageTitle(s.siteName, `${q} – search`),
      description: summary(`Videos matching “${q}” on ${s.siteName}.`),
      robots: 'noindex,follow', // search results are not landing pages
      jsonld: [],
      body: `<h1>Results for “${esc(q)}”</h1>${videoList(origin, items)}<h2>Categories</h2>${catLinks}`,
    };
  }
  const [trend, items, hero] = await Promise.all([trending(10), latest({ published: { $ne: false }, blocked: { $ne: true } }, 48), heroSlides()]);
  const firstPicture = (s.heroSlides && (hero[0]?.image || trend.items[0]?.thumbnailUrl)) || items[0]?.thumbnailUrl;
  const title = s.metaTitle || `${s.siteName} – ${s.heroHeadline}`;
  // Always current: the site's own line plus what is popular right now, so search results stay fresh.
  const liveCats = cats;
  const total = liveCats.reduce((n, c: any) => n + (c.count || 0), 0);
  const hot = trend.items.slice(0, 2).map((v) => v.title).filter(Boolean);
  const live = [
    total ? `${total.toLocaleString('en')} free videos` : '',
    liveCats.length ? `in ${liveCats.slice(0, 4).map((c) => c.name).join(', ')}` : '',
    hot.length ? `– trending now: ${hot.join(' · ')}` : '',
  ].filter(Boolean).join(' ');
  const description = summary([s.metaDescription || s.heroSubtext, live && `${live}.`].filter(Boolean).join(' '));
  const logo = `${origin}/site-icon`;
  return {
    status: 200,
    title,
    description,
    canonical: `${origin}/`,
    robots: 'index,follow,max-snippet:-1,max-image-preview:large',
    image: abs(origin, firstPicture),
    type: 'website',
    jsonld: [
      {
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: s.siteName,
        url: `${origin}/`,
        description,
        // Lets Google show a search box for the site in its results.
        potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${origin}/?q={search_term_string}` }, 'query-input': 'required name=search_term_string' },
      },
      { '@context': 'https://schema.org', '@type': 'Organization', name: s.siteName, url: `${origin}/`, logo, ...(socialLinksOf(s).length ? { sameAs: socialLinksOf(s) } : {}) },
      itemList(origin, items),
    ],
    body:
      `<h1>${esc(s.heroHeadline)}</h1><p>${esc(s.heroSubtext)}</p>${catLinks}` +
      (trend.items.length ? `<h2>Trending</h2>${videoList(origin, trend.items, 2)}` : '') +
      `<h2>Latest videos</h2>${videoList(origin, items)}` +
      (trend.tags.length ? `<h2>Popular topics</h2>${chips(trend.tags.map((t) => [tagPath(t), tagLabel(t)]))}` : ''),
    preloadImage: abs(origin, firstPicture),
  };
}

async function categoryPage(slug: string, s: SiteSettings, origin: string): Promise<Page | null> {
  const cats = await activeCategories();
  const cat = cats.find((c) => c.slug === slug);
  if (!cat) return null;
  const filter = await videoFilter({ category: slug, publicOnly: true });
  const [items, total] = await Promise.all([latest(filter, 48), db.count('media', filter)]);
  const path = categoryPath(slug);
  const newest = items[0]?.title ? ` Newest: ${items[0].title}.` : '';
  const related = topTags(items, 12, [cat.name, slug.replace(/-/g, ' ')]);
  const description = summary((cat.description ? `${cat.description} ` : '') + `Watch ${total.toLocaleString('en')} ${cat.name} videos on ${s.siteName}.${newest} Free to browse, updated daily.`);
  return {
    status: 200,
    title: pageTitle(s.siteName, `${cat.name} videos`),
    description,
    canonical: origin + path,
    robots: total ? 'index,follow,max-image-preview:large' : 'noindex,follow',
    image: abs(origin, items[0]?.thumbnailUrl),
    type: 'website',
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${cat.name} videos`, url: origin + path, description },
      breadcrumbs(origin, [['Home', '/'], [cat.name, path]]),
      itemList(origin, items),
    ],
    body:
      `<nav aria-label="Breadcrumb"><a href="/">Home</a> › ${esc(cat.name)}</nav><h1>${esc(cat.name)} videos</h1><p>${esc(description)}</p>${videoList(origin, items, 2)}` +
      (related.length ? `<h2>Popular in ${esc(cat.name)}</h2>${chips(related.map((t) => [tagPath(t), tagLabel(t)]))}` : '') +
      `<h2>More categories</h2>${chips(cats.filter((c) => c.slug !== slug).map((c) => [categoryPath(c.slug), c.name]))}`,
    preloadImage: abs(origin, items[0]?.thumbnailUrl),
    preloadSizes: CARD_SIZES,
  };
}

async function tagPage(tag: string, s: SiteSettings, origin: string): Promise<Page | null> {
  const t = tag.toLowerCase().slice(0, 60);
  const filter = await videoFilter({ tag: t, publicOnly: true });
  const [items, total] = await Promise.all([latest(filter, 48), db.count('media', filter)]);
  if (!total) return null;
  const path = tagPath(t);
  const label = tagLabel(t);
  const description = summary(`${total.toLocaleString('en')} ${label} videos on ${s.siteName}. Browse and watch the best ${t} videos${items[0]?.title ? `, like ${items[0].title}` : ''}.`);
  const related = topTags(items, 12, [t]);
  return {
    status: 200,
    title: pageTitle(s.siteName, `${label} videos`),
    description,
    canonical: origin + path,
    // A tag with a single video is thin; let it be crawled but not listed.
    robots: total >= 2 ? 'index,follow,max-image-preview:large' : 'noindex,follow',
    image: abs(origin, items[0]?.thumbnailUrl),
    type: 'website',
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${label} videos`, url: origin + path, description },
      breadcrumbs(origin, [['Home', '/'], [label, path]]),
      itemList(origin, items),
    ],
    body:
      `<nav aria-label="Breadcrumb"><a href="/">Home</a> › ${esc(label)}</nav><h1>${esc(label)} videos</h1><p>${esc(description)}</p>${videoList(origin, items, 2)}` +
      (related.length ? `<h2>Related topics</h2>${chips(related.map((x) => [tagPath(x), tagLabel(x)]))}` : ''),
    preloadImage: abs(origin, items[0]?.thumbnailUrl),
    preloadSizes: CARD_SIZES,
  };
}

/** A performer's page: every shown video with them, who they appear with, and their topics. */
async function actorPage(slug: string, s: SiteSettings, origin: string): Promise<Page | null> {
  const a = await actorDetails(slug);
  if (!a) return null;
  const filter = await videoFilter({ actor: slug, publicOnly: true });
  const items = await latest(filter, 48);
  const path = actorPath(a.name);
  const description = summary(`${a.count.toLocaleString('en')} ${a.count === 1 ? 'video' : 'videos'} with ${a.name} on ${s.siteName}${items[0]?.title ? `, like ${items[0].title}` : ''}. ${a.related.length ? `Also with ${a.related.slice(0, 3).map((r) => r.name).join(', ')}.` : ''}`);
  return {
    status: 200,
    title: pageTitle(s.siteName, `${a.name} videos`),
    description,
    canonical: origin + path,
    // A name on a single video is a thin page: crawlable, not listed.
    robots: a.count >= 2 ? 'index,follow,max-image-preview:large' : 'noindex,follow',
    image: abs(origin, a.cover),
    type: 'profile',
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'ProfilePage', name: `${a.name} videos`, url: origin + path, description, mainEntity: { '@type': 'Person', name: a.name, url: origin + path } },
      breadcrumbs(origin, [['Home', '/'], ['Performers', '/actors'], [a.name, path]]),
      itemList(origin, items),
    ],
    body:
      `<nav aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/actors">Performers</a> › ${esc(a.name)}</nav><h1>${esc(a.name)}</h1><p>${esc(description)}</p>${videoList(origin, items, 2)}` +
      (a.related.length ? `<h2>Often with</h2>${chips(a.related.map((r) => [actorPath(r.name), r.name]))}` : '') +
      (a.tags.length ? `<h2>Topics</h2>${chips(a.tags.map((t) => [tagPath(t), tagLabel(t)]))}` : ''),
    preloadImage: abs(origin, items[0]?.thumbnailUrl),
    preloadSizes: CARD_SIZES,
  };
}

/** Every performer, most videos first. */
async function actorsPage(s: SiteSettings, origin: string): Promise<Page> {
  const { items, total } = await listActors({ limit: 120 });
  const description = summary(`Browse ${total.toLocaleString('en')} performers on ${s.siteName}${items.length ? `, like ${items.slice(0, 4).map((a) => a.name).join(', ')}` : ''}.`);
  return {
    status: 200,
    title: pageTitle(s.siteName, 'Performers'),
    description,
    canonical: origin + '/actors',
    robots: total ? 'index,follow' : 'noindex,follow',
    type: 'website',
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Performers', url: origin + '/actors', description },
      breadcrumbs(origin, [['Home', '/'], ['Performers', '/actors']]),
    ],
    body: `<nav aria-label="Breadcrumb"><a href="/">Home</a> › Performers</nav><h1>Performers</h1><p>${esc(description)}</p>${chips(items.map((a) => [actorPath(a.name), `${a.name} (${a.count})`]))}`,
  };
}

async function videoPage(req: Request, id: string, s: SiteSettings, origin: string): Promise<Page | null> {
  const m: any = await db.get('media', id);
  if (!m || m.published === false || m.blocked || isBlocked(m)) return null;
  const path = videoPath(m);
  // One address per video: old or mistyped slugs move permanently to the right one.
  if (decodeURIComponent(req.path) !== decodeURIComponent(path)) return { status: 301, redirect: path, title: '', description: '', robots: '', jsonld: [], body: '' };
  const [similar, saved] = await Promise.all([similarTo(m, 12), m.category ? db.findOne('categories', { slug: m.category }) : null]);
  // Categories made from the videos themselves aren't saved anywhere: find their name in the visible list.
  const cat: any = saved || (m.category ? (await activeCategories()).find((c) => c.slug === m.category) || null : null);
  const link = linkOf(m);
  const site = hostOf(link);
  const image = abs(origin, m.thumbnailUrl);
  const tags: string[] = m.tags || [];
  const catName: string = (cat as any)?.name || '';
  // Without a written description, say what the video is in a full sentence (with its category and tags).
  const description = summary(
    m.description ||
      `Watch ${m.title}${m.duration ? ` (${m.duration})` : ''}${catName ? `, a ${catName.toLowerCase()} video` : ''}${tags.length ? ` about ${tags.slice(0, 3).join(', ')}` : ''}. Free to browse on ${s.siteName}, then watch on ${site || 'the original site'}.`,
  );
  // Short titles get their category added, which matches more searches (kept under ~65 characters).
  const title = pageTitle(s.siteName, m.title, catName);
  const crumbs: Array<[string, string]> = [['Home', '/']];
  if (cat) crumbs.push([(cat as any).name, categoryPath((cat as any).slug)]);
  crumbs.push([m.title, path]);
  const embed = embedUrlFor(link);
  const video: any = {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: m.title,
    description: summary(m.description || description, 2000),
    thumbnailUrl: image ? [image] : undefined,
    uploadDate: m.createdAt,
    duration: isoDuration(m.duration),
    url: origin + path,
    embedUrl: embed,
    // A link straight to the video file lets search engines read the video itself.
    contentUrl: isMediaFile(link) ? link : undefined,
    isAccessibleForFree: true,
    keywords: tags.length ? tags.join(', ') : undefined,
    genre: catName || undefined,
    actor: (m.actors || []).length ? (m.actors as string[]).slice(0, 10).map((n) => ({ '@type': 'Person', name: n, url: origin + actorPath(n) })) : undefined,
    publisher: { '@type': 'Organization', name: s.siteName, url: `${origin}/`, logo: { '@type': 'ImageObject', url: `${origin}/site-icon` } },
    isFamilyFriendly: s.ageGateEnabled ? false : undefined,
    // Where the video is from: the site that hosts it (not a person).
    provider: site ? { '@type': 'Organization', name: site, url: (() => { try { return new URL(link).origin; } catch { return undefined; } })() } : undefined,
    interactionStatistic: [
      { '@type': 'InteractionCounter', interactionType: { '@type': 'WatchAction' }, userInteractionCount: m.views || 0 },
      { '@type': 'InteractionCounter', interactionType: { '@type': 'LikeAction' }, userInteractionCount: Math.max(0, m.likes || 0) },
    ],
  };
  const tagLinks: Array<[string, string]> = [...(cat ? [[categoryPath((cat as any).slug), (cat as any).name] as [string, string]] : []), ...tags.slice(0, 15).map((t): [string, string] => [tagPath(t), tagLabel(t)])];
  return {
    status: 200,
    title,
    description,
    canonical: origin + path,
    // Sample content (Admin → Load sample content) is for previewing the site, not for search engines.
    robots: m.sample ? 'noindex,follow' : 'index,follow,max-snippet:-1,max-image-preview:large,max-video-preview:-1',
    image,
    type: 'video.other',
    jsonld: [video, breadcrumbs(origin, crumbs)],
    body:
      `<nav aria-label="Breadcrumb">${crumbs.slice(0, -1).map(([n, h]) => `<a href="${esc(h)}">${esc(n)}</a> › `).join('')}${esc(m.title)}</nav>` +
      `<article>${picture(origin, image, m.title, 'class="hero" width="768" height="432" fetchpriority="high"')}<h1>${esc(m.title)}</h1>` +
      `<p>${[site ? `From ${site}` : '', m.duration, `${(m.views || 0).toLocaleString('en')} views`].filter(Boolean).map(esc).join(' · ')}</p>` +
      (m.description ? `<p>${esc(m.description)}</p>` : '') +
      `<p><a href="/go/${esc(encodeURIComponent(m.id))}" rel="nofollow noopener" target="_blank">Watch on ${esc(site || 'the original site')}</a></p>` +
      ((m.actors || []).length ? `<p>With ${(m.actors as string[]).slice(0, 10).map((n) => `<a href="${esc(actorPath(n))}">${esc(n)}</a>`).join(', ')}</p>` : '') +
      (tagLinks.length ? chips(tagLinks) : '') +
      `</article>` +
      (similar.length ? `<h2>More like this</h2>${videoList(origin, similar)}` : '') +
      (cat ? `<p><a href="${esc(categoryPath(cat.slug))}">More ${esc(cat.name)} videos</a></p>` : ''),
    preloadImage: image,
  };
}

const STATIC: Record<string, { title: (s: SiteSettings) => string; description: string; index: boolean }> = {
  '/privacy': { title: (s) => pageTitle(s.siteName, 'Privacy policy'), description: 'How we handle your information.', index: true },
  '/terms': { title: (s) => pageTitle(s.siteName, 'Terms of service'), description: 'The rules for using this site.', index: true },
  '/advertise': { title: (s) => pageTitle(s.siteName, `Advertise with ${s.siteName}`), description: 'Reach our visitors with banner and in-feed ads. Tell us what you would like to promote.', index: true },
  '/login': { title: (s) => pageTitle(s.siteName, 'Sign in'), description: '', index: false },
  '/register': { title: (s) => pageTitle(s.siteName, 'Join'), description: '', index: false },
  '/forgot-password': { title: (s) => pageTitle(s.siteName, 'Reset password'), description: '', index: false },
  '/account': { title: (s) => pageTitle(s.siteName, 'My account'), description: '', index: false },
  '/catalog': { title: (s) => pageTitle(s.siteName, 'Video catalog'), description: 'Search the external video catalog.', index: false },
};

/** Works out what a public address should show to search engines. */
async function pageFor(req: Request): Promise<Page> {
  const s = await getSettings();
  const origin = originOf(req);
  const p = req.path.replace(/\/+$/, '') || '/';
  const notFound = (): Page => ({ status: 404, title: pageTitle(s.siteName, 'Page not found'), description: '', robots: 'noindex,follow', jsonld: [], body: `<h1>Page not found</h1><p><a href="/">Browse all videos</a></p>` });
  if (p === '/') return homePage(req, s, origin);
  let m: RegExpExecArray | null;
  if ((m = /^\/v\/([^/]+)(?:\/[^/]*)?$/.exec(p))) return (await videoPage(req, decodeURIComponent(m[1]), s, origin)) || { ...notFound(), title: pageTitle(s.siteName, 'Video not available'), body: `<h1>This video is no longer available</h1><p><a href="/">Browse all videos</a></p>` };
  if ((m = /^\/c\/([^/]+)$/.exec(p))) return (await categoryPage(decodeURIComponent(m[1]), s, origin)) || notFound();
  if ((m = /^\/tag\/([^/]+)$/.exec(p))) {
    const raw = decodeURIComponent(m[1]);
    if (raw !== raw.toLowerCase()) return { status: 301, redirect: tagPath(raw), title: '', description: '', robots: '', jsonld: [], body: '' };
    return (await tagPage(raw, s, origin)) || notFound();
  }
  if ((m = /^\/actor\/([^/]+)$/.exec(p))) {
    const raw = decodeURIComponent(m[1]);
    // One address per performer: /actor/Jane%20Doe and /actor/jane_doe move to /actor/jane-doe.
    const slug = actorSlug(raw);
    if (slug && slug !== raw) return { status: 301, redirect: `/actor/${slug}`, title: '', description: '', robots: '', jsonld: [], body: '' };
    return (await actorPage(slug, s, origin)) || notFound();
  }
  if (p === '/actors') return actorsPage(s, origin);
  if (p === '/me' || p.startsWith('/me/')) {
    // Kamo's projects are behind a password: nothing about them in the page, and never in search results.
    return { status: 200, title: 'Projects · Locked', description: '', robots: 'noindex,nofollow', jsonld: [], body: '<h1>This section is locked</h1>' };
  }
  if (p.startsWith('/admin')) return { status: 200, title: pageTitle(s.siteName, 'Admin'), description: '', robots: 'noindex,nofollow', jsonld: [], body: '' };
  const st = STATIC[p];
  if (st) return { status: 200, title: st.title(s), description: st.description, canonical: st.index ? origin + p : undefined, robots: st.index ? 'index,follow' : 'noindex,follow', jsonld: [], body: `<h1>${esc(st.title(s).split(' | ')[0])}</h1>` };
  return notFound();
}

function headTags(page: Page, s: SiteSettings, origin: string): string {
  const t: string[] = [`<title>${esc(page.title)}</title>`];
  if (page.description) t.push(`<meta name="description" content="${esc(page.description)}" />`);
  t.push(`<meta name="robots" content="${esc(page.robots)}" />`);
  if (page.canonical) t.push(`<link rel="canonical" href="${esc(page.canonical)}" />`);
  t.push(`<meta property="og:site_name" content="${esc(s.siteName)}" />`, `<meta property="og:title" content="${esc(page.title)}" />`, `<meta property="og:type" content="${page.type || 'website'}" />`);
  if (page.description) t.push(`<meta property="og:description" content="${esc(page.description)}" />`);
  if (page.canonical) t.push(`<meta property="og:url" content="${esc(page.canonical)}" />`);
  t.push(`<meta name="twitter:card" content="${page.image ? 'summary_large_image' : 'summary'}" />`, `<meta name="twitter:title" content="${esc(page.title)}" />`);
  if (page.description) t.push(`<meta name="twitter:description" content="${esc(page.description)}" />`);
  if (page.image) t.push(`<meta property="og:image" content="${esc(page.image)}" />`, `<meta name="twitter:image" content="${esc(page.image)}" />`);
  // Open the connection to the picture host early (pictures are most of a page's weight).
  for (const h of new Set([page.preloadImage, page.image].map((u) => { try { return new URL(u || '').origin; } catch { return ''; } }).filter((o) => o && o !== origin))) {
    t.push(`<link rel="preconnect" href="${esc(h)}" />`, `<link rel="dns-prefetch" href="${esc(h)}" />`);
  }
  if (page.preloadImage) {
    const set = page.preloadSizes ? pictureSet(page.preloadImage) : null;
    t.push(set
      ? `<link rel="preload" as="image" href="${esc(set.small)}" imagesrcset="${esc(set.srcSet)}" imagesizes="${esc(page.preloadSizes!)}" fetchpriority="high" referrerpolicy="no-referrer" />`
      : `<link rel="preload" as="image" href="${esc(page.preloadImage)}" fetchpriority="high" referrerpolicy="no-referrer" />`);
  }
  t.push(`<link rel="alternate" type="application/rss+xml" title="${esc(s.siteName)} – new videos" href="${esc(origin)}/feed.xml" />`);
  if (s.googleSiteVerification) t.push(`<meta name="google-site-verification" content="${esc(s.googleSiteVerification)}" />`);
  if (s.bingSiteVerification) t.push(`<meta name="msvalidate.01" content="${esc(s.bingSiteVerification)}" />`);
  for (const j of page.jsonld) t.push(`<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`);
  return t.join('\n    ');
}

// ---------- Sending pages (rendered, compressed, briefly cached) ----------

const cache = new Map<string, { at: number; status: number; html: string; redirect?: string }>();
const CACHE_MS = 60_000;
export const clearSeoCache = () => cache.clear();

/** Sends `body` compressed (brotli or gzip) when the browser accepts it. */
export function sendCompressed(req: Request, res: Response, body: string | Buffer, type: string) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.setHeader('Content-Type', type);
  res.setHeader('Vary', 'Accept-Encoding');
  const accept = String(req.headers['accept-encoding'] || '');
  if (buf.length > 1024 && /\bbr\b/.test(accept)) {
    res.setHeader('Content-Encoding', 'br');
    return res.end(zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }));
  }
  if (buf.length > 1024 && /\bgzip\b/.test(accept)) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.end(zlib.gzipSync(buf, { level: 6 }));
  }
  res.end(buf);
}

/** Express handler for every page address: fills the app's HTML template with this page's details. */
export function htmlHandler(template: (url: string) => Promise<string>) {
  return async (req: Request, res: Response) => {
    try {
      // Every page load the server answers is counted (people and search robots separately), so the
      // Analytics page can show how much of the real traffic the in-page tracking sees.
      if (!req.path.startsWith('/admin') && req.method === 'GET') bump(isBot(req) ? { botHits: 1 } : { serverHits: 1 });
      const key = req.originalUrl;
      let hit = cache.get(key);
      if (!hit || Date.now() - hit.at > CACHE_MS || req.path.startsWith('/admin')) {
        const page = await pageFor(req);
        if (page.redirect) hit = { at: Date.now(), status: page.status, html: '', redirect: page.redirect };
        else {
          const s = await getSettings();
          const tpl = await template(req.originalUrl);
          const html = tpl
            .replace(/<!--seo-->[\s\S]*?<!--\/seo-->/, headTags(page, s, originOf(req)))
            .replace('</head>', () => {
              if (!s.adsEnabled || /^\/(admin|me)(\/|$)/.test(req.path)) return '</head>';
              const parts = [s.adNetworkEnabled && s.adNetworkCode ? adCodeHtml(s.adNetworkCode) : '', s.adHeadCode || ''].filter(Boolean);
              return parts.length ? `    ${parts.join('\n    ')}\n  </head>` : '</head>';
            })
            .replace('<!--app-->', page.body ? `${STYLE}<div class="ssr">${page.body}</div>` : '');
          hit = { at: Date.now(), status: page.status, html };
        }
        if (cache.size > 500) cache.delete(cache.keys().next().value!);
        cache.set(key, hit);
      }
      if (hit.redirect) return res.redirect(hit.status, hit.redirect);
      res.status(hit.status);
      // Once per browser: forget anything saved for this site before today, including a redirect to
      // localhost that a short-lived bug once sent. Browsers replay remembered redirects without asking us,
      // so this heals them the first time they open any other page here.
      if (!/(?:^|;\s*)ac_v=2/.test(String(req.headers.cookie || ''))) {
        res.setHeader('Clear-Site-Data', '"cache"');
        res.append('Set-Cookie', `ac_v=2; Path=/; Max-Age=31536000; SameSite=Lax${req.secure ? '; Secure' : ''}`);
      }
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate, stale-if-error=604800');
      // The admin area is never listed in search results (it is protected by sign-in on the server too).
      if (req.path.startsWith('/admin') || req.path === '/me' || req.path.startsWith('/me/')) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      sendCompressed(req, res, hit.html, 'text/html; charset=utf-8');
    } catch (e) {
      console.error('[seo] page failed', e);
      res.status(500).send('Something went wrong');
    }
  };
}

// ---------- robots.txt and sitemaps ----------

export function robotsTxt(req: Request) {
  const o = originOf(req);
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /go/',
    'Disallow: /account',
    'Disallow: /*?q=',
    '',
    `Sitemap: ${o}/sitemap.xml`,
    '',
  ].join('\n');
}

const PER_FILE = 5000;
const ALL_FILE = 'sitemap-all.xml';
const xmlEsc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
const day = (iso?: string) => (iso ? String(iso).slice(0, 10) : undefined);
let siteCache: { at: number; files: Map<string, string> } | null = null;

/** All sitemap files, built at most every 10 minutes. */
async function buildSitemaps(origin: string): Promise<Map<string, string>> {
  if (siteCache && Date.now() - siteCache.at < 10 * 60_000) return siteCache.files;
  const files = new Map<string, string>();
  const videos: any[] = (await db.find('media', { filter: { published: { $ne: false }, blocked: { $ne: true } }, sort: { createdAt: -1 }, limit: 200_000 })).filter((v: any) => !v.sample && !isBlocked(v));
  const [cats, actors] = await Promise.all([activeCategories(), actorIndex()]);
  const tagCount = new Map<string, number>();
  for (const v of videos) for (const t of v.tagKeys || []) tagCount.set(t, (tagCount.get(t) || 0) + 1);
  const newest = day(videos[0]?.updatedAt || videos[0]?.createdAt);
  const url = (loc: string, lastmod?: string, extra = '') => `<url><loc>${xmlEsc(origin + loc)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}${extra}</url>`;
  const pages = [
    url('/', newest),
    ...cats.map((c) => url(categoryPath(c.slug), newest)),
    ...[...tagCount.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 2000).map(([t]) => url(tagPath(t), newest)),
    // Performers in two videos or more (a single video is a thin page).
    ...(actors.length ? [url('/actors', newest)] : []),
    ...actors.filter((a) => a.count >= 2).slice(0, 5000).map((a) => url(`/actor/${a.slug}`, newest)),
    url('/advertise'),
  ];
  files.set('sitemap-pages.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.join('')}</urlset>\n`);
  const chunks = Math.max(1, Math.ceil(videos.length / PER_FILE));
  for (let i = 0; i < chunks; i++) {
    const part = videos.slice(i * PER_FILE, (i + 1) * PER_FILE);
    const body = part
      .map((v) => {
        const img = abs(origin, v.thumbnailUrl);
        return url(videoPath(v), day(v.updatedAt || v.createdAt), img ? `<image:image><image:loc>${xmlEsc(img)}</image:loc><image:title>${xmlEsc(v.title || '')}</image:title></image:image>` : '');
      })
      .join('');
    files.set(`sitemap-videos-${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${body}</urlset>\n`);
  }
  const index = [...files.keys()].map((f) => `<sitemap><loc>${xmlEsc(`${origin}/${f}`)}</loc>${newest ? `<lastmod>${newest}</lastmod>` : ''}</sitemap>`).join('');
  files.set('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${index}</sitemapindex>\n`);
  // Everything in one file (for tools that want a single sitemap). Not listed in the index; only made while the
  // site is within the 50,000-address limit of one sitemap file.
  const total = pages.length + videos.length;
  if (total <= 50_000) {
    const all = [...files.entries()].filter(([n]) => n !== 'sitemap.xml').map(([, x]) => x.slice(x.indexOf('<url>'), x.lastIndexOf('</urlset>'))).join('');
    files.set(ALL_FILE, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${all}</urlset>\n`);
  }
  siteCache = { at: Date.now(), files };
  return files;
}
export const clearSitemapCache = () => { siteCache = null; };

/** What's in the sitemap, for the admin Settings page. */
export async function sitemapInfo(origin: string) {
  const files = await buildSitemaps(origin);
  const count = (x: string) => x.split('<url>').length - 1;
  const list = [...files.entries()].filter(([n]) => n !== 'sitemap.xml' && n !== ALL_FILE).map(([name, x]) => ({ name, url: `${origin}/${name}`, count: count(x), bytes: Buffer.byteLength(x) }));
  const videos = list.filter((f) => f.name.startsWith('sitemap-videos')).reduce((n, f) => n + f.count, 0);
  const pages = list.filter((f) => f.name === 'sitemap-pages.xml').reduce((n, f) => n + f.count, 0);
  const all = files.get(ALL_FILE);
  return {
    url: `${origin}/sitemap.xml`,
    builtAt: new Date(siteCache?.at || Date.now()).toISOString(),
    total: videos + pages, videos, pages,
    files: list,
    single: all ? { url: `${origin}/${ALL_FILE}`, bytes: Buffer.byteLength(all) } : null,
    index: files.get('sitemap.xml') || '',
    robots: `${origin}/robots.txt`,
  };
}

/** Sends every address in the sitemap to IndexNow (Bing, Yandex, Seznam, Naver…) right now. */
export async function announceAll(origin: string): Promise<{ ok: boolean; sent: number; message: string }> {
  const site = config.publicUrl;
  if (!site || !config.isProd || /localhost|127\.0\.0\.1/.test(site)) return { ok: false, sent: 0, message: 'Only works on the live site with APP_URL set to its address.' };
  if (process.env.INDEXNOW === 'off') return { ok: false, sent: 0, message: 'IndexNow is turned off (INDEXNOW=off).' };
  const files = await buildSitemaps(origin);
  const urls = [...new Set([...files.entries()].filter(([n]) => n !== 'sitemap.xml' && n !== ALL_FILE).flatMap(([, x]) => [...x.matchAll(/<url><loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'))))];
  const key = await getIndexNowKey();
  const host = new URL(site).host;
  let sent = 0;
  let last = 0;
  for (let i = 0; i < urls.length; i += 10_000) {
    const urlList = urls.slice(i, i + 10_000);
    const r = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host, key, keyLocation: `${site}/${key}.txt`, urlList }), signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    last = r?.status || 0;
    if (!r || r.status >= 300) break;
    sent += urlList.length;
  }
  return sent ? { ok: true, sent, message: `Sent ${sent.toLocaleString()} addresses to Bing and other IndexNow search engines.` } : { ok: false, sent: 0, message: `IndexNow didn't accept them${last ? ` (answer ${last})` : ''}. Try again later.` };
}

export async function sitemapHandler(req: Request, res: Response) {
  const name = req.path.replace(/^\//, '');
  const file = (await buildSitemaps(originOf(req))).get(name);
  if (!file) return res.status(404).type('text/plain').send('Not found');
  res.setHeader('Cache-Control', 'public, max-age=600');
  sendCompressed(req, res, file, 'application/xml; charset=utf-8');
}

// ---------- IndexNow: tells Bing, Yandex and others about new pages right away ----------

let indexNowKey = '';
export async function getIndexNowKey(): Promise<string> {
  if (indexNowKey) return indexNowKey;
  const doc: any = await db.get('meta', 'indexnow');
  if (doc?.key) return (indexNowKey = doc.key);
  indexNowKey = crypto.randomBytes(16).toString('hex');
  await db.put('meta', { id: 'indexnow', key: indexNowKey });
  return indexNowKey;
}

const pending = new Set<string>();
let timer: NodeJS.Timeout | null = null;

/**
 * Queues page addresses (e.g. "/v/abc/title") and sends them in one batch a little later.
 * Only runs when the site's public address is known (APP_URL) and it isn't a local test.
 */
export function notifySearchEngines(paths: string[]) {
  clearSeoCache();
  clearSearchCaches();
  clearDiscoverCache();
  clearSitemapCache();
  const origin = config.publicUrl;
  if (!origin || !config.isProd || /localhost|127\.0\.0\.1/.test(origin) || process.env.INDEXNOW === 'off') return;
  for (const p of paths) pending.add(origin + p);
  if (timer) return;
  timer = setTimeout(async () => {
    timer = null;
    const urlList = [...pending].slice(0, 10_000);
    urlList.forEach((u) => pending.delete(u));
    if (!urlList.length) return;
    try {
      const key = await getIndexNowKey();
      const host = new URL(origin).host;
      const r = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host, key, keyLocation: `${origin}/${key}.txt`, urlList }),
        signal: AbortSignal.timeout(15_000),
      });
      console.log(`[seo] IndexNow: sent ${urlList.length} address(es), answer ${r.status}`);
    } catch (e: any) {
      console.warn(`[seo] IndexNow failed: ${e.message}`);
    }
  }, 30_000);
  timer.unref?.();
}

// ---------- RSS feed of new videos (read by feed readers, aggregators and some search tools) ----------

export async function feedHandler(req: Request, res: Response) {
  const s = await getSettings();
  const origin = originOf(req);
  const items: any[] = await db.find('media', { filter: { published: { $ne: false }, blocked: { $ne: true } }, sort: { createdAt: -1 }, limit: 50 });
  const x = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
  const body = items
    .map((v) => {
      const url = origin + videoPath(v);
      const img = abs(origin, v.thumbnailUrl);
      return `<item><title>${x(v.title || '')}</title><link>${x(url)}</link><guid isPermaLink="true">${x(url)}</guid><pubDate>${new Date(v.createdAt || Date.now()).toUTCString()}</pubDate><description>${x(summary(v.description || v.title || '', 300))}</description>${(v.tags || []).slice(0, 5).map((t: string) => `<category>${x(t)}</category>`).join('')}${img ? `<media:thumbnail url="${x(img)}" />` : ''}</item>`;
    })
    .join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>${x(s.siteName)} – new videos</title><link>${x(origin)}/</link><description>${x(s.metaDescription || s.heroSubtext)}</description><language>en</language><atom:link href="${x(origin)}/feed.xml" rel="self" type="application/rss+xml" />${body}</channel></rss>\n`;
  res.setHeader('Cache-Control', 'public, max-age=600');
  sendCompressed(req, res, xml, 'application/rss+xml; charset=utf-8');
}

/** The app manifest: lets phones "add to home screen" with the right name and colours. */
export async function manifestHandler(_req: Request, res: Response) {
  const s = await getSettings();
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/manifest+json').send(JSON.stringify({
    id: '/', name: s.siteName, short_name: s.siteName, start_url: '/', scope: '/',
    // Opens with no browser bars at all; falls back to a normal app window where full screen isn't offered.
    display: 'fullscreen', display_override: ['fullscreen', 'standalone', 'minimal-ui'],
    background_color: '#000000', theme_color: '#000000', description: s.metaDescription || s.heroSubtext,
    icons: [{ src: '/site-icon', sizes: 'any', purpose: 'any' }],
  }));
}

// ---------- SEO checklist (Admin → Settings → Search engines) ----------

export interface SeoCheck { id: string; ok: boolean | null; title: string; detail: string; fix?: string; link?: string }

/** Free hosting addresses: fine for testing, but search engines rank a site's own domain far better. */
const SHARED_HOSTS = /(^|\.)(localhost|onrender\.com|vercel\.app|netlify\.app|herokuapp\.com|railway\.app|fly\.dev|github\.io|pages\.dev|glitch\.me|replit\.app|repl\.co|ngrok(-free)?\.(app|io|dev)|trycloudflare\.com|web\.app|firebaseapp\.com|azurewebsites\.net|appspot\.com)$/i;

/** Checks the things that decide how well the site can rank, with what to do about each. */
export async function seoCheck(origin: string): Promise<{ checks: SeoCheck[]; score: number; tests: Array<{ label: string; url: string }>; samplePage: string }> {
  const s = await getSettings();
  const host = hostOf(origin);
  const videos: any[] = (await db.find('media', { filter: { published: { $ne: false } }, sort: { createdAt: -1 }, limit: 50_000 })).filter((v: any) => !v.sample);
  const n = videos.length;
  const noPicture = videos.filter((v) => !v.thumbnailUrl).length;
  const shortTitle = videos.filter((v) => String(v.title || '').trim().length < 15).length;
  const noCategory = videos.filter((v) => !v.category).length;
  const titles = new Map<string, number>();
  for (const v of videos) { const k = String(v.title || '').trim().toLowerCase(); if (k) titles.set(k, (titles.get(k) || 0) + 1); }
  const dupes = [...titles.values()].filter((c) => c > 1).reduce((a, c) => a + c, 0);
  const lowPictures = videos.filter((v) => v.thumbChecked && v.thumbHd === false).length;
  const social = socialLinksOf(s);
  const homeTitle = s.metaTitle || `${s.siteName} – ${s.heroHeadline}`;
  const homeDesc = s.metaDescription || s.heroSubtext || '';
  const pct = (x: number) => (n ? Math.round((x / n) * 100) : 0);
  const checks: SeoCheck[] = [
    {
      id: 'domain', ok: !!host && !SHARED_HOSTS.test(host) && !/^\d+\.\d+\.\d+\.\d+$/.test(host),
      title: 'Your own domain',
      detail: `The site is at ${host || 'an unknown address'}.`,
      fix: 'Buy a short domain (e.g. yoursite.com), point it at your host and set PUBLIC_URL to it. A free hosting address ranks far worse and can change.',
    },
    { id: 'https', ok: origin.startsWith('https://'), title: 'Secure address (https)', detail: origin.startsWith('https://') ? 'Pages are served over https.' : 'Pages are served over plain http.', fix: 'Turn on HTTPS at your host (free with most hosts). Google prefers secure pages.' },
    { id: 'publicUrl', ok: !!config.publicUrl, title: 'Fixed site address (PUBLIC_URL)', detail: config.publicUrl ? `Every page names ${config.publicUrl} as its main address.` : 'Each page names the address it was opened on as its main address.', fix: 'Set PUBLIC_URL to your domain (with https://) so search engines always see one address per page.' },
    { id: 'google', ok: !!s.googleSiteVerification, title: 'Google Search Console connected', detail: s.googleSiteVerification ? 'The verification code is on every page.' : 'No Google verification code yet.', fix: 'Add the site in Search Console, choose “HTML tag”, paste it in the field above, save, then press Verify there. Then submit sitemap.xml.', link: 'https://search.google.com/search-console/welcome' },
    { id: 'bing', ok: !!s.bingSiteVerification, title: 'Bing Webmaster Tools connected', detail: s.bingSiteVerification ? 'The verification code is on every page.' : 'No Bing verification code yet (Bing also powers DuckDuckGo and Yahoo).', fix: 'Add the site in Bing Webmaster Tools (it can import from Google Search Console), paste the meta tag code above and submit sitemap.xml.', link: 'https://www.bing.com/webmasters' },
    { id: 'homeTitle', ok: homeTitle.length >= 20 && homeTitle.length <= 65, title: 'Home page title', detail: `“${homeTitle}” (${homeTitle.length} characters).`, fix: 'Aim for 30–60 characters with your main words in it, e.g. “Free HD videos – SiteName”.' },
    { id: 'homeDesc', ok: homeDesc.length >= 70 && homeDesc.length <= 170, title: 'Home page description', detail: `${homeDesc.length} characters.`, fix: 'Write 120–160 characters that say what visitors find here; it is the text under your link in Google.' },
    { id: 'social', ok: social.length > 0, title: 'Social pages linked', detail: social.length ? `${social.length} linked in the footer and told to search engines.` : 'No social pages yet.', fix: 'Create pages for the site (X, Reddit, Telegram…), link them to the site, and add them under “Social pages” above.' },
    { id: 'videos', ok: n >= 50 ? true : n ? null : false, title: 'Enough videos', detail: `${n.toLocaleString('en')} public video${n === 1 ? '' : 's'}.`, fix: 'Sites with many good pages rank better. Keep adding videos regularly; each one gets its own page in the sitemap.' },
    { id: 'titles', ok: n ? pct(shortTitle) <= 5 : null, title: 'Descriptive video titles', detail: `${shortTitle} video${shortTitle === 1 ? ' has' : 's have'} a title under 15 characters.`, fix: 'Titles are what people search for. Rename short ones (Videos → edit) to say what is in the video.' },
    { id: 'dupes', ok: n ? pct(dupes) <= 2 : null, title: 'No duplicate titles', detail: `${dupes} video${dupes === 1 ? ' shares' : 's share'} a title with another.`, fix: 'Google shows only one of several pages with the same title. Make each title different.' },
    { id: 'pictures', ok: n ? noPicture === 0 : null, title: 'Every video has a picture', detail: `${noPicture} without a picture${lowPictures ? `, ${lowPictures} with a small one` : ''}.`, fix: 'Use Videos → “Make all HD” to find sharp pictures. Pictures appear in Google Images and video results.' },
    { id: 'categories', ok: n ? pct(noCategory) <= 10 : null, title: 'Videos are in categories', detail: `${noCategory} video${noCategory === 1 ? ' is' : 's are'} not in a category.`, fix: 'Use Videos → “Auto-categorise”. Category pages rank for broad searches and link to every video.' },
    { id: 'built-in', ok: true, title: 'Built in: page tags, structured data, sitemap, robots.txt', detail: 'Every page has its own title (“Video | Site”), description, main address and preview picture; video pages describe the video for Google (VideoObject); sitemap.xml updates when videos change; robots.txt keeps /admin out; the admin area needs a sign-in on the server.' },
  ];
  const sample = videos.find((v) => !v.sample);
  const samplePage = sample ? origin + videoPath(sample) : `${origin}/`;
  const tests = [
    { label: 'Rich Results Test (a video page)', url: `https://search.google.com/test/rich-results?url=${encodeURIComponent(samplePage)}` },
    { label: 'PageSpeed Insights (home page)', url: `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(`${origin}/`)}` },
    { label: 'PageSpeed Insights (a video page)', url: `https://pagespeed.web.dev/analysis?url=${encodeURIComponent(samplePage)}` },
    { label: 'Schema validator (a video page)', url: `https://validator.schema.org/#url=${encodeURIComponent(samplePage)}` },
    { label: 'Google: pages of this site already listed', url: `https://www.google.com/search?q=${encodeURIComponent(`site:${host}`)}` },
  ];
  const scored = checks.filter((c) => c.ok !== null);
  const score = scored.length ? Math.round((scored.filter((c) => c.ok).length / scored.length) * 100) : 0;
  return { checks, score, tests, samplePage };
}
