# Cupid's YSWS site

Cupid is a Hack Club **You Ship, We Ship** for making games. People make
LÖVE games in the Cupid editor (code, sprites, sound effects and music, in
one browser tab), publish them here, post devlogs, and **ship** them. A
reviewer plays each ship; approved hours turn into **hearts** (♥), which
people spend in the **shop**. Hackatime counts the hours.

This folder is the site: a plain Node 24 server with no dependencies,
SQLite (`node:sqlite`) for data and files on disk. It started from the
games site of [Smitten](https://github.com/Mostlime12195/smitten)
(`platform/`), and keeps its editor sign-in, publishing, Hackatime,
moderation, limits and security headers.

| Page | What's there |
| --- | --- |
| `/` | What Cupid is, the deal, how it works, who can join, fresh games, questions |
| `/games` | The gallery: new, popular, shipped, and search |
| `/play/<id>` | A game: Play, Remix, Source, Report; its devlogs and ships; for its owner, **Ship it**, posting devlogs and its settings |
| `/play/<id>/source` | The game's files, readable by anyone (the YSWS "Code URL" when it has no repository) |
| `/u/<username>` | Someone's games and numbers |
| `/devlogs` | Everyone's devlogs |
| `/shop` | Things to get with hearts |
| `/account` | Hearts and their history, Hack Club verification, Hackatime, games, ships, orders, sign-ins, deleting the account |
| `/review` | The ship queue (reviewers and admins) |
| `/admin` | Numbers, people (roles, bans, hearts), the shop, orders with addresses, reports, the YSWS sync, the log (admins) |

## Trying it on your computer

```bash
cd platform
sh scripts/copy-player.sh          # the player, from ../dist (python3 build.py in the repository root)
node dev/run.mjs --seed            # the site on http://localhost:8787, with stand-ins
```

`dev/run.mjs` runs the site with stand-ins for Hack Club Auth, Hackatime
and Airtable (`dev/standins.mjs`), so everything works without registering
anything: **Sign in** offers five pretend people (Ada is an admin, Dee is
still being verified, Eli is too old), the pretend Hackatime gives each
project a few hours, and approved ships land in a pretend Airtable. `--seed`
publishes the editor's examples as games. Data goes to `data-dev/`.

The editor's dev server (`python3 serve.py` in the repository root, port
8765) is one of the default `EDITOR_ORIGINS`.

Add `PLAYER_URL=http://127.0.0.1:8787` to try the player on its own host
(below).

## The rules

| Setting | Default | |
| --- | --- | --- |
| `SHIP_MIN_HOURS` | 1 | The least new time a ship can have |
| `HEARTS_PER_HOUR` | 10 | Hearts for each approved hour |
| `MAX_BONUS_HEARTS` | 100 | The most a reviewer can add to one ship |
| `REVIEW_CLAIM_MINUTES` | 20 | How long opening a ship holds it for one reviewer |
| `HOURS_SINCE` | none | Only time from this day on counts (Hackatime's `start`) |
| `REQUIRE_YSWS_ELIGIBLE` | on | Shipping and ordering need Hack Club verification and eligibility |

- **Who can ship and order:** signed in, verified with Hack Club, and YSWS
  eligible (`verification_status` is `verified` and `ysws_eligible` is
  true). Shipping asks Hack Club again first, so someone who was just
  verified doesn't wait for their next sign-in.
- **A ship** is the game as it is now, kept as a file so reviewers play
  exactly what was shipped. It needs a public game with a thumbnail and a
  description, Hackatime connected, at least one linked Hackatime project,
  `SHIP_MIN_HOURS` of new time, and no other ship of the game waiting.
- **New time** is what Hackatime tracked for the game's projects minus the
  total at its last approved ship (`games.shipped_seconds`). A rejected
  ship doesn't move that line; an approved one moves it to the total at the
  ship, whatever hours the reviewer approved, so time a reviewer didn't
  count can't be shipped again.
- **Projects:** the editor sends its project's name when it publishes (the
  `project` its heartbeats use), and the game counts it. The owner can link
  more (time tracked in a desktop editor). One project counts for one game.
