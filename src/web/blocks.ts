/** Blocks an author can insert, from the toolbar or by typing `/` on a new line. */
export interface Block { name: string; about: string; before: string; sample: string; after?: string }
export const blocks: Block[] = [
  { name: 'Heading', about: 'Start a section', before: '## ', sample: 'Heading' },
  { name: 'Bold', about: 'Strong text', before: '**', sample: 'bold', after: '**' },
  { name: 'Page link', about: 'Link by page title', before: '[[', sample: 'On-call', after: ']]' },
  { name: 'Checklist', about: 'Things to tick off', before: '- [ ] ', sample: 'Task' },
  { name: 'Status', about: 'A coloured label', before: '{status:', sample: 'In progress', after: '|blue}' },
  { name: 'Note', about: 'Worth knowing', before: '> [!NOTE] ', sample: 'Worth knowing' },
  { name: 'Tip', about: 'A better way', before: '> [!TIP] ', sample: 'A better way' },
  { name: 'Warning', about: 'Something can go wrong', before: '> [!WARNING] ', sample: 'Check this first' },
  { name: 'Expand', about: 'Hide detail until opened', before: ':::details More detail\n', sample: 'Hidden until opened', after: '\n:::' },
  { name: 'Table', about: 'Rows and columns', before: '| Name | Owner |\n|---|---|\n| ', sample: 'First', after: ' | Noor Ellis |' },
  { name: 'Video', about: 'Plays inside the page', before: '@[video](', sample: 'Video title', after: ')' },
  { name: 'API endpoint', about: 'A live link to the API reference', before: '@[api](', sample: 'GET /pages/{id}', after: ')' },
];

export interface Template { name: string; about: string; title: string; body: string }
export const templates: Template[] = [
  { name: 'Blank page', about: 'Start from nothing', title: '', body: '' },
  { name: 'Meeting notes', about: 'Who came, what was agreed, who does what', title: 'Meeting notes', body: '**Date:** \n**People:** \n\n## What we discussed\n\n- \n\n## Decisions\n\n- \n\n## Actions\n\n- [ ] ' },
  { name: 'How-to guide', about: 'Steps someone can follow alone', title: 'How to ', body: 'What this helps you do, in one sentence.\n\n## Before you start\n\n- [ ] \n\n## Steps\n\n1. \n2. \n\n## If it does not work\n\n> [!TIP] Say what to check first.' },
  { name: 'Decision', about: 'What was chosen, and why', title: 'Decision: ', body: '{status:Proposed|blue}\n\n## What we need to decide\n\n\n## Options\n\n| Option | For | Against |\n|---|---|---|\n|  |  |  |\n\n## What we chose\n\n\n## What follows from it\n\n' },
  { name: 'Project plan', about: 'Goal, dates, people and risks', title: 'Project plan', body: '{status:On track|green}\n\n## Goal\n\n\n## Milestones\n\n| Milestone | Owner | Due |\n|---|---|---|\n|  |  |  |\n\n## Risks\n\n- ' },
  { name: 'Incident review', about: 'What happened and what changes', title: 'Incident review: ', body: '{status:Draft|grey}\n\n## What happened\n\n\n## Timeline\n\n| Time | Event |\n|---|---|\n|  |  |\n\n## What we will change\n\n- [ ] ' },
];
