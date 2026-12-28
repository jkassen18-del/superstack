# Run your own site

For whoever runs a site. Super Stack runs on a server in your own building, on a virtual
machine at any cloud company, or as a container. It needs no other service. The site is one process, one database file and one folder of files. It is tested on Linux.

| | You need |
|---|---|
| Computer | 1 processor and 512 MB of memory are enough to start. Disk space for your files, and the same again for backups |
| Name | A name for the site, such as `docs.example.com`. Passkeys belong to this name, so choose it first |
| HTTPS | Browsers allow passkeys only over HTTPS. The container set-up below does this by itself |

## With containers

You need [Docker](https://docs.docker.com/engine/install/) or another tool that reads
`compose.yaml`. The name of the site must lead to this computer.

1. **Get the code.**

       git clone https://github.com/jkassen18-del/superstack
       cd superstack

2. **Write the settings** into a new file named `.env` in this folder. Make each secret with
   `openssl rand -base64 32`, and use a different one for each line.

       DOMAIN=docs.example.com
       AUTH_SECRET=<a secret>
       SETUP_SECRET=<a secret>
       BACKUP_KEY=<a secret>

   Save the `BACKUP_KEY` in a password manager that two people can open. Without it, nobody
   can read a backup.

3. **Start it.**

       chmod 600 .env
       docker compose up -d --build

4. **Make the first account.** Open `https://docs.example.com/sign-in#setup` and enter the
   `SETUP_SECRET`. Then remove that line from `.env` and run `docker compose up -d` again.
5. **Copy the backups to another place.** They are in the volume `backups`, on the same computer.
   See [Backup and restore](backup.md).

The proxy in `compose.yaml` ([Caddy](https://caddyserver.com)) gets a certificate from
Let's Encrypt, so the computer must be reachable from the internet on ports 80 and 443. For a
name that only exists inside your organisation, use your own proxy and certificate:
[Your own proxy](#your-own-proxy).

## Without containers

You need [Node.js](https://nodejs.org) 22.13 or later and a proxy that adds HTTPS.

    npm ci
    npm run build
    node --env-file=/etc/superstack.env build/server/server.js

After the build, the site needs only the folders `build`, `dist` and `migrations` and the file
`package.json`. Let your system start it again after a failure and after a restart of the
computer, for example with systemd. Run it as a user that can write only to the folders in
`DATA` and `BACKUPS`.

## Settings

| Name | What it is |
|---|---|
| `ORIGIN` | The address that people open, such as `https://docs.example.com`. Needed |
| `AUTH_SECRET` | At least 32 random characters. Needed. When you change it, everyone signs in again |
| `SETUP_SECRET` | For the first admin only. Remove it afterwards |
| `DATA` | The folder for the database and the files. `data` if you do not set it, `/data` in the container |
| `BACKUPS`, `BACKUP_KEY` | The folder for backups, and the key that closes them. Set both or neither |
| `FILES_GB` | Room for all uploaded files together, in GB. 50 if you do not set it. Backups need as much again |
| `PORT`, `HOST` | Where the site listens. Port 8787 on every address of the computer if you do not set them |
| `PROXIES` | How many proxies stand in front of the site. 0 if you do not set it |
| `ASSISTANTS` | The hosts whose AI assistants people may connect, with spaces between them. `claude.ai chatgpt.com` if you do not set it. Set it to nothing to turn this off |
| `CLOSED` | `yes` lets only admins in, after a restore |

## Your own proxy

Any proxy that adds HTTPS works, such as nginx, Apache, Traefik or a load balancer of your
cloud company. It must:

- pass every address on to the site, without changing the `Host` or the path
- take uploads of 90 MB, and give them time to arrive
- add the address of the caller to `X-Forwarded-For`

Set `PROXIES` to the number of proxies that do this. **With a number that is too low, all
people share one limit on requests. With one that is too high, a caller can pretend to be
someone else and pass the limits.** Let nobody reach the port of the site except the proxy:
set `HOST` to `127.0.0.1` when both run on the same computer.

## A new version

1. Check under **Admin**, **Backups** that there is a backup of today.
2. Get the new code and start it: `git pull`, then `docker compose up -d --build`. Without
   containers, run `npm ci` and `npm run build`, and start the site again.

The site brings its database up to date when it starts. Each step is done as a whole or not at
all. To go back to an older version after that, restore a backup from before.

## Limits of this set-up

- **One process for one site.** Do not start two from the same folder. For more people, use a
  faster computer.
- `DATA` must be on a disk of the computer or a volume of the cloud company, not on a network
  drive: the database file can break there.
- The database is not encrypted by the site. Use an encrypted disk.
- A site that needs several computers at once needs another database. An adapter for Postgres is
  planned.

## Watch it

- `/api/health` answers `{"status":"ok"}` while the site runs.
- Errors go to the log of the process. They never hold the text of a page, a name or an address.
- On a stop signal the site ends the requests under way, for up to 8 seconds, and closes the
  database.

## Cloudflare instead

The same app also runs on [Cloudflare Workers](https://developers.cloudflare.com/workers/), with D1
as the database and R2 for files. Nothing else in the app depends on it.

- Bind D1 as `DB` and apply `migrations/`. Bind a private R2 bucket as `FILES`, another one as
  `BACKUPS`, and a rate limit as `PACE`, as `wrangler.local.jsonc` does.
- All files together can take 4 GB there. With their backup, this stays inside the free plan.
- The settings `ORIGIN`, `AUTH_SECRET`, `SETUP_SECRET`, `BACKUP_KEY`, `ASSISTANTS` and `CLOSED` mean the
  same there.
- `npm run cloudflare` runs this set-up on your own computer.
- Cloudflare may ask for a payment card before it turns R2 on.