- **Review:** reviewers see the game running, its devlogs, the time per
  project at ship and now, the maker's verification, Hackatime's trust level
  and earlier ships. **Approve** with the hours (the tracked new time by
  default; anything else needs a justification), an optional bonus and
  feedback. **Needs changes** needs feedback. Nobody reviews their own ship.
- **Hearts** are a ledger: every change is a row (`ship`, `bonus`, `order`,
  `refund`, `adjust`), the balance is the sum.
- **The shop:** ordering takes the hearts at once and fetches the shipping
  address from Hack Club. Admins send it (with an optional tracking note) or
  reject it, which refunds the hearts and puts the stock back.

## Setting it up for real

### Sign in with Hack Club (required)

Accounts are Hack Club accounts: there are no passwords here. Register an
app at https://auth.hackclub.com/developer/apps with the redirect URI
`<PUBLIC_URL>/auth/hackclub/callback`, and set `HACKCLUB_CLIENT_ID` and
`HACKCLUB_CLIENT_SECRET`.

From Hack Club Auth's docs
([OAuth guide](https://auth.hackclub.com/docs/oauth-guide),
[OIDC](https://auth.hackclub.com/docs/oidc-guide),
[API](https://auth.hackclub.com/docs/api)):

- Community apps can ask for `openid profile email name slack_id
  verification_status`. `address`, `birthdate`, `basic_info` (birthday,
  phone) and `legal_name` are for official (HQ) programs. The default
  `HACKCLUB_SCOPE` asks for the official set, because the shop needs an
  address and the YSWS database wants name, email, birthday and address.
  As a community app, set `HACKCLUB_SCOPE` to the community list: sign-in,
  verification and ships still work, orders say "add an address", and
  YSWS records go without birthday and address.
- The site asks `GET /api/v1/me` (`{identity: {id, first_name, last_name,
  primary_email, slack_id, birthday, verification_status, ysws_eligible,
  addresses: [{line_1, line_2, city, state, postal_code, country,
  primary}]}}`) and falls back to the OIDC `/oauth/userinfo` claims.
  `normalizeIdentity()` in `src/hackclub.js` is the only code that reads
  either shape.
- `verification_status` is `needs_submission`, `pending`, `verified` or
  `ineligible`; `ysws_eligible` is false for people over 18.
- Access tokens last 6 months; refresh tokens rotate. Both are kept
  encrypted (`src/seal.js`) so the site can ask for details when it needs
  them.

What's kept on an account: the identity id, the Slack id, the
verification status and eligibility, and the tokens, encrypted. **Not**
kept: names, emails, birthdays, addresses. Those are fetched from Hack Club
at the moment they're needed: an order (the address is then sealed onto
that order, for whoever sends it, and removed once it's sent or refunded)
and a ship going to the YSWS database (sent to Airtable, kept nowhere here).
Usernames are picked by people, with a nudge to use a nickname.

### Hackatime (required for ships)

Register an OAuth app in Hackatime with the scopes `profile read` and the
redirect URI `<PUBLIC_URL>/auth/hackatime/callback`, and set
`HACKATIME_CLIENT_ID` and `HACKATIME_CLIENT_SECRET`. Connecting it lets the
editor get the person's API key with one click
(`GET /api/account/hackatime-key`) and lets games count their hours from
`/api/v1/authenticated/projects?projects=…&include_archived=true` (its
OpenAPI is at https://hackatime.hackclub.com/api-docs/v1/swagger.yaml).
The token is encrypted; the API key is never kept.

### The YSWS database (Airtable)

Set `AIRTABLE_TOKEN` (a personal access token with `data.records:read` and
`data.records:write` on the base) and `AIRTABLE_BASE_ID`. Each approved
ship is queued (`sync_queue`) and a worker sends it, retrying with backoff
(`AIRTABLE_RETRY_BASE_MS`, ×4, eight tries); admins see the queue and retry
by hand in **Admin › YSWS sync**. Without the settings, ships wait in the
queue and go once they're set.

One record per game: the first approved ship creates it (its id is kept on
the game), later ones update the hours and the justification only, as
hackclub/bonfire's `docs/UNIFIED_DB_SPEC.md` describes. With
`AIRTABLE_FIELDS=program` (the default) the fields are the YSWS template's
"YSWS Project Submission" table:

| Field | From |
| --- | --- |
| Code URL | The game's repository link if it has one, else `/play/<id>/source` |
| Playable URL | `/play/<id>` |
| Description | The title, a blank line, the description |
| Screenshot | The thumbnail |
| First Name, Last Name, Email, Birthday | Hack Club (`first_name`, `last_name`, `primary_email`, `birthday`) |
| Address (Line 1), Address (Line 2), City, State / Province, ZIP / Postal Code, Country | Hack Club's primary address |
| GitHub Username | From the Code URL, when it's on github.com |
| Optional - Override Hours Spent | All approved hours for the game (one decimal; whole numbers as integers) |
| Optional - Override Hours Spent Justification | Every approval, newest first: hours, when, by whom, the Hackatime time per project and the reviewer's justification |
| How did you hear about this?, What are we doing well?, How can we improve? | Optional questions when shipping |

`AIRTABLE_FIELDS=unified` writes straight into the unified database instead:
`Override Hours Spent`, `Override Hours Spent Justification` and the
`YSWS` link (`AIRTABLE_YSWS_RECORD_ID`), without the questions. Fields that
are empty are left out, as Airtable wants. If your table doesn't have a field
the site sends, Airtable refuses the record (`UNKNOWN_FIELD_NAME`); the sync
page shows it.

### Staff

`ADMIN_SLACK_IDS` (comma-separated Slack ids) become admins when they sign
in. Admins give the reviewer role in **Admin › People**, or:

```bash
node scripts/admin.mjs role <username> reviewer      # with ADMIN_TOKEN set
```

`scripts/admin.mjs` covers the admin API from the server's shell (stats,
roles, hearts, bans, reports, orders, the sync and the log).

### The player's own host

Games are other people's code. The player runs in an iframe with no
`allow-same-origin` by default: it has no origin of its own, so a game
(LÖVE's `https` module can make requests) never has the site's cookies and
can't act for whoever plays it, reviewers and admins included. The player's
files and public `.love`s are served with `Access-Control-Allow-Origin: *`
for that, never with credentials. The cost: save files don't last between
visits.

Better: give the server a second name (for example `play.cupid.example`)
and set `PLAYER_URL` to it. The player then runs there with
`allow-same-origin` (save files work), and the site's cookies, which are
host-only, never go there. That host serves only the player and game files.

## How it works

```
platform/
  src/server.js       routing, pages (with the header and footer from public/partials), static files, the player
  src/config.js       settings (deploy/env.example)
  src/db.js           SQLite, migrations, ids, rate limits
  src/auth.js         sessions, editor tokens, roles, CSRF and sign-in checks
  src/hackclub.js     Sign in with Hack Club, picking a username, identity details
  src/hackatime.js    Connect Hackatime, the editor's API key, game hours
  src/account.js      the account, sessions, the editor's sign-in, profiles
  src/games.js        publishing, playing, listing, reporting, settings, the source page
  src/devlogs.js      devlogs and their screenshots
  src/ships.js        shipping and review
  src/ledger.js       hearts
  src/shop.js         the shop and orders
  src/airtable.js     the YSWS database sync
  src/admin.js        staff endpoints
  src/seal.js         encryption at rest (tokens, addresses)
  src/validate.js     text, names, links, images, the word filter
  src/zip.js          .love checks, and reading files for the source page
  src/storage.js      files on disk
  migrations/         the schema
  public/             pages, site.css (on tokens.css), their scripts
  public/player/      the player (copied by scripts/copy-player.sh, not in git)
  dev/                run.mjs and stand-ins for trying it locally, fixtures, pages.py (writes public/*.html)
  scripts/            copy-player.sh, seed.mjs, admin.mjs, backup.mjs, precompress.mjs
  deploy/             env.example, systemd units, a Caddyfile
```

- **Pages** are written by `dev/pages.py` from one template (`python3
  dev/pages.py` after changing one). The server fills in the header and
  footer and the editor's URL. `site.css` is built on `tokens.css`
  (`web/shared/tokens.css`, shared with the editor and the player, copied
  in by `copy-player.sh`): flat, hard edges, color blocks, no gradients,
  contrast from color rather than borders, borders only in high contrast
  (the footer has the switch and the theme switch). No external fonts or
  scripts; the CSP allows only the site's own.
- **Files:** `<DATA_DIR>/games/<id>/game.love`, `thumbnail.png`,
  `ships/<ship>.love`; `devlogs/<id>.<ext>`; `shop/<id>.<ext>`.
- **Security:** sessions are an `HttpOnly`, `SameSite=Lax` cookie; changes
  with it must come from the site (`Origin`); editor tokens are bearer
  tokens that can publish and read the account's YSWS status, never ship,
  spend or change the account. Staff endpoints never get CORS. Everything
  staff do is in the log, including each time an order's address is opened.

## Deploying on Hack Club Nest

As Smitten's site (its README has the details on Nest): Node 24, a
`cupid` system user, `/etc/cupid/env` from `deploy/env.example`,
`deploy/cupid.service` and the daily backup units, and two domains in the
dashboard's **Domains** tab pointing at the port: the site's
(`PUBLIC_URL`) and the player's (`PLAYER_URL`). Then check that the
server sees real client addresses:
`curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://<site>/api/admin/request`.

```bash
git clone <this repository> /opt/cupid
useradd --system --home /var/lib/cupid --shell /usr/sbin/nologin cupid
mkdir -p /etc/cupid && cp /opt/cupid/platform/deploy/env.example /etc/cupid/env
nano /etc/cupid/env      # PUBLIC_URL, PLAYER_URL, HOST=::, TRUST_PROXY=1, DATA_DIR=/var/lib/cupid, EDITOR_URL, EDITOR_ORIGINS, Hack Club, Hackatime, Airtable, ADMIN_SLACK_IDS, ADMIN_TOKEN
chown root:cupid /etc/cupid/env && chmod 640 /etc/cupid/env
cp /opt/cupid/platform/deploy/cupid*.service /opt/cupid/platform/deploy/cupid-backup.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now cupid cupid-backup.timer
```

Build the player on your computer (`python3 build.py`,
`sh platform/scripts/copy-player.sh`), optionally precompress it
(`node platform/scripts/precompress.mjs platform/public/player`), and
`rsync -a` `platform/public/player/` and `platform/public/tokens.css` up.

## Tests

```bash
node tools/platform-tests/test.mjs                  # 71 checks, with stand-ins (port 8788)
node tools/platform-tests/play-e2e.mjs [dist]       # a game really running on its page, in headless Chromium
```

`test.mjs` covers pages and headers, signing in with Hack Club and picking
a username, tokens refreshing, CSRF, the editor's sign-in and CORS,
publishing and `.love` checks, settings, the gallery, the source page,
devlogs, Hackatime, every ship rule, review (claims, justifications,
bonuses, own ships, rejecting, shipping again), hearts, the YSWS record's
fields and its update and retry, the shop (stock, limits, eligibility,
addresses, refunds), reports, bans, roles, sessions, deleting, and rate
limits. `play-e2e.mjs` publishes a game and checks it runs in the page's
player, sandboxed and on its own host.

## API

JSON everywhere except files. Errors are `{error, field?, code?}` with a
4xx. "Session" is the site's cookie (from the site's pages); "editor" is
`Authorization: Bearer <editor token>`; "staff" is a reviewer or admin
session, or `ADMIN_TOKEN`.

| Endpoint | Who | What |
| --- | --- | --- |
| `GET /api/config` | anyone | Editor URL and origins, player origin, limits, the YSWS rules, what's on |
| `GET /api/games?sort=new\|popular\|shipped&q=&user=&limit=&cursor=` | anyone | Public games |
| `POST /api/games` | session or editor | Publish: multipart `meta` (`{title, description, engineVersion, remixOf, hackatimeProject}`), `game` (the .love), `thumbnail` (PNG) |
| `GET /api/games/<id>` | anyone | A game; for its owner also `hackatimeProjects`, `trackedSeconds`, `shippedSeconds` |
| `PUT /api/games/<id>` | owner | Publish an update (same form; no thumbnail keeps the old one) |
| `PATCH /api/games/<id>` | owner | `{hackatimeProjects: [names], githubUrl}` |
| `DELETE /api/games/<id>` | owner | Delete (not once it has approved ships) |
| `GET /api/games/<id>/<name>.love` | anyone | The game (CORS for the player) |
| `GET /api/games/<id>/thumbnail.png` | anyone | Its thumbnail |
| `GET /api/games/<id>/source`, `/source/file?path=` | anyone | Its files, and one text file |
| `POST /api/games/<id>/play`, `/report` | anyone | Count a play; report `{reason, note}` |
| `GET, POST /api/games/<id>/devlogs` | anyone; owner | Devlogs; post (`body`, optional `image`) |
| `GET /api/devlogs?cursor=` | anyone | Everyone's |
| `DELETE /api/devlogs/<id>` | author or staff | |
| `GET /api/games/<id>/ships` | anyone (approved) or owner (all) | Ships |
| `POST /api/games/<id>/ships` | owner (session) | Ship: `{note, survey: {heard, doingWell, improve}}` |
| `GET /api/games/<id>/ships/<ship>/<name>.love` | anyone | The game as shipped |
| `GET /api/users/<username>` | anyone | A profile |
| `GET /api/shop` | anyone | Items; signed in, your hearts and what you ordered |
| `POST /api/shop/items/<id>/order` | session | Order |
| `GET/POST /api/auth/signup` | after Hack Club | Whether a sign-in waits; `{username, displayName}` |
| `POST /api/auth/signout` | session | |
| `POST /api/auth/editor/code`, `/token`; `DELETE /token` | session; editor origin; editor | The editor's sign-in (as Smitten's; the popup posts `{type: 'cupid-sign-in', state, code}`) |
| `GET /api/account` | session or editor | `{user: {username, displayName, hackclub, hackatime, verified, verification, yswsEligible, role, hearts, createdAt}, via, eligible}` |
| `PATCH, DELETE /api/account` | session | Display name; delete (`{confirm: username}`) |
| `GET /api/account/ysws` | session or editor | `{hearts, verification, eligible, hackatime, ships, minHours, heartsPerHour, siteUrl}` for the editor |
| `GET /api/account/games`, `/ships`, `/ledger` | session or editor | |
| `GET /api/account/orders`, `/sessions`; `DELETE /sessions/<id>`; `POST /sessions/revoke-others` | session | |
| `POST /api/account/claim` | session or editor | Smitten's editor claims old games; always nothing here |
| `POST /api/account/hackclub/refresh` | session | Ask Hack Club about verification again |
| `GET /api/account/hackatime-key`, `/hackatime-projects`; `DELETE /hackatime` | session or editor | |
| `GET /api/review/queue`; `GET /api/review/ships/<id>` | staff | |
| `POST /api/review/ships/<id>/claim`, `/release`, `/approve` (`{hours, justification, bonus, feedback}`), `/reject` (`{feedback}`) | staff | |
| `GET /api/admin/stats`, `/users?q=&role=`, `/users/<name>`, `/reports`, `/log`, `/sync`, `/addresses`, `/request` | admin | |
| `POST /api/admin/users/<name>/role`, `/ban`, `/unban`, `/hearts`; `DELETE /api/admin/users/<name>` | admin | |
| `POST /api/admin/games/<id>/hide`, `/restore`; `DELETE /api/admin/games/<id>` | admin | |
| `GET /api/admin/shop`; `POST /api/admin/shop/items`; `PATCH, DELETE /api/admin/shop/items/<id>`; `PUT …/image` | admin | |
| `GET /api/admin/orders?status=`, `/orders/<id>`; `POST /orders/<id>/fulfil`, `/reject` | admin | |
| `POST /api/admin/sync/<id>/retry`; `POST /api/admin/addresses/ban`, `/unban` | admin | |

## Limits of this version

- **Hackatime is trusted.** Hours are what Hackatime tracked; reviewers see
  the time per project and Hackatime's trust level, but there is no
  heartbeat-level audit here.
- **One reviewer per ship.** No second opinion or escalation flow; admins
  can correct hearts with a reason.
- **Email is gone** (Smitten had it for password resets): Hack Club has the
  email, and there are no passwords. People learn about reviews and orders
  on the site.
- **One server process**, SQLite, offset pagination, `LIKE` search: plenty
  on Nest.
