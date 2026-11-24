# Running Cupid on Orchard

[Orchard](https://orchard.hackclub.com) is Hack Club's hosting. One image
(the `Dockerfile` at the root of the repository) runs both parts of Cupid:

| Deployment | Command | Port | What it is |
| --- | --- | --- | --- |
| `cupid-site` | `node platform/src/server.js` (the default) | 8787 | The YSWS site |
| `cupid-editor` | `node platform/scripts/serve-editor.mjs` | 8080 | The editor |

The two parts run on two host names, so that the editor never sees the
cookies of the site.

Orchard builds from GitHub. The Orchard GitHub App must be installed on the
account that owns the repository.

## Settings for the site

Plain variables:

| Variable | Value |
| --- | --- |
| `PUBLIC_URL` | The address of the site, for example `https://cupid.hackclub.com` |
| `EDITOR_URL` | The address of the editor, with a `/` at the end |
| `EDITOR_ORIGINS` | The origin of the editor (the same address, without the `/`) |
| `ADMIN_SLACK_IDS` | The Slack IDs of the people who run the program |

The image already sets `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=8787`,
`DATA_DIR=/data` and `TRUST_PROXY=1`.

Secrets (in Orchard, mark these as secret, so that nobody can read them back):

| Variable | Where it comes from |
| --- | --- |
| `SECRET` | 64 random hex characters (`openssl rand -hex 32`). If it changes, everyone has to connect Hack Club and Hackatime again |
| `ADMIN_TOKEN` | 48 random hex characters, for `scripts/admin.mjs` |
| `HACKCLUB_CLIENT_ID`, `HACKCLUB_CLIENT_SECRET` | The app at auth.hackclub.com, with the redirect address `<PUBLIC_URL>/auth/hackclub/callback` |
| `HACKATIME_CLIENT_ID`, `HACKATIME_CLIENT_SECRET` | The OAuth app in Hackatime, with the redirect address `<PUBLIC_URL>/auth/hackatime/callback` |
| `AIRTABLE_TOKEN`, `AIRTABLE_BASE_ID` | The base of the program for the YSWS database |

Until the Hack Club variables are set, nobody can sign in. The site says so in
its log when it starts.

## Storage

The site keeps its database and the game files in `/data`. Give the site a
persistent volume (a PVC of 5 Gi is plenty to start) that is mounted at
`/data`. Without one, a restart deletes every account and game. Run only one
copy of the site, because SQLite works from one process.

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
- The site runs as the unprivileged `node` user. Tokens from Hack Club and
  Hackatime, and shipping addresses, are encrypted at rest with `SECRET`.

## How Cupid is set up now

| | |
| --- | --- |
| Orchard project | **Cupid**, in the YSWS organization |
| Code | `hackclub/cupid` (private), branch `main`. A push to `main` builds and deploys both parts |
| The site | `cupid-site`, at https://cupid.hackclub.com (the DNS record is `cupid` in `hackclub/dns`). Its volume `cupid-data` (5 Gi) is mounted at `/data` |
| The editor | `cupid-editor`, at https://13754ab6e1-aeb8af.k.hackclub.dev for now |
| Protection | Orchard sign-in on every address. On the site, `/api` and `/player` stay public |
| Health checks | The site: `/api/config` on port 8787. The editor: `/healthz` on port 8080. Set the port by hand: when it is empty, Orchard checks port 80, and the pods never become ready |
| Resources | The site asks for 0.5 CPU and 512 MiB (it holds uploads of up to 25 MB in memory). The editor asks for 0.25 CPU and 256 MiB |

Some settings are left out on purpose:

- `SECRET` is not set. The site makes one when it starts for the first time
  and keeps it in `/data/secret`, on the volume, so it never leaves the
  container.
- `ADMIN_TOKEN` is not set, so the admin API refuses every request. Admins
  use the `/admin` page after they sign in.
- The variables for Hack Club Auth, Hackatime and Airtable are not set yet,
  so nobody can sign in. Add them as secrets on `cupid-site`, and add your
  Slack ID to `ADMIN_SLACK_IDS`.

To give the editor its own name later, add a record in `hackclub/dns` (for
example `editor.cupid`), add that address to `cupid-editor`, and change
`EDITOR_URL` and `EDITOR_ORIGINS` on `cupid-site`.
