# Brick Battle

A browser game: build soldiers from photos of toy brick figures, then fight battles on a tilted
battlefield. Plain HTML, CSS and JavaScript, no build step.

This repository is the whole website for **Vercel**:

| path | what it is |
|---|---|
| `public/` | the game (static files, served as is) + `public/admin/` (the admin page) |
| `api/[...path].js` | the ONE Vercel Function: every `/api/*` request |
| `server-lib/` | the back end it runs: accounts, sessions, rate limits, saved data, PNG checks, rooms, admin |
| `db/schema.sql` | all tables; applied automatically on the first request after each deploy |
| `dev/server.mjs` | local server that routes exactly like Vercel (no Vercel CLI needed) |
| `dev/sync.mjs` | `npm run sync`: copies the game from `../brickbattle` into `public/` |
| `test/` | API tests (`npm test`) and browser tests (`npm run test:e2e`) |

Accounts are a username + password (an invite code is needed to make one). Each player's people,
scenes, settings and part photos are saved in the Neon Postgres database. Online battles run
browser-to-browser; the server only introduces the browsers to each other with a 4-letter code.

## Deploy (numbered steps)

1. **Push this repo to GitHub** (`git push origin main`).
2. **Vercel → your project → Settings → General** (or "Add New → Project → Import" if it is new):
   - Framework Preset: **Other**
   - Build Command: leave **empty** (override off)
   - Output Directory: **`public`** (also set in `vercel.json`, which wins)
   - Install Command: leave default (`vercel.json` sets `npm install --omit=dev`)
   - Root Directory: the repository root
   - Node.js version: 22.x (from `package.json` "engines")
3. **Vercel → Settings → Environment Variables** (Production, and Preview if you use it):

   | name | value |
   |---|---|
   | `SESSION_SECRET` | 64 random hex characters: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
   | `ADMIN_USER` | your admin name, e.g. `dad` (default `admin`) |
   | `ADMIN_PASSWORD` | 10+ characters, only for you |
   | `INVITE_CODES` | comma list of codes the kids type to register, e.g. `zed-and-friends,cousins-2027` (4-64 of `A-Z a-z 0-9 _ -`) |
   | database | nothing to add: the Neon integration already provides it. The code reads the first one that is set of **`DATABASE_URL`**, **`POSTGRES_URL`**, **`DATABASE_URL_UNPOOLED`**, **`POSTGRES_URL_NON_POOLING`**. If you gave the integration a custom prefix (e.g. `STORAGE_DATABASE_URL`), add `DATABASE_URL` with the same value. |

   Optional: `ALLOW_UPLOADS=false` (no part photos for signed-in players), `MAX_PARTS_PER_USER` (300),
   `MAX_UPLOAD_BYTES` (409600 = 400 KB), `MAX_TOTAL_IMAGE_MB` (700: all photos together, keeps the 1 GB
   database from filling), `ICE_SERVERS` (JSON list, e.g. `[{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]`;
   default: Google + Cloudflare public STUN).
   Then **Deployments → ⋯ → Redeploy** (env changes only apply to new deployments).
4. **Before the variables are set** the site still works: the game and guest play (saved on the device).
   - no database URL → no sign-in screen at all, no online play.
   - no `SESSION_SECRET` → no accounts (sign-in hidden); online play with guest names works.
   - no `ADMIN_PASSWORD` or no `INVITE_CODES` → the sign-in screen is shown, existing players can sign in,
     but "new" shows a lock and "soon". `/admin` needs `SESSION_SECRET` + `ADMIN_PASSWORD`.
   Nothing ever falls back to a built-in secret.
5. **Check it works:** open `https://<your-site>/api/health`. Expect
   `{"ok":true,"db":"ok","schema":1,"accounts":true,"registration":true,"admin":true,"online":true,"uploads":true,"driver":"neon"}`.
   `db:"missing"` = no database variable; `db:"error"` = the database did not answer (see Vercel → Logs).
   The tables are created by that first request; you never run SQL by hand.
6. **Admin:** `https://<your-site>/admin`, sign in with `ADMIN_USER` / `ADMIN_PASSWORD`.
   - Players: list (created, last seen, parts, people, photo bytes), **new password** (signs them out
     everywhere; there is no e-mail reset), **delete** (all their data), **images** (look at and delete photos).
   - Invite codes: create (random if left empty) or revoke. To rotate the `INVITE_CODES` ones, edit the
     variable and redeploy: codes no longer listed stop working, accounts already made keep working.
   - Open battle rooms (code, host, players) with **close**. Everything you do is in the admin log.
7. **Backup:** with the Postgres client tools installed, the unpooled URL from Vercel → Storage → your database:
   ```sh
   pg_dump "$DATABASE_URL_UNPOOLED" -Fc -f brickbattle-$(date +%F).dump
   # restore into an empty database:  pg_restore --no-owner -d "$OTHER_DATABASE_URL" brickbattle-2026-12-13.dump
   ```
   Or in the Neon console: **Branches → Create branch** (an instant copy; Neon also keeps point-in-time
   history for its restore window). A player can also download everything they saved from the game
   (account chip → export) and load it into any account (import).
