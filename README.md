# Super Stack

A documentation and knowledge platform for organisations. It has one main hub
and a site for each team, so people can find, write and share what they know.

> **Status: early.** The interface works today with sample data, and your
> changes last until you reload the page. Accounts, saved pages and the other
> functions under [Planned](#planned) are not built yet. Do not use it for real
> documents.

## Purpose

- **One place to look.** Search every page you may read, whichever team wrote it.
- **Each team owns its site.** Owners choose its look and the team writes its
  own pages, without a developer.
- **Easy to write.** Type and see the finished page. Markdown is optional.
- **Clear access.** Every page shows who can read it.
- **Open format.** Pages are plain Markdown, so you can take them elsewhere.

## Set up

You need [Node.js](https://nodejs.org) 22 or later.

    git clone https://github.com/jkassen18-del/superstack
    cd superstack
    npm ci
    npm run dev

Open the address that the last command prints.

| Command | What it does |
|---|---|
| `npm run dev` | Runs the interface and updates it as you change the code |
| `npm run preview` | Builds the app and runs it as it would be served |
| `npm run build` | Checks the types and builds the app into `dist/` |
| `npm test` | Runs the tests |

## Use it

1. **Find a page.** Press <kbd>Ctrl</kbd>+<kbd>K</kbd> (<kbd>⌘</kbd>+<kbd>K</kbd>
   on a Mac) and type part of a title, a word from the text or a label.
2. **Open a team site.** Choose a team in the sidebar to see its pages, its APIs
   and how its pages connect.
3. **Write a page.** Choose **New page** on a team site and pick a template, or
   open a page and choose **Edit**.
4. **Publish it.** A draft stays private to you until you publish it. Choose who
   can read it as you publish.
5. **Share it.** Choose **Share** to add people or change who can read the page.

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
  are kept. Scripts, styles and images are left out.
- **Templates** for meeting notes, how-to guides, decisions, project plans and
  incident reviews.
- **Drafts and version history:** read older versions of a page and restore
  one.

### Blocks

| Block | Use it for |
|---|---|
| Headings, lists, checklists, quotes, code, tables | Everyday text |
| Note, tip and warning | Things a reader must not miss |
| Status | A coloured label, such as "In progress" |
| Expand | Detail that stays hidden until opened |
| Page link | A link to another page, by its title |
| Chart | Bar, stacked bar, line, area, pie, doughnut and scatter charts from a table |
| Diagram | Flowcharts, sequences, timelines, mind maps, Gantt charts and more, from [Mermaid](https://mermaid.js.org) text |
| Video | A placeholder for a video in the page |
| API endpoint | A summary of an API request, linked to its reference |

### Team sites

- Each site has its own colour, banner and description, which an owner can change.
- Each team's APIs are kept on that team's site.

### Finding and connecting

- **Search and commands** for pages, sites, APIs and common actions.
- **Graph:** a moving map of pages and the links between them, for everything, one
  team or one page. You can pause the movement.
- **Backlinks:** each page lists the pages that link to it.

### Working together

- Comment on a page or on selected text, reply, and mark a comment as resolved.
- Add labels, and mark pages to watch.

### API reference

- Import an OpenAPI 3 file in JSON.
- Browse endpoints, fill in a request, see an example response and copy the code.
  Requests are examples only; nothing is sent.

### For everyone

- Light and dark appearance, phone and desktop layouts, keyboard control and
  reduced motion.

## Planned

- Accounts, with passkeys and two-step sign-in, then single sign-on
- Saved pages, files and playing videos
- The access rules above, enforced on the server
- Export to PDF, Word and Excel
- A connection for AI assistants, which can write drafts but never publish
- Notifications for pages you watch
- Proposed changes with review, and edit protection for important pages

## Security

Page content is Markdown with a fixed set of blocks. Pages cannot contain
scripts or raw HTML. Report a vulnerability as described in
[SECURITY.md](SECURITY.md).
