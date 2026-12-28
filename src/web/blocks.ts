/** Blocks an author can insert, from the toolbar or by typing `/` on a new line. */
/** `more` blocks are left off the toolbar and found by typing, such as `/pie`. */
import type { FileKind } from '../shared/files';

export interface Block { name: string; about: string; before: string; sample: string; after?: string; more?: boolean; /** Goes inside a line of text. */ inline?: boolean; /** Someone chooses files of this kind, and they go in. */ pick?: FileKind }
const MONTHS = '\n| Month | New | Solved |\n|---|---|---|\n| January | 42 | 38 |\n| February | 51 | 49 |\n| March | 47 | 52 |\n:::';
const SHARES = '\n| Work | Share |\n|---|---|\n| Building | 55% |\n| Support | 30% |\n| Planning | 15% |\n:::';
export const blocks: Block[] = [
  { name: 'Heading', about: 'Start a section', before: '## ', sample: 'Heading' },
  { name: 'Bold', about: 'Strong text', before: '**', sample: 'bold', after: '**', inline: true },
  { name: 'Page link', about: 'Link by page title', before: '[[', sample: 'Page title', after: ']]', inline: true },
  { name: 'Checklist', about: 'Things to tick off', before: '- [ ] ', sample: 'Task' },
  { name: 'Status', about: 'A coloured label', before: '{status:', sample: 'In progress', after: '|blue}', inline: true },
  { name: 'Note', about: 'Worth knowing', before: '> [!NOTE] ', sample: 'Worth knowing' },
  { name: 'Tip', about: 'A better way', before: '> [!TIP] ', sample: 'A better way' },
  { name: 'Warning', about: 'Something can go wrong', before: '> [!WARNING] ', sample: 'Check this first' },
  { name: 'Expand', about: 'Hide detail until opened', before: ':::details More detail\n', sample: 'Hidden until opened', after: '\n:::' },
  { name: 'Table', about: 'Rows and columns', before: '| Name | Owner |\n|---|---|\n| ', sample: 'First', after: ' | Name |' },
  { name: 'Image', about: 'A picture or photo', before: '', sample: '', pick: 'image' },
  { name: 'Video', about: 'Plays inside the page', before: '', sample: '', pick: 'video' },
  { name: 'File', about: 'A document to download', before: '', sample: '', pick: 'file' },
  { name: 'API endpoint', about: 'A live link to an API of this team', before: '@[api](', sample: 'GET /pages/{id}', after: ')' },
  { name: 'Chart', about: 'Bars drawn from a table', before: ':::chart bar ', sample: 'Requests by month', after: MONTHS },
  { name: 'Diagram', about: 'Boxes and arrows from text', before: '```mermaid ', sample: 'How it works', after: '\nflowchart LR\n  A[Start] --> B{Ready?}\n  B -->|Yes| C[Go]\n  B -->|No| A\n```' },
  { name: 'Subheading', about: 'A smaller heading', before: '### ', sample: 'Subheading', more: true },
  { name: 'Bulleted list', about: 'Points in any order', before: '- ', sample: 'Point', more: true },
  { name: 'Numbered list', about: 'Steps in order', before: '1. ', sample: 'Step', more: true },
  { name: 'Quote', about: 'Words from someone else', before: '> ', sample: 'Quote', more: true },
  { name: 'Code', about: 'Text shown exactly as typed', before: '```\n', sample: 'Code', after: '\n```', more: true },
  ...([
    ['Stacked bar chart', 'Parts of a total, over time', 'stacked', 'Requests by month', MONTHS],
    ['Line chart', 'Change over time', 'line', 'Requests by month', MONTHS],
    ['Area chart', 'Volume over time', 'area', 'Requests by month', MONTHS],
    ['Pie chart', 'Shares of a whole', 'pie', 'Where time goes', SHARES],
    ['Doughnut chart', 'Shares, with the total', 'doughnut', 'Where time goes', SHARES],
    ['Scatter chart', 'How two numbers relate', 'scatter', 'Page length and reading time', '\n| Words | Minutes |\n|---|---|\n| 200 | 1 |\n| 450 | 2.5 |\n| 900 | 4 |\n:::'],
  ] as const).map(([name, about, kind, sample, after]) => ({ name, about, before: `:::chart ${kind} `, sample, after, more: true })),
  ...([
    ['Flowchart', 'Steps and choices', 'How a request moves', 'flowchart TD\n  A[Ask] --> B{Approved?}\n  B -->|Yes| C[Do it]\n  B -->|No| D[Explain why]'],
    ['Sequence diagram', 'Who talks to whom', 'Signing in', 'sequenceDiagram\n  Person->>App: Sign in\n  App->>Person: Ask for passkey\n  Person->>App: Confirm'],
    ['Class diagram', 'Types and their parts', 'Pages and sites', 'classDiagram\n  Site "1" --> "*" Page\n  Page : title\n  Page : body'],
    ['State diagram', 'What can happen next', 'Life of a page', 'stateDiagram-v2\n  [*] --> Draft\n  Draft --> Published\n  Published --> Archived'],
    ['Database diagram', 'Tables and links', 'Teams and pages', 'erDiagram\n  TEAM ||--o{ PAGE : owns\n  PAGE ||--o{ VERSION : has'],
    ['Gantt chart', 'Work across dates', 'Launch plan', 'gantt\n  dateFormat YYYY-MM-DD\n  section Prepare\n  Write :a, 2027-01-04, 5d\n  Review :after a, 3d'],
    ['Timeline', 'Events in order', 'This year', 'timeline\n  January : Plan\n  March : Launch\n  June : Review'],
    ['Mind map', 'Ideas around a topic', 'Ideas', 'mindmap\n  root((Topic))\n    First idea\n    Second idea'],
    ['Git diagram', 'Branches and merges', 'Our branches', 'gitGraph\n  commit\n  branch feature\n  commit\n  checkout main\n  merge feature'],
    ['Sankey diagram', 'Where amounts flow', 'Where the budget goes', 'sankey-beta\n  Budget,People,60\n  Budget,Tools,25\n  Budget,Travel,15'],
    ['User journey', 'How each step feels', 'First day', 'journey\n  section Morning\n    Collect laptop: 4: New starter\n    Set up: 2: New starter'],
    ['Quadrant chart', 'Compare on two scales', 'What to do first', 'quadrantChart\n  x-axis Low effort --> High effort\n  y-axis Low value --> High value\n  Search: [0.3, 0.8]\n  Themes: [0.7, 0.4]'],
    ['Radar chart', 'Several scores at once', 'Team skills', 'radar-beta\n  axis w["Writing"], d["Design"], c["Code"]\n  curve now["Now"]{3, 4, 5}\n  max 5'],
    ['Treemap', 'Sizes inside sizes', 'Storage used', 'treemap-beta\n"Files"\n  "Images": 40\n  "Documents": 25'],
    ['Kanban board', 'Work by stage', 'This week', 'kanban\n  To do\n    a[Write guide]\n  Done\n    b[Agree plan]'],
    ['Architecture diagram', 'Services and links', 'What runs', 'architecture-beta\n  service web(internet)[Web app]\n  service data(database)[Database]\n  web:R --> L:data'],
  ] as const).map(([name, about, sample, text]) => ({ name, about, before: '```mermaid ', sample, after: `\n${text}\n\`\`\``, more: true })),
];
/** Blocks for what was typed after `/`. Names that start with it come first. */
export function matching(query: string): Block[] {
  const q = query.toLowerCase(), first = (b: Block) => Number(b.name.toLowerCase().startsWith(q));
  return blocks.filter((x) => (q || !x.more) && x.name.toLowerCase().includes(q)).sort((a, b) => first(b) - first(a));
}

