# Cupid's YSWS site

Cupid is a Hack Club **You Ship, We Ship** (YSWS) program for making games.
People make LÖVE games in the Cupid editor, which holds code, sprites, sound
effects and music in one browser tab. They publish their games here, post
devlogs, and **ship** them. Hackatime counts the hours that people spend on
their games. A reviewer plays each ship, and every approved hour of coding
earns **coins**, which people spend in the **shop**. People can also like
games and comment on them, and pick an avatar.

This folder holds the site. It's a plain Node 24 server with two
dependencies: `pg`, which talks to PostgreSQL, and PGlite, which is
PostgreSQL compiled to WebAssembly for development and tests. It keeps its
data in PostgreSQL, and the files that people upload in Cloudflare R2 (or in
PostgreSQL until R2 is set up). It writes nothing to its own disk, so it can
run without a volume, and more than one copy of it can run at once. It
started as a copy of the games site of
[Smitten](https://github.com/Mostlime12195/smitten) (`platform/`), and it
keeps Smitten's code for signing in from the editor, publishing, Hackatime,
moderation, limits and security headers.

| Page | What's there |
| --- | --- |
| `/` | What Cupid is, the deal, how it works, who can join, new games, and common questions |
| `/games` | The gallery: new, popular, most liked and shipped games, and search. It stays closed until an admin opens it |
| `/play/<id>` | A game, with Like, Play, Remix, Source and Report buttons, its devlogs and ships, and its comments. Its owner also sees **Ship it**, a form for posting devlogs, and the game's settings |
| `/play/<id>/source` | The game's files, which anyone can read (the YSWS "Code URL" is the game's repository, not this page) |
| `/u/<username>` | Someone's avatar, games and numbers |
| `/devlogs` | Everyone's devlogs (once the gallery is open) |
| `/shop` | Things that people can get with coins |
| `/account` | Coins and their history, Hack Club verification, Hackatime, games, ships, orders, the avatar, sign-ins, and deleting the account |
| `/review` | The queue of ships to review (for reviewers and admins) |
| `/admin` | Numbers, opening the gallery, people (roles, bans, coins, avatars, emails), the shop, orders with addresses, reported games and comments, syncing to the YSWS database, and the log (for admins) |

## Trying it on your computer

```bash
cd platform
npm install                        # Nuxt, pg and PGlite
sh scripts/copy-player.sh          # the player, from ../dist (python3 build.py in the repository root)
node dev/run.mjs --seed            # the site on http://localhost:8787 (Nuxt's dev server), with stand-ins
```

`dev/run.mjs` runs the site (Nuxt's development server, which reloads pages
as you change them) with stand-ins for Hack Club Auth, Hackatime
and Airtable (`dev/standins.mjs`), so everything works without registering
any apps. **Sign in** lets you pick one of five pretend people: Ada is an
admin, Dee is still being verified, and Eli is too old. The pretend Hackatime
gives each project a few hours, and approved ships go to a pretend Airtable.
`--seed` opens the gallery (with `ADMIN_TOKEN`) and publishes the editor's
examples as games. Without `--seed`, a new database starts with the gallery
closed, as a new site does; Ada can open it on `/admin`. Everything, files
included, is stored in `data-dev/pg`, a PGlite database, so you don't need to
install PostgreSQL. To start again from nothing, stop the site and delete
that folder. To use a real PostgreSQL instead, set `DATABASE_URL`.

