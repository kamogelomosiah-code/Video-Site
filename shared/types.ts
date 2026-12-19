import type { Focus } from './image';
// Data shapes shared by the server and the browser.
// Field names match the existing MongoDB collections so old data keeps working.

export type Role = 'CONSUMER' | 'CREATOR' | 'PROFESSIONAL' | 'ADMIN';

export interface User {
  id: string;
  name: string;
  username?: string;
  email?: string;
  role: Role;
  verified: boolean;
  disabled?: boolean;
  avatarUrl?: string;
  bio?: string;
  /** The password hint from sign-up: shown on the Forgot password page. Never the password itself. */
  hint?: string;
  /** How a member signs in: a 6-digit PIN (new accounts) or an older password. Admins always use a password. */
  authKind?: 'pin' | 'password';
  /** True once the person has chosen their security questions (used to reset a forgotten PIN). */
  hasQuestions?: boolean;
  createdAt?: string;
}

/** A video as stored. Visitors are sent to `externalUrl` (the original site) when they click it. */
export interface Video {
  id: string;
  title: string;
  externalUrl: string;
  thumbnailUrl?: string;
  /** Which part of the thumbnail shows, and how far it is zoomed. */
  thumbFocus?: Focus;
  description?: string;
  category?: string;
  tags?: string[];
  actors?: string[];
  duration?: string;
  creatorName?: string;
  views?: number;
  likes?: number;
  dislikes?: number;
  published?: boolean;
  /** Pinned to the top of the Trending row. */
  featured?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** What the public site is allowed to see (no outgoing link — visitors go through /go/:id). */
export type PublicVideo = Pick<Video, 'id' | 'title' | 'thumbnailUrl' | 'thumbFocus' | 'likes' | 'dislikes' | 'category' | 'tags' | 'actors' | 'duration' | 'views' | 'creatorName' | 'featured' | 'createdAt'>;

/** Everything the video page shows. */
export type VideoDetail = PublicVideo & {
  description: string;
  /** The website the video is on, e.g. "youtube.com". */
  source: string;
  categoryName: string;
};

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string;
  coverUrl?: string;
  coverFocus?: Focus;
  thumbnailUrl?: string;
  thumbFocus?: Focus;
  order: number;
  active: boolean;
  tags?: string[];
}

export interface AdUnit {
  id: string;
  name: string;
  slot: string;
  type: 'image' | 'html' | 'adsense' | 'feed' | 'network';
  /** Ad network banner (type "network"): the Format ID, e.g. 2033006. Uses the AD Code in Admin → Ads. */
  bannerId?: string;
  /** Ad network spot (type "network", zone true): the AD Code's own ad spot fills this space when no ad of yours runs. */
  zone?: boolean;
  /** Partner feed (type "feed"): a JSON address on one of your other sites, read on the server. */
  feedUrl?: string;
  feedPath?: string;
  feedKeyHeader?: string;
  feedKey?: string;
  enabled: boolean;
  imageUrl?: string;
  /** Which part of the banner shows, and how far it is zoomed. */
  imageFocus?: Focus;
  targetUrl?: string;
  htmlSnippet?: string;
  adsenseSlotId?: string;
  weight?: number;
  impressions?: number;
  clicks?: number;
  /** Optional schedule, YYYY-MM-DD (inclusive). */
  startsAt?: string;
  endsAt?: string;
}

export interface ActivityLog {
  id: string;
  actionType: string;
  userId?: string;
  details: string;
  timestamp: string;
}