export interface Template { name: string; about: string; title: string; body: string }
export const templates: Template[] = [
  { name: 'Blank page', about: 'Start from nothing', title: '', body: '' },
  { name: 'Meeting notes', about: 'Who came, what was agreed, who does what', title: 'Meeting notes', body: '**Date:** \n**People:** \n\n## What we discussed\n\n- \n\n## Decisions\n\n- \n\n## Actions\n\n- [ ] ' },
  { name: 'How-to guide', about: 'Steps someone can follow alone', title: 'How to ', body: 'What this helps you do, in one sentence.\n\n## Before you start\n\n- [ ] \n\n## Steps\n\n1. \n2. \n\n## If it does not work\n\n> [!TIP] Say what to check first.' },
  { name: 'Decision', about: 'What was chosen, and why', title: 'Decision: ', body: '{status:Proposed|blue}\n\n## What we need to decide\n\n\n## Options\n\n| Option | For | Against |\n|---|---|---|\n|  |  |  |\n\n## What we chose\n\n\n## What follows from it\n\n' },
  { name: 'Project plan', about: 'Goal, dates, people and risks', title: 'Project plan', body: '{status:On track|green}\n\n## Goal\n\n\n## Milestones\n\n| Milestone | Owner | Due |\n|---|---|---|\n|  |  |  |\n\n## Risks\n\n- ' },
  { name: 'Incident review', about: 'What happened and what changes', title: 'Incident review: ', body: '{status:Draft|grey}\n\n## What happened\n\n\n## Timeline\n\n| Time | Event |\n|---|---|\n|  |  |\n\n## What we will change\n\n- [ ] ' },
];