The site serves the editor itself, at `/editor/`, from the build in
`../dist` (`python3 build.py` in the repository root; `EDITOR_DIR` picks
another). There, its games run in the site's player at `/player/`, in a
sandbox with no origin of its own (or on `PLAYER_URL`'s host), so that game
code never shares an origin with the site's cookies. Its pop-out window is
`popout.html`, which holds the same sandboxed player. The editor's own
development server (`python3 serve.py` in the repository root, on port
8765) still works too, and it is one of the default `EDITOR_ORIGINS`.

To try running the player on its own host (described below), add
`PLAYER_URL=http://127.0.0.1:8787`.

## The rules

| Setting | Default | |
| --- | --- | --- |
| `SHIP_MIN_HOURS` | 1 | The smallest amount of new coding time that a ship can have |
| `COINS_PER_HOUR` | 10 | How many coins each approved hour earns (the old name, `HEARTS_PER_HOUR`, still works) |
| `MAX_MULTIPLIER` | 1.5 | The most that a reviewer can multiply a ship's coins by, as a bonus for quality, in steps of 0.1 (1 turns bonuses off) |
| `REVIEW_CLAIM_MINUTES` | 20 | How many minutes a ship stays reserved for a reviewer after they open it |
| `HOURS_SINCE` | none | If set, only time from this day on counts (Hackatime's `start`) |
| `REQUIRE_YSWS_ELIGIBLE` | on | People must be verified with Hack Club and eligible for YSWS to ship and order |
| `GITHUB_TOKEN` | none | Optional. GitHub allows 60 requests an hour without it, from one address, for checking repositories |

- **Who can ship and order:** people who are signed in, verified with Hack
  Club, and eligible for YSWS (`verification_status` is `verified` and
  `ysws_eligible` is true). When someone ships, the site first fetches their
  status from Hack Club again, so someone who was just verified doesn't have
  to wait until they next sign in. Nobody whom Hackatime has banned can ship
  or order.
- **A ship** is a copy of the game as it is at that moment. It's kept as a
  file so that reviewers play exactly the version that was shipped. To ship,
  the game must be public and have a thumbnail and a description. The owner
  must have Hackatime connected, and the game must have at least one linked
  Hackatime project and at least `SHIP_MIN_HOURS` of new coding time. No
  other ship of the game can be waiting for review.
- **The code** must be in a public repository on GitHub, GitLab, Codeberg or
  Bitbucket, with a README and a history of commits; the YSWS database
  needs one. The owner adds the link in the game's settings. For GitHub, the
  site checks that the repository is public and has a README before a ship
  goes through, and shows reviewers its number of commits. The source page
  on this site is still there, but it isn't the code link.
- **New time** is the time that Hackatime tracked for the game's projects
  since the game's last approved ship was shipped (or since `HOURS_SINCE`).
  A rejected ship doesn't change that starting point. The site asks
  Hackatime for the total of the projects together (`data.total_seconds` of
  `/api/v1/users/my/stats`), and never adds projects up itself, since time
  tracked in two projects at once would count twice.
- **Only coding counts:** time that Hackatime files as "designing" (the
  editor sends it for its art, sound and music tools) doesn't count
  at all, and time that it files as AI coding counts at most a third.
  Reviewers start from the hours with these caps applied. Ships that were
  approved when art counted for up to 30% keep that rule in their YSWS
  record.
- **What can't be shipped:** work for school, work that Hack Club paid for, a
  project made at a hackathon that Hack Club didn't run (only the time after
  it ended counts), code built with blocks such as Scratch, and work already
  shipped to another program.
- **Projects:** when the editor publishes a game, it sends the name of its
  Hackatime project (the `project` that its heartbeats use), and the game
  counts that project's time. The owner can link more projects, for example
  for time tracked in a desktop editor. Each project counts for only one game.
- **Review:** reviewers see the game running, its code link with its
  number of commits, its devlogs, the time for each Hackatime project (when
  it was shipped and now), the maker's verification status, the trust level
  that Hackatime gives the maker, the maker's Hackatime ID, earlier ships,
  and what the duplicate check found. To **approve** a ship, a reviewer
  enters the hours, an optional bonus multiplier, the game's specific
  technical features, justification notes of 100 characters or more (the
  last three go to the YSWS database only, the notes as its additional
  justification), and feedback for the maker. When the game was shipped
  before, the technical features from its earlier ships are there to use
  again and change, and the justification notes from those ships are there
  to read. The hours start at what
  Hackatime tracked; fewer hours need a deflation justification, and more
  hours need a reason. To mark a ship as **Needs changes**, the reviewer
  must write feedback and justification notes. An admin can also
  **Reject** a game (Stardance's permanent rejection): the same feedback
  and notes, and the game can't be shipped again (`ships.final`, migration
  0018). Reviewers who think a game should go send it to an admin. Nobody
  can review their own ship.
- **Hackatime's trust level** is kept on the account each time Hackatime
  answers. When Hackatime bans an account, its waiting ships leave the queue
  with a note for the maker and a flag for admins, and it can't ship or
  order; the account page and the shop say so.
- **Coins** are kept in a ledger. Every change is a row (`ship`, `bonus`,
  `order`, `refund` or `adjust`), and a person's balance is the sum of their
  rows. (Coins were called hearts at first; the heart is still Cupid's logo.)
- **The shop:** when someone orders an item, the site takes the coins at
  once and fetches their shipping address from Hack Club. An admin then sends
  the order (with an optional tracking note) or rejects it. Rejecting an
  order refunds the coins and puts the item back in stock. Items have a SKU,
  and admins can download the pending orders as a CSV file for Theseus,
  Hack Club's fulfillment (the export goes in the log). Programs spend about
  $5 on prizes for each approved hour, so the item form suggests about
  `COINS_PER_HOUR` / 5 coins for each dollar that an item costs, with
  shipping.
- **Likes:** people who are signed in can like a game once, but not their
  own. The gallery can sort by likes. Likes and plays never earn coins.
- **Notifications:** the envelope in the banner lists the latest 20 things
  that happened to you: a ship approved, sent back or rejected, a comment
  or a like on your game, an order sent or refused, and coins an admin gave
  or took. The
  rules are Stardance's: nobody is told about what they did themselves,
  opening the list reads everything, and likes on one game join one row
  until you read it (liking again after an unlike says nothing). Reviewers
  and admins aren't named, as in the Slack DMs. A notification goes with
  its game or comment, and one about a hidden comment, or a comment by a
  banned account, isn't listed. The banner asks for the count every two
  minutes while the page is in view. Nothing is emailed.
- **Comments:** people who are signed in can comment under a game (1 to
  1000 characters of plain text, `COMMENT_LIMIT_PER_HOUR` an hour). The
  author, the game's owner and admins can delete a comment. Anyone who is
  signed in can report one; once `REPORT_THRESHOLD` people report it, it's
  hidden until an admin shows it again or deletes it, in **Admin ›
  Reports**. Accounts that Hackatime banned can't comment.
- **Avatars:** on the account page, people can upload a picture. The page
  cuts it to a square and makes a 128×128 PNG in the browser. The site takes
  only a real PNG of at most 256×256 pixels and 100 KB, and keeps it with
  the other files. Admins can remove anyone's avatar. Without one, pages
  show the first letter of the name. Avatars are only for the site's pages:
  the player's host doesn't serve them, and other sites can't load them.
- **Admins open the gallery:** on a new site, the list of games and
  everyone's devlogs are empty (admins see them), and the pages say that the
  gallery isn't open yet. An admin opens it in **Admin › Overview**, and can
  close it again there. Games and profiles work by their links all along.
- **NPS:** the ship form asks how likely people are to recommend Cupid to a
  friend (0 to 10, optional). The admin page shows the NPS (the share of 9s
  and 10s minus the share of 0 to 6) and the number of answers.

## Setting it up for real

### The database (required)

Set `DATABASE_URL` to a PostgreSQL database, for example
`postgres://cupid:<password>@<host>:5432/cupid`. In production
(`NODE_ENV=production`, which the image sets) the site refuses to start
without it. When the site starts, it brings the schema up to date with the
files in `migrations/`. It does this in one transaction, and holds a lock
while it does, so two copies that start at the same time don't both do it.
Add `?sslmode=require` to the URL to connect with TLS, or
`?sslmode=verify-full` to also check the server's certificate (with
`&sslrootcert=<file>` for a private CA). Without `sslmode`, the site connects
without TLS, which is fine inside a cluster. Each copy of the site opens at
most `DATABASE_POOL_SIZE` (10) connections.

`SECRET` is also required in production: at least 32 characters
(`openssl rand -hex 32`). It encrypts the stored tokens and the addresses on
orders, so keep it the same on every deploy. Outside production, the site
makes one and keeps it in the database.

### Uploaded files (Cloudflare R2)

Games (`.love` files), thumbnails, the copy of the game that each ship keeps,
the pictures of devlogs and the shop, and avatars go to an R2 bucket when
`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET`
are set. Make an API token with "Object Read & Write" on the bucket in the
Cloudflare dashboard (**R2 › Manage API tokens**). The bucket stays private.
The site checks who may see a file (hidden games stay hidden) and then
streams the file from R2, so the links and the player work as before. The
site signs its requests to R2 itself (AWS Signature Version 4), without an
AWS SDK.

Without those settings, files are kept in PostgreSQL. That's for
development, tests, and a first deploy before the bucket exists. The site
says in its log at start which of the two it uses. Each file has a row in
the `files` table with its size, type and SHA-256 (the `ETag`), and the row
says where the bytes are. So once R2 is set up, new files go there and old
ones still work. To move the old ones, run
`node scripts/move-files-to-r2.mjs` once, with the same settings as the
site.

When a game, devlog, shop item, avatar or account is deleted, or a file is
replaced, its R2 objects are deleted too. If R2 can't be reached, the site
logs it and tries again later (`file_deletions`).

### Backups

Everything is in the database, apart from the files in R2. Use the backups
of your PostgreSQL host (on Orchard, turn on scheduled backups for the
database), or copy it yourself with
`pg_dump --format=custom "$DATABASE_URL" > cupid.dump`, and put it back with
`pg_restore --clean --dbname "$DATABASE_URL" cupid.dump`. While files are
kept in PostgreSQL, they're part of the dump. R2 keeps its own copies of
the objects.

### Sign in with Hack Club (required)

People sign in with their Hack Club accounts, so the site has no passwords.
Register an app at https://auth.hackclub.com/developer/apps with the
redirect URI `<PUBLIC_URL>/auth/hackclub/callback`, and set
`HACKCLUB_CLIENT_ID` and `HACKCLUB_CLIENT_SECRET`.

From Hack Club Auth's docs
([OAuth guide](https://auth.hackclub.com/docs/oauth-guide),
[OIDC](https://auth.hackclub.com/docs/oidc-guide),
[API](https://auth.hackclub.com/docs/api)):

- Community apps can ask for `openid profile email name slack_id
  verification_status`. Only official (HQ) programs can ask for `address`,
  `birthdate`, `basic_info` (birthday, phone) and `legal_name`. The default
  `HACKCLUB_SCOPE` requests the official set, because the shop needs an
  address and the YSWS database needs a name, email, birthday and address.
  If you run Cupid as a community app, set `HACKCLUB_SCOPE` to the community
  list. Signing in, verification and ships still work, but orders show an
  "add an address" error, and YSWS records are sent without a birthday or
  address.
- The site calls `GET /api/v1/me` (`{identity: {id, first_name, last_name,
  primary_email, slack_id, birthday, verification_status, ysws_eligible,
  addresses: [{line_1, line_2, city, state, postal_code, country,
  primary}]}}`) and falls back to the OIDC `/oauth/userinfo` claims.
  `normalizeIdentity()` in `src/hackclub.js` is the only code that reads
  either format.
- `verification_status` is `needs_submission`, `pending`, `verified` or
  `ineligible`. `ysws_eligible` is false for people over 18.
- Access tokens last 6 months, and refresh tokens are rotated. Both are
  stored encrypted (`src/seal.js`) so that the site can fetch a person's
  details when it needs them.

For each account, the site stores the identity id, the Slack id, the
verification status and eligibility, and the encrypted tokens. It does
**not** store names, emails, birthdays or addresses. The site fetches those
from Hack Club only at the moment that it needs them, which happens in three
cases. When someone orders, the site seals the address onto that order for
the admin who sends it, and removes it once the order is sent or refunded.
When a ship goes to the YSWS database, the details are sent to Airtable and
aren't kept here. When an admin asks for someone's email in **Admin › People**,
it's shown and not kept, and the log says who looked. If that person's Hack
Club sign-in has run out, there's no email until they sign in again. People
pick their own usernames, and we suggest that they use a nickname.

### Hackatime (required for ships)

Register an OAuth app in Hackatime with the scopes `profile read` and the
redirect URI `<PUBLIC_URL>/auth/hackatime/callback`, and set
`HACKATIME_CLIENT_ID` and `HACKATIME_CLIENT_SECRET`. The site counts the hours
for people's games from `GET /api/v1/users/my/stats` with the game's projects
(`filter_by_project`) and dates (`start_date`, `end_date`): `data.total_seconds`
for the game, `data.projects` for each project, and the time in the
`coding`, `designing` and `ai coding` categories one at a time
(`filter_by_category` with `total_seconds=true`), because the stats don't
split time by category. `/api/v1/users/my/projects/details` gives each
project's first and last day for the YSWS record. Each answer's
`trust_factor.trust_level` is kept on the account. (The OpenAPI spec is at
https://hackatime.hackclub.com/openapi.json.)
The site stores the token encrypted and never stores the API key.

### Coding time (heartbeats)

The editor sends its heartbeats to the site, never to Hackatime, as
Shadergator does (`src/heartbeats.js`). The site stamps each one with its own
clock (the browser sends no times), checks it, and keeps it: under the
account, or under a guest (a random token the editor keeps; only its hash is
stored) before signing in. Signing in moves the guest's heartbeats to the
account. Every 2 minutes a worker sends each connected person's heartbeats
that are at least 2 minutes old to Hackatime
(`POST /api/hackatime/v1/users/current/heartbeats.bulk`, 100 at a time),
with the API key that the person's Hackatime token gets from
`GET /api/v1/authenticated/api_keys` each time. So time from before signing
in, or before connecting Hackatime, still counts. The same file again within
a minute is ignored, more than 40 heartbeats in 10 minutes are kept but never
sent, and guests and addresses have hourly limits. A heartbeat Hackatime
refuses is never sent again; when Hackatime is down the worker tries again
later, and when it refuses the key, sending stops until the person connects
Hackatime again. `HACKATIME_SEND=off` stops the worker (the time waits).

### The YSWS database (Airtable)

Set `AIRTABLE_TOKEN` (a personal access token with `data.records:read` and
`data.records:write` on the base) and `AIRTABLE_BASE_ID`. Each approved
ship goes into a queue (`sync_queue`), and a background worker sends it to
Airtable. If sending fails, the worker tries again later and waits longer
each time (`AIRTABLE_RETRY_BASE_MS`, ×4, up to eight tries). Admins can see
the queue and retry by hand in **Admin › YSWS sync**. Without these
settings, ships wait in the queue and are sent once the settings are in
place.

Each approved ship gets its own record, an update too, as tty, Survive
and Battletown do. A ship counts only the time since the game's last
approved ship, so each record claims only its own hours. The record's id is
kept on the ship's queue job, and sending the job again
(`POST /api/admin/sync/<id>/retry`) updates that record. The site uses the fields of the "YSWS Project
Submission" table from the YSWS template. The justification goes into the
template's separate Justification fields, as Ari sends a review's
justification and as other Hack Club YSWS programs fill them in. The base's
"Automation - Unified Justification" formula joins them.

| Field | From |
| --- | --- |
| Code URL | The game's public repository (required to ship) |
| Playable URL | `/play/<id>` |
| Description | The title, then a blank line, then the description |
| Screenshot | The thumbnail |
| First Name, Last Name, Email, Birthday | Hack Club (`first_name`, `last_name`, `primary_email`, `birthday`) |
| Address (Line 1), Address (Line 2), City, State / Province, ZIP / Postal Code, Country | The primary address on the person's Hack Club account |
| GitHub Username | Taken from the Code URL, when it's on github.com |
| Optional - Override Hours Spent | The ship's approved hours (rounded to one decimal place; whole numbers are sent as integers) |
| Optional - Override Hours Spent Justification | Left empty, because text here replaces the Justification fields. Sending a record again clears it |
| Justification - Hackatime Project Name(s) + Date Range(s) | Each Hackatime project with the dates of the ship's time (`jumpy 11/20/2026-12/2/2026, …`) |
| Justification - Submitter Hackatime ID | The maker's Hackatime user ID |
| Justification - Specific Technical Features | What the reviewer wrote under the specific technical features |
| Justification - Deflation Justification | Only for a ship approved with fewer hours than Hackatime tracked: the hours before and after, and the reviewer's reason |
| Justification - Additional Justification | For an update, tty's statement of what it updates and the hours approved before. Then the hours, the date and the reviewer, the time Hackatime tracked, the reason when more hours were approved than Hackatime tracked, the reviewer's justification notes, and the game's page and its number of devlogs |
| Optional - Override Duplicate Justification | When the duplicate check found the game's code elsewhere: why it isn't a duplicate, from the admin who let it through or approved it. For an update: the game's earlier approved ships (date and hours), and that this record claims only the hours since then. The unified database's automation turns away a Code URL it already has unless this field has text |
| How did you hear about this?, What are we doing well?, How can we improve? | Optional questions that people answer when they ship |

The maker never sees the Justification fields. A new record leaves out
empty fields, as Airtable requires; sending a record again sends them as empty, which
clears them. The site never writes the Lapse Links, Alternate Tracking
Method or Override Age Justification fields. If your table doesn't have a
field that the site sends, Airtable rejects the record
(`UNKNOWN_FIELD_NAME`), and the error shows up on the sync page.

### Loops (the Users table)

Hack Club programs reach Loops only through Airtable: the YSWS docs forbid
calling the Loops API. Everyone who signs up gets a row in the base's
**Users** table (`AIRTABLE_USERS_TABLE`), and Hack Club's email-tools copies
its `Loops - …` fields to Loops. The queue is Stardance's user sync. Signing up, signing in, making a game and shipping
mark the person due (`users.loops_due_at`); a background worker sends due
rows, the oldest first, and tries again later when sending fails. Everyone
who signed up before this was added goes too.

Cupid doesn't keep emails, so each send asks Hack Club Auth for the name and
email. Someone whose Hack Club sign-in has run out keeps their row, which gets
their milestones by its record id; someone without a row waits until they
next sign in.

| Field | From |
| --- | --- |
| Email | Hack Club (`primary_email`), lowercased. Rows are matched on it |
| Name, First Name, Last Name, Loops - Special - setFullName | Hack Club |
| Slack ID | Hack Club |
| Username | Their Cupid username |
| Loops - cupidSignUpAt | When they made their account |
| Loops - cupidCreatedProjectAt | When they made their first game |
| Loops - cupidSubmittedProjectAt | When they first shipped |
| Loops List - Cupid | `LOOPS_LIST_ID`, which puts them on Cupid's mailing list |

Empty values are left out, so a send never clears a field. The unified YSWS
database counts Cupid's sign-ups from the `cupid…` events.

### Staff

The people listed in `ADMIN_SLACK_IDS` (comma-separated Slack ids) become
admins when they sign in. Admins can make someone a reviewer in
**Admin › People**, or with this command:

```bash
node scripts/admin.mjs role <username> reviewer      # with ADMIN_TOKEN set
```

`scripts/admin.mjs` lets you use the admin API from the server's shell
(stats, roles, coins, avatars, bans, reports, comments, orders, the sync
and the log).

### Slack

With `SLACK_BOT_TOKEN` set, Cupid's bot:

- invites each person to `SLACK_CHANNEL` when they sign up, and DMs them a
  welcome;
- DMs them when a reviewer approves or sends back a ship, and when an order
  is sent or rejected;
- posts each new ship in `SLACK_REVIEW_CHANNEL` and each new order in
  `SLACK_ADMIN_CHANNEL` (both optional).

To set it up, make the app at https://api.slack.com/apps with **Create New
App › From a manifest**, pasting `deploy/slack/cupid-bot.json` (scopes
`chat:write`, `channels:manage` and `groups:write`). Install it to the Hack
Club Slack and set its Bot User OAuth Token (`xoxb-...`) as
`SLACK_BOT_TOKEN`. Invite the bot to each channel. Each channel setting is a
channel id or a link to the channel.

The help channel runs on a second bot, Nephthys Plus (Hack Club's support
bot, like Player Two's): deploy the **Nephthys Plus** template on Orchard,
with its Slack app made from `deploy/slack/cupid-help.json`. That manifest
uses socket mode, so it needs no public address: after making the app, add
an app-level token with `connections:write` (Basic Information › App-Level
Tokens) and give it to the template as the Slack App Token, with the bot
token, user token and signing secret. Set the template's Program to `cupid`.

Messages wait in the `slack_queue` table and go out about one a second. When
Slack is busy or rate-limits the bot, a message is tried again later (up to 8
times); any other error (a wrong channel, a missing scope) fails it at once
and is logged.

### GitHub

With `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` set (a GitHub OAuth App
with the callback URL `<PUBLIC_URL>/auth/github/callback`), the account page
offers **Connect GitHub** (the `public_repo` scope). From then on each of the
person's games gets a public repository on their account, `cupid-<title>`,
and every publish is a commit there, as them. Only changed files are
uploaded; files removed in the editor are removed; a game without a README
gets one that links to it on Cupid. The repository becomes the game's code
link, which shipping needs. Renaming the repository on GitHub is fine; if
it's deleted, the next publish makes a new one. GitHub errors show on the
account page and are tried again (up to 8 times, and after each publish).
Disconnecting revokes the token and leaves the repositories.

### The shop

Admins add, change, pin and hide items in **Admin › Shop**. Pinned items come
first, then the rest from cheapest to dearest. Each person can also pin the
items they want: those come first for them, with a bar that shows how far
their coins go. Clicking an item opens its details. To start with a set of common
prizes, priced from what they cost, with their pictures:

```bash
node scripts/stock-shop.mjs --dry-run   # lists the items and their prices
node scripts/stock-shop.mjs             # adds the ones that aren't there yet
node scripts/stock-shop.mjs --pictures  # and replaces every item's picture
node scripts/stock-shop.mjs --copy      # and sets every item's name and description to the script's
node scripts/stock-shop.mjs --prices    # and sets every item's price to the script's
node scripts/stock-shop.mjs --grants    # and sets every item's HCB grant amount to the script's
```

The pictures are in `scripts/shop-pictures`. Most come from other Hack Club
programs' shops (Stardance, Phantom, Forge, Crossroads). A physical thing is
a PNG cut out on a transparent background; box art, logos and gift cards keep
their own background. The shop shows each one whole, never cropped, on a lit
stage in the item's colour. The script's first lines explain the prices.

An item can be free, can need an approved ship first, and can be digital
(sent by email, so the order needs no address). Hardware is digital too: it's an HCB card grant to buy
that item, big enough for shipping and tax, so people buy from a store that
ships to them (see HCB card grants below). Only the sticker pack is mailed. An item can also be "first
one free": the sticker pack says "Free for first ship" (to everyone, signed in
or not) until you've had your free one, which waits for a reviewer to approve
one of your ships. After that it costs its price.

### Referral links

To see where people come from, post the site with `?ref=<code>`, like
`https://cupid.hackclub.com/?ref=ysws-announcements`. Admins make the links
in **Admin › Overview › Referrals**, which shows each link's visits and
sign-ups, and how far the people it brought got. This copies
pyramid-scheme-v3's `signup_ref_source`.

A page opened from a link tells `POST /api/ref` from the browser, so Slack's
link previews don't count, then drops `?ref` from the address. A visit is
one person (account, or hashed address) on one day. An account made within
30 days keeps the last link opened (`users.signup_ref`). A made-up code counts
nothing.

Counting began with migration `0020_referrals.sql`. Accounts from before
then have no link, so the view splits them by an estimate (`BEFORE_LINKS` in
`src/referrals.js`: 80% #ysws-announcements, 10% the YSWS programs page, 10%
no link) and shows that part apart, marked as estimated.

### HCB card grants

An item with a grant amount (Admin › Shop › the item › "HCB grant in
dollars") is an HCB card grant. When an admin sends an order of it, Cupid
makes the person a card grant from Cupid's HCB organization, emailed to the
address on their order, or tops up the card grant they already have for
that item. Each order is its own payment, and each item its own card. This
copies Stardance's and Flavortown's `ShopItem::HCBGrant`.

To turn it on:

1. Get an HCB OAuth app. Only HCB admins can register one, at
   <https://hcb.hackclub.com/api/v4/oauth/applications>, so ask the HCB
   team if you aren't one. It needs the redirect URI
   `<PUBLIC_URL>/auth/hcb/callback`, "Confidential" ticked, and the scopes
   `restricted card_grants:read card_grants:write organizations:read` (Half Life
   registers the same). `restricted` makes HCB refuse anything else, so the
   token can't touch the rest of the connecting account.
2. Set `HCB_CLIENT_ID`, `HCB_CLIENT_SECRET` and `HCB_ORG` (the organization's
   slug), as in `deploy/env.example`.
3. In **Admin › Shop**, click **Connect HCB** and sign in with an HCB account
   that manages the organization. The tokens are sealed in the database.

Without these, grant orders wait and can't be sent. They never go in the CSV
for Theseus.

Each grant should only buy its own thing. HCB lets a card purchase through
when the shop is on the grant's allowed list *or* the organization's
([`CardGrant#allowed_merchants`](https://github.com/hackclub/hcb/blob/main/app/models/card_grant.rb)),
so:

- **On HCB**, leave the organization's allowed merchants and categories
  empty, or every grant works at all of them. Its blocked merchants and
  categories (gambling, gift cards) do apply to every grant.
- **Specific hardware** (a Pi 5, a Pinecil): give the item merchant ids,
  merchant categories or a keyword for the shops that sell it. A purchase
  goes through when at least one matches.
- **Open-ended grants** (the laptop and tablet stipends, game assets): a
  shop lock can't tell a laptop from a TV, so tick "HCB checks each purchase
  first" and write what they may buy. The card works only once they've sent
  HCB a product link and screenshots, and HCB has checked those against the
  instructions; an organization manager can reject a purchase HCB flags,
  which cancels the grant (Stardance's `ShopItem::HCBPreauthGrant`). "One
  purchase only" stops leftover money going elsewhere.

HCB asks for receipts on every card purchase. Changing an item's locks or
instructions changes its open card grants (HCB can't turn checking on or
off for a grant that exists).

If HCB refuses a grant (say the balance is too low), nothing happens and
the order waits again. If HCB never answers, the money may or may not have
moved, so the order says so: an admin looks on HCB and clicks **It went** or
**It didn't go**. If it was a new card, that person's other orders of the
item can't be sent until then, so they can't get two cards.

### The player's own host

Games are code that other people wrote. By default, the player runs in an
iframe without `allow-same-origin`, so it has no origin of its own. A game
can make requests (with LÖVE's `https` module), but it never gets the site's
cookies, so it can't act as the person who plays it, even if that person is
a reviewer or an admin. For this to work, the player's files and public
`.love` files are served with `Access-Control-Allow-Origin: *`, and never
with credentials.

The player's page can also be opened directly, outside any iframe. So the
server sends it with a `sandbox` Content-Security-Policy too (`playerCsp()`
in `src/http.js`), which takes its origin away there as well.

A sandbox with no origin has no storage either, so the page around the
player keeps the game's saves. A game saves with `cupid.save` (in
`cupid.lua`); the player asks the page for the last save before the game
starts (`player.html?saves=parent`) and hands it each new one. The page
(`app/utils/gameSaves.ts`) keeps one save per game in the browser's
`localStorage`, and only if it passes the checks: at most 4096 bytes of
JSON, an object with names of 1 to 32 letters, digits, `-` and `_`. The
review page keeps saves for each ship apart from the game page's.

You can also give the server a second domain name (for example
`play.cupid.example`) and set `PLAYER_URL` to it. The player then runs on
that domain with `allow-same-origin`. The site's cookies are host-only, so
browsers never send them to the player's domain. That host serves only the
player and the game files. Saves still go to the page around the player.

## How it works

```
platform/
  nuxt.config.ts      the site is a Nuxt app: Vue pages in app/, Nuxt's server in server/
  app/pages/          the pages (Vue), app/layouts/ (header and footer), app/components/
  app/composables/    the API, the site's settings, who's signed in, toasts
  app/assets/css/     site.css (on web/shared/tokens.css)
  server/             hands the API, /auth/, /editor/ and /player/ to src/server.js; page security headers
  src/server.js       routing for the API, signing in, the editor and the player (and a server of its own for tests)
  src/config.js       settings (deploy/env.example)
  src/db.js           PostgreSQL (pg or PGlite), transactions, migrations, ids, rate limits
  src/auth.js         sessions, editor tokens, roles, CSRF and sign-in checks
  src/hackclub.js     Sign in with Hack Club, picking a username, identity details
  src/hackatime.js    Connect Hackatime, the API key for sending, game hours
  src/heartbeats.js   coding time: kept from the editor (guests too), sent to Hackatime
  src/account.js      the account, sessions, the editor's sign-in, profiles
  src/games.js        publishing, playing, listing (and whether the gallery is open), likes, reporting, settings, the source page
  src/comments.js     comments, and their reports
  src/notifications.js the envelope in the banner
  src/devlogs.js      devlogs and their screenshots
  src/ships.js        shipping and review
  src/ledger.js       coins
  src/shop.js         the shop and orders
  src/airtable.js     the YSWS database sync
  src/loops.js        the Users table, for Loops
  src/slack.js        the Slack bot (invites, DMs, staff posts)
  src/githubrepos.js  "Connect GitHub": a repository for each game
  src/admin.js        staff endpoints
  src/seal.js         encryption at rest (tokens, addresses)
  src/validate.js     text, names, links, images, avatars, the word filter
  src/zip.js          .love checks, and reading files for the source page
  src/storage.js      files: in R2 or PostgreSQL, a row each in `files`
  src/r2.js           Cloudflare R2 (S3), with Signature Version 4
  migrations/         the schema (PostgreSQL)
  public/             favicons and the coin (served as they are)
  player/             the player (copied by scripts/copy-player.sh, not in git)
  dev/                run.mjs and stand-ins for trying it locally, fixtures
  scripts/            copy-player.sh, seed.mjs, admin.mjs, stock-shop.mjs, move-files-to-r2.mjs, precompress.mjs
  deploy/             env.example, Orchard notes, a systemd unit, a Caddyfile
```

- **Pages** are Vue components in a Nuxt app (`app/`). Nuxt renders each
  page on the server with the layout (the header and footer), and the page
  loads what depends on the visitor in the browser, from the API. Nuxt's
  server hands the API, signing in, the editor and the player to
  `src/server.js` (`server/middleware/site.ts`), which keeps their own
  headers, CORS, limits and errors; `server/plugins/site.ts` opens the
  database and starts the workers. Pages get the same security headers as
  before, with the inline scripts Nuxt writes allowed by hash
  (`server/plugins/security.ts`). `site.css` is built on `tokens.css`
  (`web/shared/tokens.css`), which the editor and the player share. The site
  looks like a game portal from the Flash years (glossy buttons, boxes with
  gradient title strips, a tiled wallpaper), and `site.css` overrides the
  shared tokens for it. It has one look, with no light, dark or
  high-contrast switch; only the editor has those. The site uses no external
  fonts or scripts.
- **Files:** each has a row in `files`, and its bytes are in R2 or in
  `file_blobs`, under keys such as `games/<id>/source-<sha>.love`,
  `games/<id>/thumbnail-<sha>.png`, `ships/<ship>.love`,
  `devlogs/<id>.<ext>`, `shop/<id>-<sha>.<ext>` and
  `avatars/<user>-<sha>.png`. The start of the SHA-256 in a key means that a
  new upload never overwrites the bytes of the file before it. A file
  belongs to its game, ship, devlog, shop item or account, and goes when
  that does. Downloads send the SHA-256 as the `ETag`, and answer
  `304 Not Modified` from the row, without reading the bytes.
- **Requests at the same moment** are safe on any number of copies of the
  site. An order locks the person's row and then the item's row, so two
  orders can't both spend the same coins or take the last item. A ship
  that waits for review is unique per game (an index), so two ships at once
  give one ship and one error. A review decision is made by an `UPDATE` that
  only matches while the ship is waiting and free (not claimed by someone
  else), so two reviewers can't both decide it. Rate limits count with one
  upsert. The YSWS sync takes each job with `FOR UPDATE SKIP LOCKED` and a
  lease, so two copies never send the same ship. A like is a row with one
  key per person and game, and a trigger keeps each game's count.
- **Security:** a session is an `HttpOnly`, `SameSite=Lax` cookie. Requests
  that use the cookie to change something must come from the site itself
  (the server checks `Origin`). Editor tokens are bearer tokens. They can
  publish games and read the account's YSWS status, but they can never ship,
  spend coins, like, comment or change the account. Staff endpoints never send CORS
  headers. Everything that staff do goes in the log, including each time
  someone opens the address on an order.

## Deploying

On Orchard, Hack Club's hosting, the image at the root of the repository
runs the site. It needs a PostgreSQL database (`DATABASE_URL`), `SECRET`,
and the R2 settings, but no volume. `deploy/orchard.md` has the details.

### On Hack Club Nest

Deploy it the same way as Smitten's site (Smitten's README has the details
about Nest). You need Node 24, a PostgreSQL database, a `cupid` system user,
`/etc/cupid/env` (copied from `deploy/env.example`) and
`deploy/cupid.service`. You also need two domains in the **Domains** tab of
the dashboard, both pointing at the port: one for the site (`PUBLIC_URL`)
and one for the player (`PLAYER_URL`). Then check that the server sees the
real addresses of clients:
`curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://<site>/api/admin/request`.

```bash
git clone <this repository> /opt/cupid
cd /opt/cupid/platform && npm ci && npx nuxt build && npm prune --omit=dev
useradd --system --home /var/lib/cupid --shell /usr/sbin/nologin cupid
mkdir -p /etc/cupid && cp /opt/cupid/platform/deploy/env.example /etc/cupid/env
nano /etc/cupid/env      # NODE_ENV=production, DATABASE_URL, SECRET, R2_*, PUBLIC_URL, PLAYER_URL, HOST=::, TRUST_PROXY=1, EDITOR_URL, EDITOR_ORIGINS, Hack Club, Hackatime, Airtable, ADMIN_SLACK_IDS, ADMIN_TOKEN
chown root:cupid /etc/cupid/env && chmod 640 /etc/cupid/env
cp /opt/cupid/platform/deploy/cupid.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now cupid
```

Build the player on your computer (`python3 build.py`, then
`sh platform/scripts/copy-player.sh`). You can also precompress it
(`node platform/scripts/precompress.mjs platform/player`). Then copy
`platform/player/` to the server with `rsync -a`.

## Tests

```bash
(cd platform && npm install)                        # once
node tools/platform-tests/test.mjs                  # the API, with stand-ins (port 8788)
node tools/platform-tests/pages.mjs                 # the pages: builds the site, runs Nuxt's build (port 8795)
node tools/platform-tests/play-e2e.mjs [dist]       # a game really running on its page, in headless Chromium
```

`test.mjs` runs the site in its own process on a new PGlite database, so
nothing needs to be installed. With
`TEST_DATABASE_URL=postgres://…` it runs on a real PostgreSQL server instead,
in a new database that it drops at the end. It checks pages and headers, signing in with Hack Club and picking a
username, refreshing tokens, CSRF, signing in from the editor and CORS,
publishing and the checks on `.love` files, game settings, the gallery, the
source page, devlogs, Hackatime, every rule for ships, review (claims,
justifications, bonuses, reviewing your own ship, rejecting, and shipping
again), coins, the fields of the YSWS record and how it's updated and
retried, the shop (stock, limits, eligibility, addresses and refunds),
reports, bans, roles, sessions, deleting accounts, rate limits, likes,
comments (who can post, delete and report them), avatars (the PNG checks,
how they're served, removing them), the gallery's opening, and the
migration from hearts to coins on a database that has rows. It also
sends requests at the same moment (two orders that together cost more than
someone has, two people buying the last item, two ships of one game, two
reviewers claiming or approving one ship, a burst of uploads against the
rate limit, and two sync workers), and checks files in both stores: once in
PostgreSQL, and once in R2, through a stand-in (`r2-standin.mjs`) that checks
the signature of every request. The files must come back byte for byte, with
`ETag`s and `304`s, and must go when their game, devlog, shop item, avatar or
account does. It checks Hack Club's YSWS rules too: the footer's links, hours from Hackatime's stats (with projects that overlap),
the split by category and the caps (only coding counts), the record's evidence, red and yellow
trust levels, repositories (through a GitHub stand-in), the shop's SKUs and
CSV export, and the NPS. `play-e2e.mjs` publishes a game and checks that it runs in the player on the
game's page, both sandboxed and on the player's own host.

## API

The editor at `/editor/` is part of the site: it uses the site's own
session cookie, so signing in on the site signs the editor in and signing out
of either signs out both (`web/editor/account.js`). Only an editor on another
origin (an older copy on its own host, or one running locally) signs in with
the `/editor-auth` popup and gets an editor token.

Every endpoint uses JSON, except the ones that serve files. Errors come back
as `{error, field?, code?}` with a 4xx status. In the "Who" column,
"session" means the site's cookie (sent from the site's pages), "editor"
means `Authorization: Bearer <editor token>`, and "staff" means a reviewer's
or admin's session, or `ADMIN_TOKEN`.

| Endpoint | Who | What |
| --- | --- | --- |
| `GET /api/config` | anyone | The editor's URL and origins, the player's origin, limits, the YSWS rules (`ysws: {shipMinHours, coinsPerHour, maxMultiplier, …}`), `gallery: {open}`, and which features are turned on |
| `GET /api/games?sort=new\|popular\|liked\|shipped&q=&user=&limit=&cursor=` | anyone | Public games, each with `likes` (and `liked` when you're signed in), plus `gallery`. Not games whose last ship needs changes or was rejected. Empty while the gallery is closed, except with `user=` and for admins |
| `POST /api/games` | session or editor | Publish: multipart `meta` (`{title, description, engineVersion, remixOf, hackatimeProject}`), `game` (the .love), `thumbnail` (PNG) |
| `GET /api/games/<id>` | anyone | A game with `likes`, `comments` (how many), `liked` when you're signed in, and `owner.avatar`; plus `hackatimeProjects`, `trackedSeconds` and `shippedSeconds` for its owner |
| `PUT /api/games/<id>` | owner | Publish an update (same form; if there's no thumbnail, the old one is kept) |
| `PATCH /api/games/<id>` | owner | `{title?, description?, githubUrl?}`. A game's Hackatime project comes only from the editor when it's published |
| `DELETE /api/games/<id>` | owner | Delete the game (not allowed once it has approved ships) |
| `GET /api/games/<id>/<name>.love` | anyone | The game (with CORS for the player) |
| `GET /api/games/<id>/thumbnail.png` | anyone | Its thumbnail |
| `GET /api/games/<id>/source`, `/source/file?path=` | anyone | Its files, and one text file |
| `POST /api/games/<id>/play`, `/report` | anyone | Count a play; report `{reason, note}` |
| `POST /api/ref` `{code}` | anyone | A page was opened from a referral link: counts a visit and keeps the code for 30 days (`{counted}`) |
| `POST /api/games/<id>/like` | session | `{liked: true\|false}` (no body flips it); answers `{id, liked, likes}`. Not your own game |
| `GET /api/games/<id>/comments?cursor=&limit=` | anyone | `{comments: [{id, gameId, body, createdAt, author: {username, displayName, avatar}, yours, canDelete}], next}`, newest first |
| `POST /api/games/<id>/comments` | session | `{body}`; answers `{comment}` |
| `DELETE /api/comments/<id>` | author, the game's owner, or admin | |
| `POST /api/comments/<id>/report` | session | `{reason, note}`; answers `{ok, hidden, alreadyReported?}` |
| `GET, POST /api/games/<id>/devlogs` | anyone; owner | Devlogs; post one (`body`, required `image`) |
| `GET /api/devlogs?cursor=` | anyone | Everyone's devlogs, plus `gallery`. Empty while the gallery is closed, except for admins |
| `DELETE /api/devlogs/<id>` | author or staff | |
| `GET /api/games/<id>/ships` | anyone (approved) or owner (all) | Ships |
| `POST /api/games/<id>/ships` | owner (session) | Ship: `{note, survey: {heard, doingWell, improve}}` |
| `GET /api/games/<id>/ships/<ship>/<name>.love` | anyone | The game as it was shipped |
| `GET /api/users/<username>` | anyone | A profile: `{user: {username, displayName, avatar, createdAt, games, devlogs, ships, hours, likes, role}}` |
| `GET /api/users/<username>/avatar.png` | anyone | The avatar (a PNG, with an `ETag`, cached for an hour) |
| `GET /api/shop` | anyone | Items, plus your coins and what you ordered if you're signed in |
| `POST /api/shop/items/<id>/order` | session | Order |
| `GET/POST /api/auth/signup` | after Hack Club | Whether a sign-in is waiting for a username; `{username, displayName}` |
| `POST /api/auth/signout` | session | |
| `POST /api/auth/editor/code`, `/token`; `DELETE /token` | session; editor origin; editor | Signing in from the editor (the same as in Smitten; the popup posts `{type: 'cupid-sign-in', state, code}`) |
| `GET /api/account` | session or editor | `{user: {username, displayName, avatar, hackclub, hackatime, verified, verification, yswsEligible, hackatimeBanned, role, coins, createdAt, notifications}, via, eligible}`; `notifications` is how many are unread |
| `PATCH, DELETE /api/account` | session | Change the display name; delete the account (`{confirm: username}`) |
| `PUT, DELETE /api/account/avatar` | session | Upload an avatar (the PNG as the body); remove it. Both answer `{avatar}` |
| `GET /api/account/ysws` | session or editor | `{coins, verification, eligible, hackatime, ships, minHours, coinsPerHour, siteUrl}` for the editor |
| `GET /api/account/games`, `/ships`, `/ledger` | session or editor | |
| `GET /api/account/orders`, `/sessions`; `DELETE /sessions/<id>`; `POST /sessions/revoke-others` | session | |
| `GET /api/account/notifications` | session | `{notifications, unread}`: the latest 20, each `{id, type, unread, createdAt, link, title, actor, count, coins, delta, refund, item, text}` |
| `GET /api/account/notifications/unread` | session | `{unread}` |
| `POST /api/account/notifications/read` | session | Marks them all read; answers `{unread: 0}` |
| `POST /api/account/claim` | session or editor | Smitten's editor uses this to claim old games; here it always returns nothing |
| `POST /api/account/hackclub/refresh` | session | Fetch the verification status from Hack Club again |
| `DELETE /api/account/hackatime` | session or editor | |
| `DELETE /api/account/github`; `POST /api/games/<id>/github` | session or editor | Disconnect GitHub (revokes the token; the repositories stay); push a game to its repository again now |
| `POST /api/heartbeats` (`{guest?, since?, heartbeat: {project, entity, category, language?, isWrite?, lineno?, cursorpos?, lines?}}`) | editor, session or guest token | Keeps one heartbeat; answers `{stored, status}` |
| `POST /api/heartbeats/status` (`{guest?, since?, project?}`) | editor, session or guest token | `{seconds, waiting, signedIn, hackatime}`: today's time (only that project's, given one) and how sending to Hackatime stands |
| `POST /api/heartbeats/claim` (`{guest}`) | session or editor | Moves a guest's heartbeats to the account: `{moved}` |
| `POST /api/heartbeats/projects` (`{guest?, projects: [...]}`) | editor, session or guest token | `{projects: {name: seconds}}`: tracked coding time per project name (kept heartbeats + Hackatime stats when connected) |
| `GET /api/review/queue`; `GET /api/review/ships/<id>` | staff | |
| `POST /api/review/ships/<id>/claim`, `/release`, `/approve` (`{hours, justification, multiplier, feedback}`), `/reject` (`{feedback, auditNote, final}`; `final: true` is admin-only) | staff | |
| `GET /api/admin/stats`, `/users?q=&role=`, `/users/<name>`, `/reports` (`{games, comments}`), `/log`, `/sync`, `/addresses`, `/request` | admin | |
| `GET /api/admin/analytics/activity`, `/growth`, `/review`, `/economy`, `/referrals` (`?from=YYYY-MM-DD&to=YYYY-MM-DD`, UTC days; the last 30 days by default) | admin | Admin › Overview's charts: each answers its range, the same number of days before it, and the weeks since the first account. A user counts toward DAU on a day with 15+ minutes of coding time |
| `POST /api/admin/referral-links` `{code, label}`; `DELETE /api/admin/referral-links/<code>` | admin | Make a referral link; remove one nobody has used |
| `GET /api/admin/users/<name>/email` | admin | `{username, email}`, live from Hack Club (logged). `409` when they have to sign in again first |
| `POST /api/admin/users/<name>/role`, `/ban`, `/unban`, `/coins`; `DELETE /api/admin/users/<name>`, `/users/<name>/avatar` | admin | |
| `POST /api/admin/games/<id>/hide`, `/restore`; `DELETE /api/admin/games/<id>` | admin | |
| `POST /api/admin/comments/<id>/restore` | admin | Show a hidden comment again and close its reports |
| `POST /api/admin/gallery` `{open}` | admin | Open the gallery (`true`) or close it again (`false`); answers `{open}` |
| `GET /api/admin/shop`; `POST /api/admin/shop/items`; `PATCH, DELETE /api/admin/shop/items/<id>`; `PUT …/image` | admin | |
| `GET /api/admin/orders?status=`, `/orders/<id>`; `POST /orders/<id>/fulfil`, `/reject` | admin | Sending (`fulfil`) a grant order sends its grant through HCB |
| `POST /api/admin/orders/<id>/grant` `{went, hcbId?, note?}` | admin | After a grant HCB never answered about: whether it went (checked on HCB) |
| `GET, DELETE /api/admin/hcb` | admin | Whether HCB is connected; disconnect it |
| `POST /api/admin/sync/<id>/retry`; `POST /api/admin/addresses/ban`, `/unban` | admin | |

## Limits of this version

- **Hackatime is trusted.** Hours are whatever Hackatime tracked. The site
  stamps and checks the editor's heartbeats before they go, but time tracked
  in other editors goes to Hackatime directly. Reviewers see the time for each
  project and the trust level that Hackatime gives the maker.
- **One reviewer per ship.** There's no way to get a second opinion or to
  escalate a ship, but admins can correct someone's coins if they give a
  reason.
- **There's no email.** Smitten used email for password resets, but Hack Club
  has people's email addresses, and there are no passwords here. People find
  out about reviews and orders on the site.
- **Offset pagination and `ILIKE` search.** That's plenty for a program of
  this size. Uploads of up to 25 MB are held in memory while they're checked.
