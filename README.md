# Kamo's sites: afroflix.site

One repository, one server, one domain. It holds everything I run on the web:

| Address | What it is | Who it is for |
|---|---|---|
| **`/`** | **Afroflix**: a video directory. Visitors search and browse; each video has its own page, then a click opens it on its original site | Visitors |
| **`/me`** | **My projects**: my portfolio and GitHub project manager, with a drive and an AI assistant | Visitors (showcase) and me (manage) |
| **`/hub`** | **Apps hub**: a landing page about me with all my apps | Visitors |
| **`/budget`** | **Household budget**: a single-page budgeting tool | Me |
| **`/admin`** | **Admin panel** for the video site: videos, categories, ads, users, settings, analytics | Me |

It replaces the separate portfolio repositories (`portfolio`, `kamo-portfolio-ai`): their purpose now lives at `/me` and `/budget`.

**Stack:** React 19 + Vite + Tailwind front end, Express 5 back end, MongoDB in production (a local `data.json` file in development). Hosted on Render.

## Status (2 Dec 2026)

- **Live and merged:** everything in the table above.
- **Tested** with API checks and browser runs on phone and desktop (video pages, search, SEO pages, admin, sign-up gate, `/me` as visitor and owner).
- **Needs settings on Render** to be fully on: optionally `GITHUB_TOKEN` (private repos in my owner view), and `APP_URL=https://afroflix.site` (or unset).

## Video site (`/`)

- Home: a rotating hero (edit it in Admin → Home hero), Trending, rows that keep people scrolling, categories and topics worked out from the videos themselves, and smart sorting.
- Video pages with likes, tags and similar videos; leaving for the original site asks visitors to sign up first.
- Whole-site search with suggestions; sharp thumbnails.
- **Video catalog** (`/catalog`): server-side Eporner v2 and RedTube search with 10-minute response caching, source fallback, paging and official embed playback. An 18+ confirmation is required before catalog requests are made.
- Search engines get fully rendered pages, sitemaps, structured data, an RSS feed and instant IndexNow pings. Pages load on demand and data is sent compressed.
- Admin: bulk video tools, add-from-URL (fills title, picture and details), optional OpenRouter AI suggestions for cleaning video metadata, ads with adjustable sizes and partner JSON feeds, analytics (traffic and engagement), sample content to preview a full site.
- Advertising enquiries go through MasterAPI (`MASTERAPI_URL`, `MASTERAPI_KEY`).

## My projects (`/me`)

My portfolio and project manager, connected to my GitHub account (`GITHUB_USER`, default `kamogelomosiah-code`):

- **Projects** (`/me`): every repository as a card with a preview of the live site, an up/down check with response time, language and last update. Quick numbers, search and filters (live, down, this month).
- **Project page** (`/me/p/<repo>`): when it was made, languages, README, releases and a changelog from the commits. Signed in as admin: set the live address, add a note, pin or hide a project.
- **Drive** (`/me/drive`): files in folders (up to 25 MB each), each public (visitors see it) or private (only me).
- **API** (`/me/api`, owner): your own data API at `/api/v1` backed by MongoDB. Create services (named record sets), CRUD them with filters/sort/paging, make a service publicly readable or open for form posts, and issue keys limited to some services. Client: `<script src="/api/v1/sdk.js">` → `new KamoAPI({url, key}).collection('todos').create({...})`.

GitHub data is cached for 10 minutes and live sites are checked every 5 minutes. Without `GITHUB_TOKEN` GitHub allows 60 requests an hour, which the cache keeps well within; with a token you get 5,000 and your private repos in the owner view.

## Apps hub (`/hub`) and budget (`/budget`)

`hub/index.html` and `budget/index.html` are single static files served by this server. To add or change an app on the hub, edit the `APPS` list near the top of the script in `hub/index.html`.

## Settings

| Setting | What it does |
|---|---|
| `APP_SECRET_KEY` | Opens `secrets.sealed` (database address and admin login). Required in production |
| `APP_URL` / `SITE_URL` | The site's public address; defaults to `https://afroflix.site` in production |
| `GITHUB_USER` | Whose repositories `/me` shows (default `kamogelomosiah-code`) |
| `GITHUB_TOKEN` | Optional read-only GitHub token: higher limits and private repos for the owner |
| `ME_PASSWORD` | The password that opens `/me` (Projects, Drive, API). The signed-in admin always gets in; without it set, only the admin can open `/me` |
| `MASTERAPI_URL`, `MASTERAPI_KEY` | Advertising enquiries through MasterAPI |
| `OPENROUTER_API_KEY` | Optional server-only key for the admin video metadata cleanup assistant |
| `OPENROUTER_MODEL` | Optional OpenRouter model override (default `openai/gpt-4o-mini`) |

## Run locally

```bash
npm install
cp .env.example .env          # then put your APP_SECRET_KEY in it (see "Secrets")
npm run dev                   # http://localhost:3000
```

Without a database, local development uses a `data.json` file (git-ignored). Production never does; it refuses to start without MongoDB.