/** Everything an admin can change in Site Settings. All of it is used by the public site. */
export interface SiteSettings {
  siteName: string;
  heroHeadline: string;
  heroSubtext: string;
  /** Rotate the pinned / trending videos as big pictures at the top of the home page. */
  heroSlides: boolean;
  /** The small attention-grabbing label on those pictures. */
  heroCallout: string;
  announcementBanner: string;
  announcementLink: string;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  ageGateEnabled: boolean;
  ageGateMessage: string;
  allowRegistration: boolean;
  /** Visitors must sign up (free) or sign in before going to a video's original website. */
  requireSignupToWatch: boolean;
  metaTitle: string;
  metaDescription: string;
  /** The code from Google Search Console (the content="…" part of its HTML tag). */
  googleSiteVerification: string;
  /** The code from Bing Webmaster Tools. */
  bingSiteVerification: string;
  /** The site's own social pages (one link per line). Linked in the footer and told to search engines as the same brand. */
  socialLinks: string;
  footerText: string;
  contactEmail: string;
  privacyPolicy: string;
  termsOfService: string;
  adsEnabled: boolean;
  /** Show an ad window (space “Before the video”) when a visitor taps Watch. */
  adWatchBreak: boolean;
  adsenseClientId: string;
  adsTxtContent: string;
  /** The ad network's AD Code, pasted as the network gives it: its script (added to every public page), and its ad spot(s) and start-up call. */
  adNetworkCode: string;
  /** Fill ad spaces that have no ad of yours running with the network's own ad spot from the AD Code. */
  adNetworkFill: boolean;
  /** Any ad/analytics script or code pasted as given; added to the <head> of every public page. */
  adHeadCode: string;
  /** Web-push service worker: its file name (served at the site's root, e.g. /abc123.js) and contents. */
  adServiceWorkerName: string;
  adServiceWorkerCode: string;
  /** Switches: the AD Code on pages, the service worker, and the two built-in banner spaces with their Format IDs. */
  adNetworkEnabled: boolean;
  adServiceWorkerOn: boolean;
  adBanner250On: boolean;
  adBanner250Id: string;
  adBanner100On: boolean;
  adBanner100Id: string;
  /** Show an "Advertise here" box in ad spaces that have no ad running. */
  adsShowPlaceholders: boolean;
  adsPlaceholderText: string;
  /** Where the "Advertise here" box links (a page, https:// link or mailto:). Falls back to the contact email. */
  adsContactLink: string;
  /** Your own sizes for the ad spaces, as JSON: { "home_top": { "w": 970, "h": 90, "mw": 320, "mh": 100 } }. Blank = the defaults. */
  adSizes: string;
  /** Light or dark site, or "auto" to follow each visitor's device setting. */
  themeMode: 'dark' | 'light' | 'auto';
  /** The accent colour (buttons, highlights, links), as #rrggbb. */
  accentColor: string;
  /** The site icon (browser tab, header, home-screen): an image link or an uploaded image. Blank = the default. */
  siteIcon: string;
}

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'Elysian',
  heroHeadline: 'Find something to watch',
  heroSubtext: 'Tap a video to see what it is about, then watch it on the original site.',
  heroSlides: true,
  heroCallout: 'Trending now',
  announcementBanner: '',
  announcementLink: '',
  maintenanceMode: false,
  maintenanceMessage: "We're making some improvements. Please check back soon.",
  ageGateEnabled: true,
  ageGateMessage:
    'This website contains age-restricted material intended for adults only. By entering you confirm you are at least 18 years old (or the age of majority where you live) and that viewing such content is legal for you.',
  allowRegistration: true,
  requireSignupToWatch: true,
  metaTitle: '',
  metaDescription: 'Search and discover videos.',
  googleSiteVerification: '',
  bingSiteVerification: '',
  socialLinks: '',
  footerText: '',
  contactEmail: '',
  privacyPolicy: '',
  termsOfService: '',
  adsEnabled: true,
  adWatchBreak: true,
  adsenseClientId: '',
  adsTxtContent: '',
  // The ad network's AD Code: its script goes on every page, and its ad spot fills empty ad spaces (turn ads off with "Show ads").
  adNetworkCode: '<script async type="application/javascript" src="https://a.magsrv.com/ad-provider.js"></script><ins class="eas6a97888e10" data-zoneid="6130652" data-keywords="keywords" data-sub="123450000" data-block-ad-types="0" data-ex-av="name"></ins><script>(AdProvider = window.AdProvider || []).push({"serve": {}});</script>',
  adNetworkFill: true,
  adHeadCode: '',
  adServiceWorkerName: '',
  adServiceWorkerCode: '',
  adNetworkEnabled: true,
  adServiceWorkerOn: true,
  adBanner250On: true,
  adBanner250Id: '2033006',
  adBanner100On: true,
  adBanner100Id: '2033007',
  adsShowPlaceholders: true,
  adsPlaceholderText: 'Advertise here',
  adsContactLink: '',
  adSizes: '',
  themeMode: 'dark',
  accentColor: '#f59e0b',
  siteIcon: '',
};

