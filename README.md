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

Set `SETUP_TOKEN` to a long random value before the first start. A production server won't let anyone create the first account without it, so a stranger can't claim a fresh deployment as super admin. The same code later lets the super admin reset their own password at `/recover`.

Behind a proxy, set `SITE_URL` to the site's public address (Railway's own domain is picked up automatically). Until it's set, every visitor looks like they come from the proxy's IP, so sign-in lockouts would be shared by everyone.
