# Elysian

A simple video directory. Visitors search, browse and click a video to open it on its original website.
Admins sign in to manage every video, category, ad, user and setting. React + Vite front end, Express + MongoDB back end.

## Where this project is now (27 Nov 2026)

**Status: feature-complete v2, ready to deploy once MongoDB and the admin login are set on the host.** Suggested GitHub name: `elysian-video-site`.

| | |
|---|---|
| **Works and tested** | Search, Trending, video grid, click-through to the original site, 18+ gate, sign-up / sign-in, password reset by email code, four ad spaces with schedules, and an admin panel: videos (add, edit, hide, Trending, bulk actions, 1,200-row import), **Add from URL** scraper, categories, ads, users, site settings, activity log |
| **Phone admin** | The videos list is card-based on phones (tap to edit, one-tap Shown/Hidden and Trending, select mode, full-screen editor) |
| **Tested with** | API checks (`npm run test:api`), database checks (`npm run check:db`) and browser runs of the admin (27 checks), public site (23) and phone admin (21) during development. The browser scripts are not in the repo yet |
| **Not verified from the build environment** | Connecting to **MongoDB Atlas**, real email delivery (tested with a local mail sink; Render's free plan may block SMTP, so use Resend there), scraping real external sites |

**Connected to MasterAPI (the shared backend), for advertising enquiries only.** The "Advertise here" boxes now lead to `/advertise`, a short enquiry form. The enquiry is sent to MasterAPI, which saves it and emails it to this site's contact address (set it on the app in the MasterAPI console). It needs `MASTERAPI_URL` and `MASTERAPI_KEY` on the server; without them the form says enquiries aren't set up. A link set in Site settings → Ads still wins. Only enquiries that are valid count toward the limit of 3 per address per hour. Tested in a browser on phone and desktop, including MasterAPI being down.

**Everything else stays on this site's own MongoDB on purpose.** Videos, accounts, ads and settings already work well there (38 API checks, 28 database checks), and moving them would add risk for no gain.

**Next:** deploy on Render with `APP_SECRET_KEY` set, confirm the Atlas connection from the admin Overview page, and add a first batch of real videos.

## Apps hub (`/hub`)

`/hub` is a landing page about me with an app-store style list of all my apps. It is one static file, `hub/index.html`,
served by this server, so it works on whatever address you deploy to (the Elysian "Open" button is just `/`). It needs no login and no database.

To add or change an app, edit the `APPS` list near the top of the script in `hub/index.html` (name, description, link, tags). Nothing else needs changing.
Links to my other apps point at their Render addresses. The Household budget lives at `/budget` on this site.

## My projects (`/me`)

Kamo's portfolio and project manager, built into this site:

- **Projects** (`/me`): every GitHub repository as a card with a preview of the live site, an up/down check, language and last update. Each project page shows when it was made, its languages, README and a changelog from the commits. Signed in as admin you can set the live address, add a note, pin or hide a project.
- **Drive** (`/me/drive`): upload files (up to 25 MB each) into folders; each file is public (visitors see it) or private (only you).
- **Ask** (`/me/ask`): an AI that knows you and your projects. Visitors learn about you; signed in, it helps you monitor and manage projects. Works offline from the last loaded data.

Settings (all optional): `GITHUB_USER` (default `kamogelomosiah-code`), `GITHUB_TOKEN` (read-only token: higher limits and your private repos when signed in), `HF_TOKEN` (Hugging Face token for the AI; `HF_MODELS` to pick models). Without `HF_TOKEN` the assistant uses built-in answers.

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
