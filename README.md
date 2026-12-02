# Nutmeg

Nutmeg is a small, private family tree app. Support: nutmeg.familytree@gmail.com. Family members can browse the tree, open anyone's details, and suggest changes. Admins approve those changes before they show up.

Built with Astro (server mode) and SQLite. SQLite comes built into Node, so it runs as a single small Node process with one database file and no other services.

## Roles

| | Member | Admin | Super admin |
|---|:-:|:-:|:-:|
| View the tree and details | ✓ | ✓ | ✓ |
| Add/edit people, link/unlink relatives, mark deceased | suggests (needs approval) | ✓ applied immediately | ✓ |
| Remove people from the tree | | ✓ | ✓ |
| Approve or reject members' changes | | ✓ | ✓ |
| Invite people | | members | members & admins |
| Create password-reset links | | for members | for anyone |
| Change roles, disable or delete accounts | | | ✓ |
| Site settings, backup download | | | ✓ |

Every change, including admins' own, is recorded on the Approvals page, so it doubles as an audit log.

## Growing the tree

People are linked by parent/child and partner relationships, not by a fixed root. You can add parents above anyone (for example, above the person you started with), plus children, partners and siblings below them. The tree view lays out every generation automatically. Dates can be partial (`1923`, `1923-05`) for older records.

## Features

- **Tree view.** Three views. *Circle* (the default) shows everyone as dots, with the oldest generation in the middle and each later generation on a ring further out. *Focused* shows one person with their ancestors above, partners and siblings beside them, and descendants below; click anyone to re-centre on them (a **+** on a card means they have relatives not shown). *Whole family* shows everyone at once as cards. Zoom, pan, search, and click anyone for their details. The tree page remembers your choice of view.
- **Relationship explainer.** Link yourself to your person in the tree (Account page). Then everyone's card and profile says how they're related to you: "great-aunt", "second cousin once removed", "half-brother", "mother-in-law", "stepson", "aunt by marriage". For blood relatives it also names the common ancestors.
- **Notifications.** Today's birthdays and death anniversaries, everything coming up in the next 30 days, and recent tree activity: new additions, newborns (born within a year of being added) and deaths. Unread items show as a badge in the nav. Everything is in-app, so there's no email service to pay for.
- **Announcements.** Admins can post news, events (with a date), maintenance notices and site updates. They can pin one to show it as a banner on the tree page. Members can dismiss banners.
- **Editing.** Update people from their profile or the tree panel (admins can also remove them), and change a partnership's status (married, partner, separated, divorced). Members' edits go to the approvals queue.

## Invites and password resets

To keep hosting free of email services, invites and reset links appear on screen for the admin to copy and send however they like (text, WhatsApp, email). Invite links last 7 days and reset links last 24 hours. Each link works once.

## Running locally

```sh
pnpm install
pnpm dev            # http://localhost:4321
```

On first visit you'll be asked to create the super admin account. Data is stored in `data/family.db`.

## Deploying

Nutmeg is one Node process plus one SQLite file. It needs Node 22.13 or later, a disk that persists between deploys, and HTTPS in front. There's no `.env` file: settings are environment variables, set wherever you host it.

**`SITE_URL` must be set when building**, to the address people will use (for example `https://tree.example.com`). Behind a proxy, Astro only trusts the incoming address once it's listed. Without it, every form, including sign-in, is rejected as cross-site, and invite links point at `localhost`. On Railway, the default `*.up.railway.app` address is picked up automatically from `RAILWAY_PUBLIC_DOMAIN`.

### Railway

1. **New project → Deploy from GitHub repo**, and pick this repo. Railway detects pnpm and runs `pnpm install`, `pnpm build` and `pnpm start`.
2. **Add a volume** to the service (right-click the service → Attach volume) mounted at `/data`. Without one, the database is wiped on every deploy.
3. **Variables** (service → Variables):

   | Variable | Value |
   |---|---|
   | `DATABASE_PATH` | `/data/family.db` |
   | `HOST` | `0.0.0.0` (Railway can't reach the app otherwise) |
   | `SETUP_TOKEN` | A long random string. You'll type it once when creating the super admin. |
   | `SITE_URL` | Only if you add a custom domain, e.g. `https://tree.example.com`. |

   Railway sets `PORT` itself. Changing a variable triggers a rebuild, which `SITE_URL` needs.
4. **Settings → Networking → Generate domain** (or add your own). Open it, enter the `SETUP_TOKEN`, and create the super admin.
5. **Set a spending cap:** Workspace → Usage → Set usage limits. Add a custom email alert and a hard limit. At the hard limit Railway takes the app offline until you raise it, so pick something comfortably above normal use (Nutmeg idles at well under the Hobby plan's included usage).

### A small server (VPS)

A Hetzner, DigitalOcean or Vultr server costs around £4–6/month at a fixed price.

```sh
pnpm install --frozen-lockfile
SITE_URL=https://tree.example.com pnpm build
DATABASE_PATH=/var/lib/nutmeg/family.db SETUP_TOKEN=some-secret PORT=4321 pnpm start
```

Put it behind a reverse proxy that provides HTTPS. [Caddy](https://caddyserver.com) is the simplest:

```
tree.example.com {
	reverse_proxy localhost:4321
}
```

If you use nginx, pass the host and scheme through (`proxy_set_header Host $host;` and `proxy_set_header X-Forwarded-Proto $scheme;`).

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `SITE_URL` | — | The public address, e.g. `https://tree.example.com`. **Needed at build time** behind any proxy; see above. |
| `DATABASE_PATH` | `data/family.db` | Where the SQLite file lives. Must be on persistent storage. |
| `PORT` / `HOST` | `4321` / `localhost` | Where the server listens. Use `HOST=0.0.0.0` on Railway and in containers. |
| `SETUP_TOKEN` | — | If set, creating the first super admin requires this code. Recommended, so nobody else can claim a fresh deployment. |
| `COOKIE_SECURE` | `true` in production | Set to `false` only if testing a production build over plain HTTP. |

### Backups

The super admin can download a JSON export from Settings. For a full backup, copy the database safely while the app runs (on Railway, Volumes also offer backups in the volume's settings):

```sh
sqlite3 /var/lib/nutmeg/family.db ".backup /backups/family-$(date +%F).db"
```
