# Always-on front door (Cloudflare Worker, free)

Render's free plan sleeps the server after 15 minutes; waking takes about a minute, and Googlebot can give up
waiting. `worker.js` sits in front of the site and keeps every page reachable:

| Situation | What visitors and crawlers get |
|---|---|
| Server awake | The live page (and a copy is saved) |
| Server asleep / slow (>8 s) / erroring | The saved copy, instantly; the server is woken in the background |
| Crawler (Googlebot, Bing, link previews…) | The saved copy straight away, refreshed behind the scenes |
| Page never saved + server asleep | A small "waking up" page with `503` + `Retry-After` (search engines retry; nothing is dropped) |
| `/api`, `/admin`, `/me`, uploads | Always the real server, never saved |

It also covers `robots.txt` and the sitemaps. The `.github/workflows/keep-awake.yml` ping stays useful: together
the server is usually awake *and* the Worker covers the gaps.

## Set up (about 10 minutes, free)

1. Create a free Cloudflare account and add the domain `afroflix.site` (change its nameservers at the registrar).
   Keep DNS pointing to Render (orange cloud on).
2. In this folder: `npx wrangler login`, then set `ORIGIN` in `wrangler.toml` to your Render address
   (e.g. `https://afroflix.onrender.com`), uncomment `routes`, and run `npx wrangler deploy`.
3. Make Render accept the domain as usual (custom domain stays on the Render service).
4. Visit a few pages once (or let the crawler do it). Every page you open is saved; to save everything,
   open `/sitemap.xml` links with a crawler tool such as `wget --spider`.
5. Check: stop/suspend the Render service, open the site — pages you visited still load.

Notes: saved copies live in Cloudflare's cache per data centre (free, no KV needed); a page first requested in a
new region while the server sleeps gets the "waking up" page. Copies are kept 30 days.
