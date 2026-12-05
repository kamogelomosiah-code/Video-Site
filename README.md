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
- Search engines get fully rendered pages, sitemaps, structured data, an RSS feed and instant IndexNow pings. Pages load on demand and data is sent compressed.
- Admin: bulk video tools, add-from-URL (fills title, picture and details), ads with adjustable sizes, analytics (traffic and engagement), sample content to preview a full site.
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
| `MASTERAPI_URL`, `MASTERAPI_KEY` | Advertising enquiries through MasterAPI |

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
- Environment variables: `APP_SECRET_KEY` (required), `APP_URL`, and one email option (`SMTP_*`, `RESEND_API_KEY` or `SENDGRID_API_KEY`).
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
| Overview | Counts, most-viewed videos, system status (database, email, sign-in) |
| Videos | Search, filter (shown / hidden / trending / category), add, edit, delete, show/hide, trending, move category — tick rows or select all matching; **Export** |
| Add from URL | Paste up to 25 links to video pages; the title, thumbnail, description and length each page publishes are read for you to check, edit and add (pages listing several videos give one row each). Also **Fetch details** in the video form |
| Import | Upload a JSON or JSON-lines file of any size: it's checked first with row-by-row problems, then saved in batches of 500 with a progress bar and a downloadable problem list |
| Categories | Home-page categories, order, matching tags |
| Ads | Four fixed ad spaces (top banner 970×90, in-feed card 1280×720, mid banner 970×250, footer 728×90). Image, HTML or AdSense ads, optional start/end dates, shown and click counts, and a map of what's in each space. Empty spaces can show “Advertise here” |
| Users | Roles, verified, suspend, reset password, delete |
| Site settings | Name, home headline, announcement bar, maintenance mode, sign-ups, 18+ gate, SEO, ads, legal pages |
| Activity log | Who changed what |
| My account | Your name, photo, password and PIN |

## Sign-in PIN and password reset

Set `ADMIN_PIN` to 6 digits to require a PIN after the password. Blank keeps the PIN already saved; only `off` removes it. A value set on the host wins over `secrets.sealed`.

Password reset emails a 6-digit code (15 minutes, 5 tries). Accounts with a PIN then sign in again with the new password and PIN. If `ADMIN_PASSWORD` is configured, it replaces the admin password at every restart, so update it there too.

## Importing videos

Each video needs a `title` and a `link` (the address of the original video). Accepted names include `url`, `thumbnail`, `name`, `creator`, `tags` (list or comma-separated), `duration` (seconds or `12:30`), `published`.

```json
[
  { "title": "Sunset Session", "link": "https://www.example.com/watch/sunset", "thumbnail": "https://…/t.jpg",
    "category": "Glamour", "tags": "sunset, beach", "duration": 750, "creator": "Studio K" }
]
```

Import modes: **Skip** videos already on the site (safe to repeat), **Update** them with the file's values, or **Add** everything again. Videos match by `id` or by the same link.

## Password reset

Users enter their email, receive a 6-digit code by email (valid 15 minutes, 5 tries, single use), then choose a new password and are signed in. Email is sent by `server/mail/mailer.js` through SMTP, Resend or SendGrid. Without one, codes are printed in the server log.

## Project layout

```
server/   Express API: auth, public routes, admin routes, storage, sealed secrets
shared/   Types, password rules and video validation shared by server and browser
src/      React app: pages/ (home, sign-in, account), admin/ (admin panel), components/, lib/
scripts/  seal-secrets, check-db, check-api
docs/     ENHANCEMENT_PLAN.md — roadmap
```
