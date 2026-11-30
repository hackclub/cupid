# Running Cupid on Orchard

[Orchard](https://orchard.hackclub.com) is Hack Club's hosting. One image
(the `Dockerfile` at the root of the repository) runs both parts of Cupid:

| Deployment | Command | Port | What it is |
| --- | --- | --- | --- |
| `cupid-site` | `node platform/src/server.js` (the default) | 8787 | The YSWS site, and the editor at `/editor/` |
| `cupid-editor` | `node platform/scripts/serve-editor.mjs` | 8080 | The editor on its own host name (the old address) |

The site serves the editor at https://cupid.hackclub.com/editor/. Games that
you run in it play in the site's player at `/player/`, in a sandbox with no
origin of its own, so game code never gets the site's cookies. `cupid-editor`
still runs the editor at its old address, so that projects that people saved
in their browser there aren't lost; it can go once nobody uses it.

Orchard builds from GitHub. The Orchard GitHub App must be installed on the
account that owns the repository.

## Settings for the site

Plain variables:

| Variable | Value |
| --- | --- |
| `PUBLIC_URL` | The address of the site, for example `https://cupid.hackclub.com` |
| `EDITOR_URL` | `https://cupid.hackclub.com/editor/`, or leave it out: that is the default |
| `EDITOR_ORIGINS` | Other copies of the editor that may sign in and publish (the old `cupid-editor` address). The one at `/editor/` always may |
| `ADMIN_SLACK_IDS` | The Slack IDs of the people who run the program |

The image already sets `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=8787`
and `TRUST_PROXY=1`.

Secrets (in Orchard, mark these as secret, so that nobody can read them back):

| Variable | Where it comes from |
| --- | --- |
| `DATABASE_URL` | The PostgreSQL database of the project: `postgres://<user>:<password>@<internal host>:5432/<database>`. Inside the cluster it needs no TLS; if it does, add `?sslmode=require` |
| `SECRET` | 64 random hex characters (`openssl rand -hex 32`). Required: the site won't start without it. If it changes, everyone has to connect Hack Club and Hackatime again |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | The R2 bucket for uploaded files, and an API token with "Object Read & Write" on it, from the Cloudflare dashboard |
| `ADMIN_TOKEN` | 48 random hex characters, for `scripts/admin.mjs` |
| `HACKCLUB_CLIENT_ID`, `HACKCLUB_CLIENT_SECRET` | The app at auth.hackclub.com, with the redirect address `<PUBLIC_URL>/auth/hackclub/callback` |
| `HACKATIME_CLIENT_ID`, `HACKATIME_CLIENT_SECRET` | The OAuth app in Hackatime, with the redirect address `<PUBLIC_URL>/auth/hackatime/callback` |
| `AIRTABLE_TOKEN`, `AIRTABLE_BASE_ID` | The base of the program for the YSWS database |

Until the Hack Club variables are set, nobody can sign in. The site says so in
its log when it starts. Without `DATABASE_URL` or `SECRET`, it doesn't start,
and its log says which one is missing.

## Storage

The site keeps nothing on the container's disk, so it needs no volume, and
more than one copy can run at once.

- **The database** is the project's PostgreSQL (`DATABASE_URL`). The site
  creates and updates its tables itself when it starts. Turn on scheduled
  backups for the database in Orchard.
- **Uploaded files** (games, thumbnails, the copy that each ship keeps, and
  the pictures of devlogs and the shop) go to the R2 bucket, as Hack Club's
  rules for YSWS hosting ask. Until the `R2_*` variables are set, files are
  kept in PostgreSQL instead. Once they're set, move those files to R2 by
  running `node platform/scripts/move-files-to-r2.mjs` once in a pod of
  `cupid-site`.

The log says at start where the data and the files are, for example
`data in PostgreSQL at <host>:5432/<database>` and `Files: Cloudflare R2,
bucket "…"`.

## Settings for the editor

| Variable | Value |
| --- | --- |
| `PORT` | `8080` |
| `SITE_URL` | The address of the site (`PUBLIC_URL` above) |

The editor has no secrets and no storage. Everything that people make stays
in their own browser until they publish it.

## Protection while you test

Before launch, put both host names behind Orchard's own sign-in (protection
mode `orchard`). Then only members of the project can open them. Leave these
paths of the site public, because browsers send no Orchard cookie with them:

- `/api/`: the editor calls it from another host name.
- `/player/`: games run in a sandboxed frame that has no cookies.

Remove the protection when the Hack Club app is ready and the program opens.

## What the image does for security

- Both servers send a Content-Security-Policy, `X-Content-Type-Options`,
  a referrer policy and, behind HTTPS, `Strict-Transport-Security`.
- Other sites can't put the site in a frame. Games run in a sandboxed frame
  without `allow-same-origin`, so a game can't act as the person who plays it.
- The editor's policy limits connections to its own host, the site, Hackatime
  and jsDelivr. A game that runs in the editor can't send data anywhere else.
- The site runs as the unprivileged `node` user, and writes nothing to disk.
  Tokens from Hack Club and Hackatime, and shipping addresses, are encrypted
  at rest with `SECRET`. The R2 bucket stays private: the site serves the
  files itself, after it checks that the game is public.

## How Cupid is set up now

| | |
| --- | --- |
| Orchard project | **Cupid**, in the YSWS organization |
| Code | `hackclub/cupid` (private), branch `main`. A push to `main` builds and deploys both parts |
| The site | `cupid-site`, at https://cupid.hackclub.com (the DNS record is `cupid` in `hackclub/dns`). It used a volume, `cupid-data` (5 Gi) at `/data`, which this version no longer reads: it needs `DATABASE_URL` and `SECRET` instead (see "Storage"). Remove the volume once the site runs on PostgreSQL |
| The editor | https://cupid.hackclub.com/editor/ (served by `cupid-site`). The old copy, `cupid-editor`, is still at https://13754ab6e1-aeb8af.k.hackclub.dev |
| Protection | Orchard sign-in on every address. On the site, `/api` and `/player` stay public |
| Health checks | The site: `/api/config` on port 8787. The editor: `/healthz` on port 8080. Set the port by hand: when it is empty, Orchard checks port 80, and the pods never become ready |
| Resources | The site asks for 0.5 CPU and 512 MiB (it holds uploads of up to 25 MB in memory). The editor asks for 0.25 CPU and 256 MiB |

Some settings are left out on purpose:

- `ADMIN_TOKEN` is not set, so the admin API refuses every request. Admins
  use the `/admin` page after they sign in.
- The variables for Hack Club Auth, Hackatime and Airtable are not set yet,
  so nobody can sign in. Add them as secrets on `cupid-site`, and add your
  Slack ID to `ADMIN_SLACK_IDS`.

To keep save files between runs in the editor and on game pages, give the
player its own host name: add a record in `hackclub/dns` (for example
`play.cupid`), add that address to `cupid-site` with the same protection
bypass for `/player`, and set `PLAYER_URL` to it.
