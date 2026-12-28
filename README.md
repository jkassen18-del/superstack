# Super Stack

A documentation and knowledge platform for organisations. It has one main hub
and a site for each team, so people can find, write and share what they know.

> **Status: early.** You can run it, sign in with a passkey, make team sites, and
> write, publish and share pages that are saved in a database. It has not run on
> the internet yet, and the functions under [Planned](#planned) are not built. Keep
> another copy of important documents until you have
> [restored a backup](docs/backup.md) of your own site.

## Purpose

- **One place to look.** Search every page you may read, whichever team wrote it.
- **Each team owns its site.** Owners choose its look and the team writes its
  own pages, without a developer.
- **Easy to write.** Type and see the finished page. Markdown is optional.
- **Clear access.** Every page shows who can read it.
- **Open format.** Pages are plain Markdown, so you can take them elsewhere.

## Set up

Super Stack runs on your own server, on any cloud or in a container.
[Run your own site](docs/host.md) shows how. It needs no other service.

To try it on your own computer, you need [Node.js](https://nodejs.org) 22.13 or later:

    git clone https://github.com/jkassen18-del/superstack
    cd superstack
    npm ci
    npm start

Then make the first account:

1. Open `http://localhost:8787/sign-in#setup`.
2. Enter the setup secret `local-setup-secret`, your name and your email address.
3. Create a passkey when your device asks.
4. Choose **New team**, then **New page**.

Your pages are kept in the folder `data`. Safari does not keep the sign-in on
`http://localhost`, so use another browser there. `local.env` is only for your own
computer: its secrets are public.

| Command | What it does |
|---|---|
| `npm start` | Builds the app and runs everything on your own computer |
| `npm run api` and `npm run dev` | Run both, each in its own terminal, to see changes to the interface as you make them |
| `npm run build` | Checks the types, and builds the app into `dist/` and the server into `build/` |
| `npm run serve` | Runs the built site with your own settings ([Run your own site](docs/host.md)) |
| `npm test` | Runs the tests |
| `npm run restore` | Opens a backup ([Backup and restore](docs/backup.md)) |
| `npm run cloudflare` | Runs everything as on Cloudflare, which is optional |

## Use it

1. **Find a page.** Press <kbd>Ctrl</kbd>+<kbd>K</kbd> (<kbd>⌘</kbd>+<kbd>K</kbd>
   on a Mac) and type words from the title or the text.
2. **Open a team site.** Choose a team in the sidebar to see its pages and people.
3. **Write a page.** Choose **New page** on a team site and pick a template, or
   open a page and choose **Edit**. Your draft is saved while you write.
4. **Publish it.** A new page stays private to you until you publish it. Choose who
   can read it as you publish.
5. **Put pages in order.** Choose **New subpage** on a page, or **Move** to put a page
   somewhere else.
6. **Share it.** Choose **Share** to add people or change who can read the page.
7. **Manage people.** An admin chooses **Admin** to invite someone, and sends them the
   link. A team owner chooses **Manage people** on the team site.
8. **Bring your own pages.** Choose **New page**, then **Import files**.
9. **Take a page with you.** Choose **Export** on a page.

### Who can do what

| Role | Read team pages | Write and edit | Publish to the public |
|---|---|---|---|
| Viewer | Yes | No | No |
| Editor | Yes | Yes | No |
| Owner | Yes | Yes | Yes |

| Page access | Who can read it |
|---|---|
| Public | Anyone on the internet |
| Company | Everyone in the organisation |
| Team | Members of the team |
| Private | The author, and people they share it with |

## Functions

### Writing

- **Visual editor:** what you type looks like the finished page. Type `/` to add
  a block and `[[` to link a page.
- **Markdown editor:** the same page as text, with a preview beside it. Change
  between the two at any time.
- **Paste** from word processors and web pages. Headings, lists, tables and links
  are kept. Scripts, styles and linked images are left out. A copied picture is uploaded.
- **Templates** for meeting notes, how-to guides, decisions, project plans and
  incident reviews.
- **Drafts** are saved while you write. If two people change the same page, the
  second sees both texts and chooses.
- **Version history:** read older versions of a page and restore one.
- **Trash:** bring a deleted page back, or delete it for good as an owner.
- **Import** Word, Excel and Markdown files, up to 100 at a time. Hidden sheets, rows
  and columns, comments and deleted text stay behind.
- **Export** a page to Word, Excel, PDF or Markdown. Charts become tables in Word.
- **Pages inside pages**, in an order you choose.
- **API references:** add an OpenAPI 3 file in JSON to a team site. People can look up its
  endpoints, see the examples and copy code for a request.

### Blocks

| Block | Use it for |
|---|---|
| Headings, lists, checklists, quotes, code, tables | Everyday text |
| Note, tip and warning | Things a reader must not miss |
| Status | A coloured label, such as "In progress" |
| Expand | Detail that stays hidden until opened |
| Page link | A link to another page, by its title |
| Image | PNG, JPEG, GIF, WebP or AVIF, up to 10 MB. A photo loses its location before it is uploaded |
| Video | MP4 or WebM, up to 90 MB |
| File | PDF, Word, Excel, PowerPoint and text files to download, up to 25 MB |
| API endpoint | A link to an endpoint of an API of the team. **Copy for a page** on an endpoint gives one for any team |
| Chart | Bar, stacked bar, line, area, pie, doughnut and scatter charts from a table |
| Diagram | Flowcharts, sequences, timelines, mind maps, Gantt charts and more, from [Mermaid](https://mermaid.js.org) text |

### Team sites

- Each site has its own colour, banner and description, which an owner can change.
- The people of the team are listed with their role.

### Finding

- **Search** in titles, text and API endpoints, and commands for sites and common actions.
- **Linked from:** each page lists the pages that link to it.
- **Graph:** a map of pages and the links between them.

- **Labels:** choose one to find every page that has it, or search for `label:name`.

### Working together

- **Comments** on a page or on words you select, with replies. Resolve one when it is
  done. Only colleagues who can read the page see them, never visitors or guests.
- **Old comments stay with the people who could read them.** When you open a page to
  more people, they see only what is written from then on.
- **Suggest a change** to any page you can read. People who edit the page see what is
  different, block by block, and publish it or send it back with a reply. Only people
  who can edit the page can add new images and files to a change.
- **Changes come together.** When others changed the page meanwhile, both changes are
  kept. If the same block changed twice, you choose.
- **Protect** an important page as an owner. Every change then needs the approval of an
  owner or a reviewer you name. Nobody approves their own change.
- **See who is editing** the same page now.
- **Watch** a page to see new versions and comments under **Updates**.

### Sign-in and access

- Passkeys only, by invitation, with recovery codes.
- The server enforces the access rules above on every request, also for images and files.
- Admins invite people, end their access and read a log of what changed.

### AI assistants

- Connect Claude or ChatGPT to your account with the address under **Connected
  assistants** on your account page. It then searches and reads what you can read,
  and nothing else.
- If you allow it, an assistant also writes private drafts, or suggests a change to a
  page. It can never publish, share or delete. You read its text and decide.
- Your account page lists the assistants you connected. Disconnect one there, and it
  loses access at once.
- What an assistant reads goes to the company that runs it. Check that your
  organisation allows this before you connect one.

### Backups

- An encrypted copy of everything, every day, in a separate place. Admins see when the last
  one finished.
- [Backup and restore](docs/backup.md) explains how to turn this on and how to restore.

### For everyone

- Light and dark appearance, phone and desktop layouts, keyboard control and
  reduced motion.

## Planned

- Single sign-on

## Security

Page content is Markdown with a fixed set of blocks. Pages cannot contain
scripts or raw HTML. Every request is limited in number and size
([Limits](docs/architecture.md#limits)). Report a vulnerability as described in
[SECURITY.md](SECURITY.md).