/**
 * The ad spaces on the site. Each one is a fixed box with a set shape, so the page layout
 * never jumps and advertisers know exactly what size to supply.
 */
export const AD_SLOTS = [
  { id: 'home_top', label: 'Top banner', where: 'Home page, under the search box', size: '970 × 90', width: 970, ratio: 970 / 90, w: 970, h: 90, mw: 320, mh: 100 },
  { id: 'home_infeed', label: 'In-feed card', where: 'Home page, inside the video grid (looks like a video)', size: '1280 × 720', width: 1280, ratio: 16 / 9, w: 1280, h: 720, mw: 1280, mh: 720 },
  { id: 'home_mid', label: 'Mid banner', where: 'Home page and video pages, between rows of videos', size: '970 × 250', width: 970, ratio: 970 / 250, w: 970, h: 250, mw: 300, mh: 250 },
  // The ad network's own banner shapes. They show the network's banner automatically (Format IDs in Admin → Ads) until you add your own ad to the space.
  { id: 'banner_300x250', label: 'Banner 300×250', where: 'Video pages (after “Up next”) and further down the home page', size: '300 × 250', width: 300, ratio: 300 / 250, w: 300, h: 250, mw: 300, mh: 250 },
  { id: 'banner_300x100', label: 'Banner 300×100', where: 'Video pages, under the tags', size: '300 × 100', width: 300, ratio: 3, w: 300, h: 100, mw: 300, mh: 100 },
  // Shown in a window when a visitor taps Watch, just before they leave for the original site.
  { id: 'watch_interstitial', label: 'Before the video', where: 'A window shown when a visitor taps Watch, just before they go to the original site', size: '300 × 250', width: 300, ratio: 300 / 250, w: 300, h: 250, mw: 300, mh: 250 },
  { id: 'footer', label: 'Footer banner', where: 'Every page, above the footer', size: '728 × 90', width: 728, ratio: 728 / 90, w: 728, h: 90, mw: 320, mh: 100 },
] as const;

export interface AdSize { w: number; h: number; mw: number; mh: number }
export const AD_SIZE_LIMITS = { minW: 100, maxW: 2000, minH: 30, maxH: 1200 };

/** Reads the admin's own sizes (settings.adSizes), keeping only sensible numbers. */
export function parseAdSizes(raw: string | undefined): Partial<Record<AdSlotId, AdSize>> {
  let j: any;
  try { j = raw ? JSON.parse(raw) : {}; } catch { return {}; }
  const out: Partial<Record<AdSlotId, AdSize>> = {};
  const { minW, maxW, minH, maxH } = AD_SIZE_LIMITS;
  const n = (v: unknown, lo: number, hi: number) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x >= lo && x <= hi ? x : 0; };
  for (const s of AD_SLOTS) {
    const v = j?.[s.id];
    if (!v || typeof v !== 'object') continue;
    const size = { w: n(v.w, minW, maxW) || s.w, h: n(v.h, minH, maxH) || s.h, mw: n(v.mw, minW, maxW) || s.mw, mh: n(v.mh, minH, maxH) || s.mh };
    if (size.w !== s.w || size.h !== s.h || size.mw !== s.mw || size.mh !== s.mh) out[s.id] = size;
  }
  return out;
}

/** The size of an ad space right now: the admin's choice or the default, for phones or larger screens. */
export function adSlotSize(slot: AdSlotId, adSizes: string | undefined, phone: boolean): { width: number; height: number; ratio: number; label: string } {
  const d = AD_SLOTS.find((s) => s.id === slot)!;
  const c = parseAdSizes(adSizes)[slot] || { w: d.w, h: d.h, mw: d.mw, mh: d.mh };
  const [width, height] = phone ? [c.mw, c.mh] : [c.w, c.h];
  return { width, height, ratio: width / height, label: `${width} × ${height}` };
}

export type AdSlotId = (typeof AD_SLOTS)[number]['id'];

export interface AdminStats {
  videos: number;
  published: number;
  drafts: number;
  users: number;
  categories: number;
  totalViews: number;
  topVideos: Array<{ id: string; title: string; views: number }>;
  recentActivity: ActivityLog[];
  system: {
    storage: 'mongodb' | 'json';
    database: string;
    adminPin: boolean;
  };
}
