/**
 * Always-on front door for the site (Cloudflare Worker, free plan).
 *
 * Render's free plan puts the server to sleep after 15 minutes, and waking it takes about a minute.
 * This Worker sits in front of it:
 *   - every good page it sees is remembered;
 *   - if the server is asleep, slow or erroring, the remembered copy is served instantly (so Googlebot,
 *     visitors and link previews never meet an error), and the server is woken in the background;
 *   - if a page was never remembered, a small page is served with status 503 + Retry-After, which tells
 *     Google "come back soon" without dropping the page from its index.
 *   - search-engine crawlers get the remembered copy straight away and the copy is refreshed behind
 *     their back, so a crawl never waits on a sleeping server.
 * Sign-in, admin and API calls always go to the real server (they need it awake and are never remembered).
 */

const ORIGIN = 'https://REPLACE-WITH-YOUR-SERVICE.onrender.com'; // your Render address (see edge/README.md)
const WAIT_MS = 8000;                    // how long a visitor waits for the server before the saved copy is used
const KEEP_SECONDS = 60 * 60 * 24 * 30;  // saved pages are kept for 30 days
const FRESH_SECONDS = 60 * 5;            // a saved copy younger than this is served without asking the server
const BOT = /googlebot|bingbot|duckduckbot|yandex|baiduspider|applebot|facebookexternalhit|twitterbot|linkedinbot|slackbot|whatsapp|telegrambot|google-inspectiontool|storebot|adsbot|petalbot|semrush|ahrefs/i;
const LIVE = /^\/(api|admin|me|uploads|reset)(\/|$)/; // never saved, never answered from a saved copy

export default {
  async fetch(request, env, ctx) {
    const origin = (env && env.ORIGIN) || ORIGIN;
    const url = new URL(request.url);
    const target = origin.replace(/\/+$/, '') + url.pathname + url.search;

    // Anything that isn't a plain page view goes straight through.
    const plain = (request.method === 'GET' || request.method === 'HEAD') && !LIVE.test(url.pathname);
    if (!plain) return passThrough(request, target);

    const cache = caches.default;
    const key = new Request(url.origin + url.pathname + url.search, { method: 'GET' });
    const saved = await cache.match(key);
    const isBot = BOT.test(request.headers.get('user-agent') || '');
    const age = saved ? (Date.now() - Number(saved.headers.get('x-saved-at') || 0)) / 1000 : Infinity;

    // 1) A crawler, or a recent copy: answer from the saved copy and refresh it behind the scenes.
    if (saved && (isBot || age < FRESH_SECONDS)) {
      if (age >= FRESH_SECONDS) ctx.waitUntil(refresh(request, target, key, cache));
      return served(saved, 'saved');
    }

    // 2) Ask the real server, but not for too long.
    try {
      const res = await fetchWithin(request, target, WAIT_MS);
      if (res.status < 500) {
        if (res.status === 200) ctx.waitUntil(remember(cache, key, res.clone()));
        return withoutCookies(res);
      }
      throw new Error('server error ' + res.status);
    } catch {
      // The server is asleep, slow or down. Wake it up in the background for the next visitor.
      ctx.waitUntil(wake(origin));
      if (saved) return served(saved, 'saved');
      return holdingPage(url);
    }
  },
};

function passThrough(request, target) {
  return fetch(new Request(target, request));
}

async function fetchWithin(request, target, ms) {
  const headers = new Headers(request.headers);
  headers.delete('cookie'); // pages are the same for everyone; cookies would only block saving them
  headers.set('x-forwarded-host', new URL(request.url).host);
  return fetch(target, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(ms) });
}

async function refresh(request, target, key, cache) {
  try {
    const res = await fetchWithin(request, target, 55000);
    if (res.status === 200) await remember(cache, key, res);
  } catch { /* the saved copy stays */ }
}

async function remember(cache, key, res) {
  const body = await res.arrayBuffer();
  const headers = new Headers(res.headers);
  for (const h of ['set-cookie', 'clear-site-data', 'content-length']) headers.delete(h);
  headers.set('x-saved-at', String(Date.now()));
  headers.set('cache-control', `public, max-age=${KEEP_SECONDS}`);
  await cache.put(key, new Response(body, { status: 200, headers }));
}

function served(saved, how) {
  const headers = new Headers(saved.headers);
  headers.set('x-served-from', how);
  headers.set('cache-control', 'public, max-age=0, must-revalidate');
  headers.delete('x-saved-at');
  return new Response(saved.body, { status: 200, headers });
}

function withoutCookies(res) {
  const out = new Response(res.body, res);
  out.headers.delete('clear-site-data');
  return out;
}

function wake(origin) {
  return fetch(origin.replace(/\/+$/, '') + '/api/health', { signal: AbortSignal.timeout(100000) }).catch(() => {});
}

/** A page that was never saved while the server sleeps: 503 + Retry-After means "temporary" to search engines. */
function holdingPage(url) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Back in a moment</title>
<meta http-equiv="refresh" content="20"></head>
<body style="font-family:system-ui,sans-serif;background:#09090b;color:#e4e4e7;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center">
<main><h1>Waking up…</h1><p>The site is starting. This page reloads by itself in a few seconds.</p><p><a style="color:#fbbf24" href="${url.pathname}">Try again now</a></p></main></body></html>`;
  return new Response(html, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '120', 'cache-control': 'no-store' } });
}
