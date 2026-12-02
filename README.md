<p align="center">
  <img src="public/planda.png" width="96" height="96" alt="Planda's panda logo">
</p>

<h1 align="center">Planda</h1>

<p align="center">
  Notes, pages and to-dos in one calm place. Kind of like Notion, but small, for one person, and yours.<br>
  Run it on your own machine, in Docker, or on Cloudflare's free tier.
</p>

<p align="center">
  <img src="docs/screenshots/notes.png" alt="The Notes page in Planda" width="860">
</p>

---

## What it does

- **Pages inside pages.** Notes is your home page. Make pages in it, and pages inside those (up to three levels). Pages can be moved, copied, sent to the trash and brought back.
- **A real editor** (built on TipTap / ProseMirror). Headings, to-dos, bullets, numbered lists, quotes, callouts, toggles, tables, code blocks, dividers, link cards, a table of contents, and up to three columns side by side. Type `/` for the menu, or just write markdown (`# `, `- [ ] `, `> `, ` ``` `…). Pasting markdown works too.
- **Board view.** Any page can turn into a kanban board: headings are the columns and to-dos are the cards. Drag cards around, filter by `#tag`, and a column called *Done* ticks cards off for you.
- **Appointments.** Today, Upcoming and Inbox are for things with a date. Quick add understands plain words: `Dentist tomorrow 3-4pm`, `Pay rent fri p1`, `Call mom every sunday`.
- **Calendar feed.** Subscribe to your dated tasks from Apple Calendar, Google Calendar or anything else that reads `.ics`.
- **Search** across every page, line and appointment (`/`).
- **Works offline** and installs as an app (PWA). Edits made offline are kept on the device and saved when you're back. If two tabs edit at once, the changes get merged instead of one overwriting the other.
- **Light and dark**, keyboard shortcuts everywhere, and a phone layout that doesn't feel like an afterthought.
- **Demo mode**, so you can poke around with sample data before putting anything real in.
- **Your data is one JSON file** (or one row in D1). You can export it, import it, and read it.

There are no accounts, no analytics and no third-party scripts. It's meant for **one person**. An optional password keeps everyone else out.

## Screenshots

| | |
|---|---|
| ![A page with a callout, a table, two columns and a code block](docs/screenshots/page.png) | ![A page shown as a board](docs/screenshots/board.png) |
| **Pages** with tables, columns, callouts and code | **Board view**, where headings become columns |
| ![The Today view](docs/screenshots/today.png) | ![Notes in dark mode](docs/screenshots/dark.png) |
| **Today**: what's overdue, what's due, what's next | **Dark mode** |
| <img src="docs/screenshots/phone.png" alt="Planda on a phone" width="300"> | ![The password screen](docs/screenshots/password.png) |
| **On a phone** | **The optional password** |

---

## Contents

- [Try it locally (2 minutes)](#try-it-locally)
- [Run it with Docker](#run-it-with-docker)
- [Deploy to Cloudflare (free)](#deploy-to-cloudflare)
- [Run it with plain Node](#run-it-with-plain-node)
- [Settings and environment variables](#settings)
- [Your data, backups and updates](#your-data-backups-and-updates)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [How it's put together](#how-its-put-together)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

---

## Try it locally

You need [Node.js](https://nodejs.org) **20.19 or newer** (22 LTS is a good pick) and git.

```bash
git clone https://github.com/silicondaydream/planda-community.git
cd planda-community
npm install
npm run dev
```

Open http://localhost:5173. The first visit starts in **demo mode** with sample data. Click **Start for real** in the green banner when you want your own empty Planda.

`npm run dev` runs the app and its API together, with hot reload. Your data goes in `data/planda.json`.

## Run it with Docker

This is the easiest way to keep Planda running on a home server, a NAS, a VPS or a Raspberry Pi.

### With Docker Compose (recommended)

```bash
git clone https://github.com/silicondaydream/planda-community.git
cd planda-community
cp .env.example .env        # optional: set PLANDA_PASSWORD in it
docker compose up -d
```

Planda is now on http://localhost:8080 (or `http://<your-server>:8080`). Your data lives in `./data/planda.json` next to the compose file.

To change the port, edit the `ports:` line in `docker-compose.yml` (for example `"3000:8080"`).

### With plain `docker`

```bash
docker build -t planda .
docker run -d --name planda \
  -p 8080:8080 \
  -e PLANDA_PASSWORD='pick-something-long' \
  -v planda-data:/data \
  --restart unless-stopped \
  planda
```

The data is in the `planda-data` volume. To use a folder instead, swap `-v planda-data:/data` for `-v "$PWD/data:/data"`. The container runs as the `node` user (uid 1000), so that folder has to be writable by uid 1000.

### Putting it on the internet

If Planda can be reached from outside your network:

1. **Set `PLANDA_PASSWORD`.** Without it, anyone who finds the address can read and change everything.
2. **Put it behind HTTPS.** Use a reverse proxy like [Caddy](https://caddyserver.com), nginx or Traefik, or a Cloudflare Tunnel. When the proxy sends `X-Forwarded-Proto: https`, Planda marks its cookie `Secure`.

A complete Caddy setup is two lines:

```
planda.example.com {
    reverse_proxy localhost:8080
}
```

## Deploy to Cloudflare

Planda runs as a single [Cloudflare Worker](https://developers.cloudflare.com/workers/), with your data in a [D1](https://developers.cloudflare.com/d1/) database. A personal Planda fits easily in the free plan.

### One click

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/silicondaydream/planda-community)

This copies the repo to your GitHub account, creates the D1 database and deploys it. Afterwards, [set a password](#3-set-a-password) (step 3 below).

### By hand

#### 1. Get the code and log in

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up).

```bash
git clone https://github.com/silicondaydream/planda-community.git
cd planda-community
npm install
npx wrangler login
```

`wrangler login` opens a browser so you can let Wrangler (Cloudflare's CLI, installed by `npm install`) use your account.

#### 2. Deploy

```bash
npm run deploy
```

This builds the app and runs `wrangler deploy`. On the first deploy, Wrangler creates a D1 database called `planda` and binds it to the Worker as `DB`. Planda creates its table the first time it runs, so there's nothing to migrate.

When it's done, Wrangler prints your address, something like `https://planda.<your-subdomain>.workers.dev`.

> Using an older Wrangler that doesn't create the database for you? Run `npx wrangler d1 create planda` first, then copy the `database_id` it prints into `wrangler.jsonc` under `d1_databases`.

#### 3. Set a password

A `workers.dev` address is public, so set a password:

```bash
npx wrangler secret put PLANDA_PASSWORD
```

Type it when asked. It takes effect straight away, with no redeploy. Use a secret (not a plain variable in the dashboard), because plain variables get wiped by the next `wrangler deploy`.

**Want proper sign-in instead?** You can put the Worker behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/) (free for up to 50 users) and log in with an email code or Google. If you do, protect everything **except** `/cal/*` so your calendar app can still read the feed. You can then leave `PLANDA_PASSWORD` unset or keep it as a second lock.

#### 4. Your own domain (optional)

In the Cloudflare dashboard go to **Workers & Pages → planda → Settings → Domains & Routes → Add → Custom domain**, and pick a hostname on a domain you have in Cloudflare (for example `planda.example.com`).

#### Updating a Cloudflare install

```bash
git pull
npm install
npm run deploy
```

Your data stays in D1 across deploys. Keep `name` and the D1 `database_name` in `wrangler.jsonc` as they are, or the Worker won't find its data.

#### Trying the Cloudflare version locally

```bash
cp .dev.vars.example .dev.vars   # optional password for local testing
npm run cf:dev
```

This runs the real Worker with a local D1 at http://localhost:8787.

## Run it with plain Node

No Docker, no Cloudflare. Just Node 20.19+:

```bash
npm install
npm run build
PLANDA_PASSWORD='pick-something-long' npm start
```

That serves everything on http://localhost:8080 and keeps your data in `./data/planda.json`. `npm run build` puts the whole server into a single file, `build/server.mjs`, so you only need `dist/` and `build/` to run it. To keep it running, use systemd, pm2, or whatever you already use.

A minimal systemd unit:

```ini
[Unit]
Description=Planda
After=network.target

[Service]
WorkingDirectory=/opt/planda
ExecStart=/usr/bin/node build/server.mjs
Environment=PORT=8080
Environment=PLANDA_DATA_DIR=/var/lib/planda
Environment=PLANDA_PASSWORD=pick-something-long
Restart=on-failure
User=planda

[Install]
WantedBy=multi-user.target
```

## Settings

### Environment variables

| Variable | Where | Default | What it does |
|---|---|---|---|
| `PLANDA_PASSWORD` | all | *(none)* | Turns on the password screen. Unset means no sign-in. |
| `PLANDA_SECRET` | all | *(none)* | Optional extra secret mixed into the sign-in cookie. |
| `PORT` | Node / Docker | `8080` | Port to listen on. |
| `HOST` | Node / Docker | `0.0.0.0` | Address to listen on. Use `127.0.0.1` behind a local proxy. |
| `PLANDA_DATA_DIR` | Node / Docker | `./data` (Docker: `/data`) | Where `planda.json` is kept. |

On Cloudflare, set `PLANDA_PASSWORD` and `PLANDA_SECRET` with `npx wrangler secret put`. Changing the password signs every device out.

### In the app

**Settings** has the start page, round or square checkboxes, what checking things off does, the nightly clean-up, how long the trash keeps things, full-width pages, the table of contents, the calendar feed, light/dark, demo mode, and backups.

## Your data, backups and updates

- **Where it is:** `data/planda.json` (Node and Docker) or the `docs` table in your D1 database (Cloudflare). It's all one JSON document.
- **Backups:** Settings → Data → **Export backup** downloads a `.json` file. **Import backup** puts one back. Import works across installs, so this is also how you move from Docker to Cloudflare or back.
- **On disk:** copying `planda.json` while Planda runs is safe. Writes go to a temp file first and are then renamed, so the file is never half-written. If the file ever won't parse, Planda moves it aside as `planda.corrupt-N.json` and starts fresh instead of overwriting it.
- **D1:** `npx wrangler d1 export planda --remote --output planda.sql` dumps the database.
- **Size:** one document can be up to 2 MB, which is a lot of text. Settings shows how full it is. Emptying the trash makes room.
- **Updating:** `git pull`, then `docker compose up -d --build`, `npm run deploy`, or `npm run build` and restart. Older data always loads in newer versions.

## Keyboard shortcuts

Press `?` in the app for the full list.

| Keys | |
|---|---|
| `q` / `n` | Add an appointment (or a page/line on Notes) |
| `/` | Search everything |
| `g` then `t` / `u` / `i` / `n` / `s` | Go to Today, Upcoming, Inbox, Notes, Settings |
| `j` / `k` | Next / previous task |
| `x` | Cross off (again to undo) |
| `e` | Open the task |
| `1`–`4` | Priority |
| `t` / `m` | Due today / tomorrow |
| `⇧C` | Clean up crossed-off tasks |
| `⌘Z` / `Ctrl+Z` | Undo (in the editor, and for the last toast outside it) |

In the editor: `/` for the block menu, `⌘/` turn a line into…, `⌘⇧↑` / `⌘⇧↓` move lines, `⌘D` duplicate, `⌘K` add a link, `Tab` / `⇧Tab` indent.

## How it's put together

```
src/
  main.tsx            entry point
  app/                Planda itself (Preact)
    App.tsx           pages, routing, the store
    model.ts          the data shape and normalise() — reads any older shape too
    notes/            the editor: TipTap schema, markdown in/out, columns, tables…
    screens/          Today / Upcoming / Inbox / pages / board / settings
  shared/             the app shell, UI kit, saving (useAppData), merging, offline outbox
  styles/             constants (radii, motion, z-index)
server/
  handler.ts          the whole API, on web-standard Request/Response
  auth.ts             the optional password (signed cookie, nothing stored)
  calendar.ts         the .ics feed
  preview.ts          link-card previews (refuses private addresses)
  fileStore.ts        JSON-file storage (Node / Docker)
  node.ts             the Node server: static files + API
worker/
  index.ts, d1.ts     the Cloudflare Worker and its D1 storage
public/               icons, manifest, service worker, the icon font
```

The front end is [Preact](https://preactjs.com) with [TipTap](https://tiptap.dev) for the editor, built with [Vite](https://vite.dev). Data is saved as one document with a revision number. Each save sends the revision it started from. If something else saved first, the server answers `409` with the newer copy, and the app merges the two (per key and per list item) and tries again. That's how two tabs or two devices can edit at once without losing anything.

The API is tiny:

| | |
|---|---|
| `GET /api/state` | `{ state, rev }` |
| `PUT /api/state` | `{ state, rev }` → `{ rev }` or `409` |
| `GET /api/session`, `POST /api/login`, `POST /api/logout` | the password |
| `GET /api/preview?url=` | title / image / site for a link card |
| `GET /cal/<token>.ics` | the calendar feed (public, secret link) |

## Troubleshooting

**"Planda isn't available" / it can't reach the server.** Check the server is running and look at its output (`docker compose logs -f`, or `npx wrangler tail` on Cloudflare).

**It keeps asking for the password.** Cookies are probably being blocked, or you changed `PLANDA_PASSWORD` (that signs everyone out on purpose). If it's served over plain `http` from somewhere other than `localhost` and your proxy sends `X-Forwarded-Proto: https`, make sure the site really is on https.

**Docker: `EACCES` writing `/data`.** The container runs as uid 1000. Run `sudo chown -R 1000:1000 ./data`.

**Cloudflare: `no such table` or D1 errors right after the first deploy.** Give it a few seconds and reload. The table is created on first use. If the `DB` binding is missing, check `d1_databases` in `wrangler.jsonc`.

**The calendar subscription doesn't update.** Calendar apps refresh on their own schedule (Apple roughly hourly, Google up to a day). The feed has to be reachable from the internet. A `localhost` address won't work from your phone.

**Link cards show no picture.** Some sites block bots, and Planda never fetches private or local addresses. The card falls back to the site's name.

**I changed something and the app looks stale.** The service worker caches the app for offline use. Reload once more, or open DevTools → Application → Service Workers → Unregister.

## Contributing

Bug reports, ideas and pull requests are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to get set up and what to check before sending a PR.

## License

[MIT](LICENSE). The icon font is [Material Symbols](https://fonts.google.com/icons) (Apache 2.0).