8. **What is stored** (and nothing else: no e-mail, no real names, no analytics):
   1. usernames, chosen by the player; password hashes (scrypt with a per-user salt), never passwords;
   2. saved game documents (people, scenes, settings incl. mission progress) and part photos (PNG, metadata stripped);
   3. sessions only as keyed hashes (30 days, sliding); created / last-seen times per account;
   4. rate-limit counters keyed by IP address or user, deleted when they expire (at most 24 h);
   5. open battle rooms: code, player names, connection messages (deleted on delivery or after 2 min; rooms after 15 min idle).

## Run locally

```sh
npm install
npm run sync                   # copy the game from ../brickbattle into public/
cp .env.example .env           # DATABASE_URL=pglite:.data/pglite runs Postgres in-process, nothing to install
npm run dev                    # http://127.0.0.1:3000   admin: http://127.0.0.1:3000/admin
npm test                       # API tests (PGlite, no network)
npm run test:e2e               # browser tests (Python Playwright + Chromium)
```
`DATABASE_URL=postgres://...` uses a real Postgres instead (driver `pg`; a `*.neon.tech` host uses the
Neon HTTP driver; force one with `DB_DRIVER=neon|pg|pglite`).

## Updating the game

Edit the game in `../brickbattle`, then `npm run sync`, commit and push: Vercel redeploys. The copy of
`index.html` in `public/` carries `<meta name="bb-server" content="1">` (added by sync); that tag is what
lets the game ask `/api/me`. The game's source and the Claude artifact never have it, so they make no
`/api` requests at all.

## API (all JSON; every write needs `X-BB: 1`, `Content-Type: application/json` and a same-site Origin)

| | |
|---|---|
| `GET /api/health` | `{ok, db, schema, driver, accounts, registration, admin, online, uploads}` |
| `GET /api/me` | `{user, accounts, registration, uploads, online}` (always 200) |
| `DELETE /api/me` | `{password, confirm:"delete"}`: delete the account and all its data |
| `POST /api/register` | `{name, password, code}` |
| `POST /api/login` / `POST /api/logout` | `{name, password}` / `{}` |
| `GET/PUT /api/settings` | the settings document |
| `GET /api/parts\|figures\|scenes`, `GET/PUT/DELETE …/<id>` | saved documents (a part's PUT changes only name/slot) |
| `POST /api/parts` | `{slot, name, w, h, png: base64}`: upload a part photo (validated PNG) |
| `GET /api/img/<id>?v=<rev>` | the photo, owner only, `Cache-Control: private, max-age=31536000, immutable` + ETag |
| `GET /api/export` | everything except photo bytes (`images:"separate"`; the game fetches each `/api/img`) |
| `POST /api/import` | an export file or a chunk of one (≤ 4 MB per request; the game sends ~3 MB chunks) |
| `POST /api/rooms` | `{name, mode}` → `{code, peerId, token, ice}` (mode `1v1`, `2v2`, `1v1v1`) |
| `POST /api/rooms/<code>/join` | `{name}` → `{peerId, token, hostPeerId, mode, ice, rejoin}` |
| `POST /api/rooms/<code>/signal` | `{token, to, body}` (body ≤ 16 KB) → `{ok, id}` |
| `GET /api/rooms/<code>/signal?token=&since=` | → `{messages:[{id, from, body}], peers:[{peerId, name, guest, host}], state, mode, hostPeerId}` |
| `POST /api/rooms/<code>/state` | `{token, state}` host only: `lobby` / `playing` / `closed` |
| `POST /api/rooms/<code>/leave` | `{token}` (the host leaving closes the room) |
| `/api/admin/*` | login, me, logout, users, users/<id> (DELETE), users/<id>/password, users/<id>/parts[/<pid>], img/<uid>/<pid>, invites[/<code>], rooms[/<code>], log |

## Security summary

- Usernames 3-16 of `a-z 0-9 _`, unique, reserved names and a rude-word list refused; guest room
  nicknames 3-12 letters/digits with the same filter. Passwords 6+ characters, scrypt (N=16384, r=8, p=1),
  per-user salt, constant-time compare; a login for an unknown name costs the same.
- Sessions: 256-bit token in an `HttpOnly; SameSite=Lax; Secure` cookie, stored only as
  HMAC-SHA256(SESSION_SECRET, token), 30-day sliding expiry. Admin: own cookie (`Path=/api/admin`, 12 h).
- CSRF: every write needs `X-BB: 1`, JSON content type and (when the browser sends one) a same-host Origin.
- Rate limits live in the database (each check is one atomic SQL statement): login 10 failures / 10 min
  per username and per IP, then lockouts of 1, 2, 4 … minutes (max 24 h); register 5 / hour / IP;
  uploads 60 / hour / user; import 100 chunks / hour / user; API 600 / 10 min / user (per IP signed out);
  signalling 600 / 10 min / room peer; room create and join 30 / 10 min / IP. The IP is the one Vercel
  puts in `x-vercel-forwarded-for` / `x-forwarded-for` (Vercel overwrites these; clients cannot spoof them).
- Photos: PNG only, checked in plain JS (signature, IHDR, every chunk's length and CRC, IDAT inflates to
  exactly the declared size, ends at IEND, max 600×600, max 400 KB), markup-looking bytes refused,
  metadata chunks removed. Served only to the owner as `image/png` with `nosniff` and a `sandbox` CSP.
- Room tokens: 256-bit, stored as SHA-256, scoped to one room and one player.
- Headers (`vercel.json` + the function): CSP (self + Google Fonts), `frame-ancestors 'none'`, `nosniff`,
  `Referrer-Policy: no-referrer`, HSTS. Only `public/` is served as files; server code is never downloadable.
