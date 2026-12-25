import type { Page, Team } from './sample';

/** The public website for Super Stack. It is an ordinary team site, so the product presents itself. */
export const SITE = 'superstack';
export const TAGLINE = 'Super Stack: one place for what your teams know';

export const siteTeam: Team = {
  id: SITE, name: 'Super Stack', color: '#1f5eff', banner: 'graph', role: 'owner', owners: ['Super Stack'], news: [],
  about: 'What it is, how it works and what comes next.',
};

const p = (id: string, title: string, body: string): Page => ({ id, team: SITE, title, body, visibility: 'public', author: 'Super Stack', updated: '24 Dec 2026', guide: true });

/** Each `id` is also the address of the page, such as `/write`. */
export const website: Page[] = [
  p('about', 'What Super Stack is', `Super Stack is a place for an organisation to write down what it knows and find it again. Each team has its own site, and every page can link to every other.

> [!NOTE] {status:Early version|amber} You can try everything you see here. Accounts, saved pages and export are not built yet, so your changes stay in this tab and disappear when you reload.

## What you can do with it

- [[Write without Markdown|Write pages]] that look finished as you type
- Give each team [[A site for every team|its own site]], with its own colours and guides
- Decide [[Who can read what|who can read each page]]
- Turn a table into [[Charts and diagrams from text|a chart]], or a few lines of text into a diagram
- Follow [[Search, links and the graph|links between pages]] and see them as a map
- Keep [[APIs beside the documents|API reference]] on the site of the team that runs it

## Why another one

| You need | Often kept in | In Super Stack |
|---|---|---|
| Shared documents | A wiki | Pages |
| A front page for each team | An intranet | Team sites |
| Notes that link together | A notes app | Page links and the graph |
| API reference | A separate tool | The API section of a team site |

One place means one search, one set of access rules and links that work between all of them.

## Take your pages with you

Pages are plain Markdown. You can read them, copy them and move them to another tool.

Ready to look around? [[Get started]], or read [[What is planned]].`),

  p('write', 'Write without Markdown', `Type, and the page looks finished as you go. People who prefer Markdown can switch to it at any time, and both work on the same page.

Choose **Edit** on this page to try it. Nothing you change here is sent anywhere.

## Add anything with one key

1. Start a new line and type \`/\`
2. Pick a block, such as a table, a note or a chart
3. Type \`[[\` to link to another page

## Blocks you can use

> [!TIP] Notes, tips and warnings make sure a reader does not miss something important.

- [x] Checklists for things to do
- [ ] Labels for progress, such as {status:In review|blue} or {status:Done|green}

:::details Hidden detail
Use an expandable block for detail that only some readers need.
:::

There are also headings, quotes, code, tables, [[Charts and diagrams from text|charts and diagrams]].

## Paste from other tools

Paste from a word processor or a web page. Headings, lists, tables and links are kept. Styles, scripts and images are left out.

## Start from a template

Templates cover meeting notes, how-to guides, decisions, project plans and incident reviews. A new page is a private draft until you publish it, and older versions can be restored.`),

  p('sites', 'A site for every team', `Each team has a site with its own colour, banner and description. Its owners look after it, without a developer.

## What a team site holds

| Section | What it is for |
|---|---|
| Overview | Guides, news and the people who own the site |
| All pages | Every page you may read |
| APIs | The [[APIs beside the documents|reference]] for the team's own APIs |
| Graph | How the team's pages connect |

## Roles

- **Viewers** read the team's pages.
- **Editors** also write and change them.
- **Owners** also choose the look of the site and what becomes public.

This website is a team site too. Open **Super Stack** at the top of this page and choose **Customise** to change its colour.

See [[Who can read what]] for how pages are opened to other teams.`),

  p('access', 'Who can read what', `Every page shows who can read it. You choose when you publish, and you can change it later.

| Level | Who can read it |
|---|---|
| Public | Anyone on the internet |
| Company | Everyone in the organisation |
| Team | Members of the team |
| Private | You, and people you share it with |

You can also share a team page or a private page with someone by name.

## One rule for every way in

A page you may not read is missing everywhere: from search, the graph, lists and links. The same rule will cover export, files and AI assistants.

\`\`\`mermaid How a page is opened
flowchart LR
  A[You open, search or export] --> B{May you read it?}
  B -->|Yes| C[The page]
  B -->|No| D[Page not found]
\`\`\`

> [!NOTE] {status:Early version|amber} Today these rules only shape what you see in this demonstration. They become real protection when accounts arrive and the server enforces them. See [[Security]] and [[What is planned]].`),

  p('visuals', 'Charts and diagrams from text', `Charts come from an ordinary table, so anyone who can change a number can change the chart.

:::chart bar Pages written each month
| Month | Guides | Decisions |
|---|---|---|
| Sep | 12 | 4 |
| Oct | 18 | 7 |
| Nov | 25 | 9 |
| Dec | 31 | 14 |
:::

There are bar, stacked bar, line, area, pie, doughnut and scatter charts. Readers can open the numbers as a table.

## Diagrams

A few lines of text become a diagram that fits light and dark pages.

\`\`\`mermaid From idea to published page
flowchart LR
  A[Draft] --> B[Review]
  B --> C{Ready?}
  C -->|Yes| D[Published]
  C -->|Not yet| A
\`\`\`

Flowcharts, sequences, timelines, mind maps, Gantt charts and more are written in [Mermaid](https://mermaid.js.org).

Choose **Edit** to change the numbers or the diagram. [[Write without Markdown]] explains how to add your own.`),

  p('connect', 'Search, links and the graph', `Press **Ctrl** and **K**, or **⌘** and **K** on a Mac, and type what you remember: a title, a label or a word from the text. The same box opens team sites and runs common actions.

## Links work both ways

Type \`[[\` while writing to link to another page. That page then lists yours under **Linked from**, so readers can find related pages that they did not know about.

## See how it all connects

The graph draws pages as points and links as lines. Drag a point to move it, or select it to open the page. You can view everything, one team, or only the pages near the one you are reading.

You can pause the movement, and it stays still if your device asks for less motion.

Search and the graph show only pages that you may read. See [[Who can read what]].`),

  p('api-docs', 'APIs beside the documents', `A team that runs an API keeps the reference on its own site, next to the guides that explain it.

- Import an OpenAPI 3 file in JSON
- Browse endpoints with their fields and example responses
- Fill in a request, see an example response and copy the code
- Put a link to an endpoint inside any page

An API follows the same [[Who can read what|access levels]] as a page.

> [!NOTE] Requests are examples today and nothing is sent. Live requests will go from your browser straight to the API, never through Super Stack.

The sample organisation has two to try. Open **Engineering** in the menu, then **APIs**. For how teams and their sections fit together, see [[A site for every team]].`),

  p('start', 'Get started', `Look around first, then run your own copy.

## Try it here

1. Open **Home** under **Sample organisation** in the menu
2. Choose **Engineering** or **Design**, open a page and choose **Edit**
3. Publish your change and look at **History**

You are trying it as Noor Ellis, an invented person. Changes stay in this tab and disappear when you reload.

## Run your own copy

You need [Node.js](https://nodejs.org) 22 or later.

\`\`\`sh
git clone https://github.com/jkassen18-del/superstack
cd superstack
npm ci
npm run dev
\`\`\`

Open the address that the last command prints.

> [!WARNING] Do not use this version for real documents. Nothing is saved yet. [[What is planned]] lists what is missing.

The [source code](https://github.com/jkassen18-del/superstack) is on GitHub. New to it? Read [[What Super Stack is]].`),

  p('security', 'Security', `This page says what protects you today, and what does not exist yet.

## Today

- Pages are Markdown with a fixed set of blocks. They cannot contain scripts or raw HTML.
- Diagrams are drawn apart from the page and shown as pictures.
- This website loads nothing from other companies and has no tracking.
- What you type stays in your browser.

## Coming with accounts

- Sign-in with passkeys, or a password and a second step
- One permission check on the server for every way to read a page
- A private or missing page gives the same answer, so nobody can tell which it is
- AI assistants can write drafts with your permissions, and never publish

[[Who can read what]] explains the access levels.

## Report a problem

Follow the [security policy](https://github.com/jkassen18-del/superstack/blob/main/SECURITY.md). Please do not include private information in a public issue.`),

  p('planned', 'What is planned', `Super Stack is an early version. This page shows what works and what is still to come.

| Part | State |
|---|---|
| Writing, blocks and templates | {status:Works in this demonstration|green} |
| Team sites, search and the graph | {status:Works in this demonstration|green} |
| API reference with example requests | {status:Works in this demonstration|green} |
| Accounts with passkeys and two-step sign-in | {status:Planned|blue} |
| Saved pages and files | {status:Planned|blue} |
| Access rules enforced on the server | {status:Planned|blue} |
| Export to PDF, Word and Excel | {status:Planned|blue} |
| A connection for AI assistants | {status:Planned|blue} |
| Proposed changes with review | {status:Planned|blue} |
| Single sign-on | {status:Later|grey} |

## Order of work

\`\`\`mermaid Order of work
flowchart LR
  A[Accounts] --> B[Saved pages]
  B --> C[Search on the server]
  C --> D[Export]
  D --> E[AI assistants]
\`\`\`

There are no dates yet. [[Get started]] shows how to try what exists, and [[Security]] says what protects it.`),
];