## Secrets (database URI and admin login)

The repo is public, so credentials are not in the code. They live in `secrets.sealed`, which is encrypted with AES-256-GCM and is safe to commit.
The only key that opens it is `APP_SECRET_KEY`, which stays in your host's environment and in your `.env` (git-ignored).

```bash
# 1. make a key (save it somewhere safe; you need the same value on your host)
npx tsx scripts/seal-secrets.ts --generate-key

# 2. seal your settings (run this whenever you change them)
APP_SECRET_KEY=<key> MONGODB_URI='mongodb+srv://…' MONGODB_DB=elysian \
ADMIN_USERNAME=administer ADMIN_PASSWORD='…' ADMIN_PIN='<your 6 digits>' npm run seal
```

Any setting also present as a normal environment variable overrides the sealed value.

## Deploy (e.g. Render)

- Build command: `npm install && npm run build`
- Start command: `npm start`
- Environment variables: `APP_SECRET_KEY` (required) and `APP_URL` (required for passkeys: the site's public address, e.g. `https://yoursite.com`). No email service is needed.
- MongoDB Atlas → **Network Access**: allow your host's outbound IPs (or `0.0.0.0/0`).

## Checking the database

```bash
npm run check:db          # runs the database self-test (uses a temporary collection and removes it)
npm run dev               # in one terminal
npm run test:api          # in another: runs the whole site through its API and tidies up after itself
```

`check:db` uses your `MONGODB_URI` if one is set (from the environment or `secrets.sealed`), otherwise the local file.

## Admin (`/admin`)

| Section | What you can do |
| --- | --- |
| Overview | Counts, most-viewed videos, system status (database, sign-in) |
| Videos | Search, filter (shown / hidden / trending / category), add, edit, delete, show/hide, trending, move category — tick rows or select all matching; **Import from CSV** or **Export** |
| Add from URL | Paste up to 25 links to video pages; the title, thumbnail, description and length each page publishes are read for you to check, edit and add (pages listing several videos give one row each). The Eporner manager browses searchable categories and paginated performers, tests the upstream API connection, filters API search results by returned metadata, supports multi-page selection, duplicate-aware review, source-status checks, import progress and retries. Only explicitly confirmed queue items are imported. Also **Fetch details** in the video form |
| Categories | Home-page categories, order, matching tags |
| Ads | Four fixed ad spaces (top banner 970×90, in-feed card 1280×720, mid banner 970×250, footer 728×90). Image, sandboxed HTML, AdSense or server-fetched partner JSON feeds, optional start/end dates, shown and click counts, and a map of what's in each space. Empty spaces can show “Advertise here” |
| Users | Roles, verified, suspend, reset password, delete |
| Site settings | Name, home headline, announcement bar, maintenance mode, sign-ups, 18+ gate, SEO, ads, legal pages |
| Activity log | Who changed what |
| My account | Your name, photo, password and PIN |

CSV imports are available from **Admin → Videos → More → Import from CSV**. Use a header row with at least `title` and `link` (also accepts `url`); optional columns include `thumbnail`, `description`, `category`, `tags`, `actors`, `duration`, `creator`, `views`, `published`, `featured`, `studio`, `quality`, and source metadata. Quoted CSV values can contain commas or line breaks. Choose whether existing videos are skipped, updated, or added as duplicates. Safety matching is applied on the server, so blocked videos remain unpublished.

## Sign-in PIN and password reset

Set `ADMIN_PIN` to 6 digits to require a PIN after the password. Blank keeps the PIN already saved; only `off` removes it. A value set on the host wins over `secrets.sealed`.

If `ADMIN_PASSWORD` is configured, it replaces the admin password at every restart, so update it there too.

## Sign-up, passkeys and password hints

- **Sign-up** asks for the details, an optional **password hint**, then a **passkey** saved on the device (fingerprint, face or screen lock). The account is only created once the passkey is saved, so everyone can get back in without email.
- **Sign in** with a passkey (no password) or with the password. Admin accounts always use a password and PIN, and cannot use passkeys.
- **Forgot password** shows the hint saved at sign-up. Then sign in with the passkey and choose a new password on the account page (no old password is needed right after a passkey sign-in).
- **My account** lists passkeys (add one on another device, or remove one; the last one stays) and lets people change their hint.
- The hint is shown to anyone who types the account's email on the Forgot password page, so it must never contain the password. Requests are rate limited.
- Accounts made before passkeys existed have no passkey yet: they can add one from My account. Without a passkey or hint, an admin has to reset the password (Admin → Users).
- Passkeys only work on the site's own address (`APP_URL`), over HTTPS (or `localhost` in development).

## Project layout

```
server/   Express API: auth, public routes, admin routes, storage, sealed secrets
shared/   Types, password rules and video validation shared by server and browser
src/      React app: pages/ (home, sign-in, account), admin/ (admin panel), components/, lib/
scripts/  seal-secrets, check-db, check-api
docs/     ENHANCEMENT_PLAN.md — roadmap
```
