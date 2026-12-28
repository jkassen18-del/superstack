# Backup and restore

For whoever runs a site. The site makes an encrypted backup every day. You restore one
with a tool on your own computer, into an empty database.

## Turn backups on

1. Make a key: `openssl rand -base64 32`.
2. Save the key in a password manager that two people can open. **Without the key, nobody
   can read a backup.** Keep it apart from the backups.
3. Set `BACKUP_KEY` to the key, and `BACKUPS` to a folder on another disk. The container set-up
   does the second one by itself ([Run your own site](host.md)).
4. **Copy that folder to another building or cloud every day**, with the tool your organisation
   already uses. A fire or a stolen computer takes a disk beside it too. What leaves is
   encrypted. With containers, the folder is the volume `backups`:

       docker compose cp site:/backups/. <a folder that is copied elsewhere>

An admin sees under **Admin**, **Backups** when the last one finished. Look there once a
month, and restore one into a test environment every three months.

## What a backup holds

| In a backup | Not in a backup |
|---|---|
| People, their passkeys (public part only), teams and roles | Sessions, recovery codes, invitations and connected assistants |
| Pages, drafts, versions, subpages, links and shares | The search index. The tool builds it again |
| Images and files | Notices on the account page |
| The activity log | Secrets of the site |

- A backup holds private pages too. Give access to the backups and the key only to people
  who may see everything.
- A backup is not one moment, because the site stays in use. Each page is copied with its
  draft and shares as they were at one moment. The backup reads who has access before and
  after the pages, and a restore keeps the lower access.
- Daily backups stay for a week. One of each week stays for four weeks. The copy of a deleted
  file stays for 28 days.
- When you erase someone's data, it stays in backups for up to 28 days. After a restore,
  erase it again.
- All changes since the last backup are lost in a restore.

## Restore

You need the backups, the key, and Super Stack in the version that the site ran. Practise this
on another computer every three months.

### With containers

Run these in the folder with `compose.yaml` and `.env`. On a new computer, set both up first
([Run your own site](host.md)), but do not start the site. Then copy your backups into the volume:

    tar -C <folder with the backups> -c . | docker compose run --rm -T site tar -C /backups -x

1. **Stop the site, and put the old data aside**, if there is any.

       docker compose stop site
       docker compose run --rm site sh -c 'mkdir /data/old && mv /data/site.db* /data/files /data/old/'

2. **Open the newest backup.** `--admin` gives a link with which this admin makes a new passkey.
   You need it only when the site gets another address, because passkeys belong to one address.

       docker compose run --rm site node build/restore/restore.js /backups /data/restored --admin ana@example.com

3. **Read what it prints.** It lists the number of rows, the admins, who has less access than
   before, and what is missing. The same text is in `/data/restored/report.txt`. When the numbers
   are too low, take one of the other backups it names, with `--backup <name>` and a new folder.
4. **Fill the site.** This stops when `/data` already holds one.

       docker compose run --rm site node build/server/server.js --load /data/restored

5. **Start it for admins only.** Add `CLOSED=yes` to `.env`, make a new `AUTH_SECRET` there, and
   run `docker compose up -d`.
6. **Check access.** Sign in as an admin. Under **Admin**, look at everyone's status and at the
   activity log. End the access of people who left after the backup was made. Look at the
   people of each team.
7. **Open the site.** Remove `CLOSED` and run `docker compose up -d`. Everyone signs in again,
   makes new recovery codes and connects their assistants again.
8. **Clean up.** `restored` is not encrypted, so delete it first. The site no longer knows the
   backups from before the restore, so it never deletes them: do that after 28 days.

       docker compose run --rm site rm -r /data/restored /data/old

### Without containers

The steps are the same. These are the commands, with the settings of the site
([Settings](host.md#settings)) and a `DATA` that names a new folder:

    node build/restore/restore.js <folder with the backups> restored
    node --env-file=<your settings> build/server/server.js --load restored

- `--pages` also writes every published page as a Markdown file.
- The tool asks for the key when `BACKUP_KEY` is not set.

### On Cloudflare

Copy the bucket to an encrypted disk, for example with
[rclone](https://developers.cloudflare.com/r2/examples/rclone/), and open it with
`npm run restore -- <folder> restored`. Then make a new database and a new bucket for files, set
`CLOSED`, deploy, and fill them:

    npx wrangler d1 migrations apply <database> --remote
    npx wrangler d1 execute <database> --remote --file restored/restore.sql
    rclone copy restored/files r2:<bucket for files>

For a mistake in the last days,
[Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) may lose less.

## Change the key

Set a new `BACKUP_KEY` and a new, empty place for the backups together. The site then copies
everything again. Keep the old place and the old key for 28 days.

## When something is wrong

| What you see | What to do |
|---|---|
| "was made with another key" | Use the key that was set when the backup was made |
| "is damaged or was changed" | Do not use this backup. Take another one, and find out who changed it |
| "is missing" | The copy of the backups is not complete. Copy it again |
| Admin shows no new backup | Look at the log of the site |
| "already holds a site", or `NOT NULL constraint failed: accounts.name` | The database is not empty. Use a new one |

## Restore log

| Date | From | Into | Result |
|---|---|---|---|
| 26 December 2026 | Local D1 and R2 | An empty local D1 and R2 | The same rows in the 13 tables that existed then, and a file of 9.5 MB. An admin signed in with the link, and visitors were kept out |
| 27 December 2026 | A container with a browser and a proxy in front | An empty container | The same rows in the 8 tables that were counted, and the same picture. An admin signed in with the link, and visitors were kept out |

No backup of a deployed site has been restored yet.
