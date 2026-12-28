/** Invented teams and pages that show every block, for tests of the editor, the reader and the graph. */
import type { Visibility } from '../../src/shared/policy';

export interface Sample { id: string; team: string; title: string; visibility: Visibility; body: string }

export const teams = [
  { id: 'engineering', color: '#1f5eff' }, { id: 'people', color: '#c2255c' }, { id: 'operations', color: '#b8480f' },
  { id: 'finance', color: '#0b7a53' }, { id: 'design', color: '#7a3fc4' },
];

const p = (id: string, team: string, title: string, visibility: Visibility, body: string): Sample => ({ id, team, title, visibility, body });

export const pages: Sample[] = [
  p('incident-response', 'engineering', 'Incident response', 'company', `When something breaks, one person leads, one person fixes and one person keeps everyone informed. This guide covers the first hour.

> [!NOTE] If customers cannot sign in or data may be lost, skip straight to calling the person listed in [[On-call]].

## Start here

1. Open an incident channel and name the lead.
2. Post what is broken, who is affected and when it began.
3. Decide whether to roll back. If a release went out in the last hour, roll back first and investigate after.

## Choose a severity

| Severity | What it means | First update |
|---|---|---|
| High | Customers cannot do their work | Within 15 minutes |
| Medium | A feature is broken, with a workaround | Within an hour |
| Low | Cosmetic, or affects staff only | Next working day |

## Watch: running the first ten minutes

@[video](Running the first ten minutes)

## Before you close it

- [x] Service is back and has been stable for 30 minutes
- [x] A final update has been posted
- [ ] A [[Incident review]] is booked within five working days

Use the [[Release checklist]] for any fix that ships during the incident, and check [[System overview]] if you are not sure which service owns the problem.`),
  p('on-call', 'engineering', 'On-call', 'team', `Shifts run for two weeks and change over on Tuesday at 10:00.

## Your shift

Keep your phone on and your laptop within half an hour's reach. If an alert fires, follow [[Incident response]].

## Swapping

Agree the swap with a teammate, then update the rota. Time worked out of hours is claimed back through [[Leave]].`),
  p('release-checklist', 'engineering', 'Release checklist', 'team', `Run through this for every release, however small. {status:In use|green}

> [!WARNING] Do not release after 16:00 on a Friday.

- [ ] Tests pass on the exact version being released
- [ ] The change is described in plain language
- [ ] You know how to roll it back
- [ ] Someone other than the author has reviewed it

:::details What counts as small
A wording fix counts. So does a colour change. If people can see it, use this list.
:::

If a release causes trouble, move to [[Incident response]]. Service owners are listed in [[System overview]].`),
  p('system-overview', 'engineering', 'System overview', 'team', `A map of what runs, who owns it and what it depends on.

## Services

The web app, the API and the job runner are owned by the platform group. Supplier systems are listed in [[Suppliers]].

\`\`\`mermaid How a request travels
flowchart TD
  P[Person] --> W[Web app]
  W --> A[API]
  A --> D[(Database)]
  A --> Q[Job runner]
  Q --> S[Supplier systems]
\`\`\`

## Conventions

Interfaces follow [[Interface components]]. Running costs are tracked in [[Budgets]].`),
  p('incident-review', 'engineering', 'Incident review', 'team', `A review explains what happened so it is less likely to happen again. It does not assign blame.

Write down the timeline from [[Incident response]], what helped, what slowed you down and no more than three actions.`),
  p('api-guide', 'engineering', 'API guide', 'public', `Everything an outside developer needs to make a first request.

## Check the service

@[api](GET /health)

## Read a page

@[api](GET /pages/{id})

## Prepare a draft

Drafts are private to you until a person publishes them.

@[api](POST /drafts)

Read [[System overview]] for how the parts fit together, and [[Writing for the product]] for how we name things.`),
  p('local-setup', 'engineering', 'Set up your machine', 'team', `From a new laptop to a running copy of the product in under an hour. Order hardware through [[Equipment]], then read [[System overview]].`),

  p('first-week', 'people', 'Your first week', 'company', `Welcome. This week is about meeting people and finding your way around.

## Day one

Collect your laptop ([[Equipment]]), meet your team and read [[How we work]].

## By Friday

Have a chat with your manager about your first month, and know where to find [[Leave]] and [[Expenses]].`),
  p('leave', 'people', 'Leave', 'company', `Take your leave. Ask your manager, then add it to the calendar.

If you are on the rota, arrange cover first: see [[On-call]].`),
  p('how-we-work', 'people', 'How we work', 'public', `We write things down, decide in the open and keep meetings short. New here? Start with [[Your first week]].`),
  p('growth', 'people', 'Growth conversations', 'company', `Twice a year, talk about where you want to go next. Training is paid from the team budget: see [[Budgets]]. Begin with [[How we work]].`),
  p('hiring', 'people', 'Hiring', 'company', `Every role starts with a written brief and an agreed budget ([[Budgets]]). New starters get [[Your first week]].`),

  p('equipment', 'operations', 'Equipment', 'company', `Laptops, screens and chairs. Orders go through [[Suppliers]] and take about a week.`),
  p('suppliers', 'operations', 'Suppliers', 'company', `Who we buy from and who looks after each relationship. New suppliers need a check from [[Budgets]] first.`),
  p('office-guide', 'operations', 'Office guide', 'company', `Opening hours, visitors and where the good coffee is. Something broken? Report it, then check [[Equipment]].`),
  p('travel', 'operations', 'Travel', 'company', `Book early, choose the train where you can and claim it back through [[Expenses]].`),

  p('expenses', 'finance', 'Expenses', 'company', `Send receipts within 30 days. Trips are covered in [[Travel]] and hardware in [[Equipment]].`),
  p('budgets', 'finance', 'Budgets', 'company', `Each team owner holds a budget and reviews it monthly. Day-to-day spending goes through [[Expenses]].

:::chart bar Spent so far this year, by team
| Team | Spent |
|---|---|
| Engineering | 61% |
| Design | 48% |
| People | 55% |
| Operations | 72% |
| Finance | 39% |
:::`),
  p('month-end', 'finance', 'Month end', 'company', `The five-day calendar for closing the books. It depends on [[Expenses]] and [[Suppliers]] being up to date, then feeds [[Budgets]].`),

  p('components', 'design', 'Interface components', 'company', `The parts we build screens from, and when to use each one. Words inside them follow [[Writing for the product]].`),
  p('writing', 'design', 'Writing for the product', 'public', `Say what happened and what to do next. Use the words our customers use.

## Errors

Name the problem, then the way out. The [[Interface components]] page shows where each message goes. Our tone follows [[How we work]].`),
  p('charts', 'design', 'Charts and diagrams', 'company', `Use a chart to show numbers and a diagram to show how things connect. In the editor, type / and a name, such as /line or /timeline.

## Numbers over time

A line shows change. Keep the number of lines small.

:::chart line Support requests each month
| Month | New | Solved |
|---|---|---|
| July | 310 | 290 |
| August | 284 | 301 |
| September | 402 | 356 |
| October | 455 | 430 |
| November | 438 | 461 |
| December | 371 | 389 |
:::

An area shows volume.

:::chart area Pages read each week
| Week | Readers |
|---|---|
| 45 | 820 |
| 46 | 940 |
| 47 | 1,120 |
| 48 | 1,075 |
| 49 | 1,310 |
| 50 | 1,420 |
| 51 | 1,180 |
:::

## Comparing amounts

:::chart bar Pages by team
| Team | Pages |
|---|---|
| Engineering | 64 |
| People | 41 |
| Operations | 28 |
| Finance | 22 |
| Design | 35 |
:::

:::chart stacked Requests by channel
| Quarter | Email | Chat | Phone |
|---|---|---|---|
| Spring | 220 | 180 | 90 |
| Summer | 190 | 260 | 70 |
| Autumn | 170 | 340 | 55 |
| Winter | 150 | 390 | 40 |
:::

## Shares of a whole

:::chart doughnut Where design time goes
| Work | Hours |
|---|---|
| New features | 62 |
| Research | 28 |
| Fixes | 19 |
| Reviews | 11 |
:::

## How two things relate

:::chart scatter Page length and reading time
| Words | Minutes |
|---|---|
| 180 | 0.9 |
| 320 | 1.4 |
| 450 | 2.4 |
| 610 | 2.6 |
| 780 | 3.9 |
| 940 | 4.1 |
| 1,200 | 5.8 |
:::

## How things connect

\`\`\`mermaid From idea to release
flowchart TD
  I[Idea] --> R[Research]
  R --> S{Worth doing?}
  S -->|Yes| D[Design]
  S -->|No| N[Note why]
  D --> T[Test with people]
  T --> D
  T --> B[Build]
\`\`\`

\`\`\`mermaid Life of a page
stateDiagram-v2
  [*] --> Draft
  Draft --> Published
  Published --> Draft : new version
  Published --> Archived
\`\`\`

\`\`\`mermaid Launch plan
gantt
  dateFormat YYYY-MM-DD
  axisFormat %d %b
  section Prepare
  Write guides :a, 2027-01-04, 8d
  Review :b, after a, 4d
  section Launch
  Pilot team :c, after b, 5d
  Everyone :after c, 3d
\`\`\`

Words inside charts follow [[Writing for the product]].`),
  p('research', 'design', 'Research notes', 'team', `What we learned from the last six conversations, and what it means for [[Interface components]] and [[Writing for the product]].`),

  p('draft-rollback', 'engineering', 'Rolling back a release', 'private', `Use this when a release has made things worse and the cause is not obvious.

## Decide

If the release is less than an hour old, roll back without waiting for a diagnosis.

## Then

Record it in [[Incident response]] and add the missing check to the [[Release checklist]].`),
  p('draft-glossary', 'design', 'Product glossary', 'private', `One agreed name for each thing in the product, collected from [[Writing for the product]] and [[API guide]].

- **Site:** a team's home, with its own pages and theme
- **Guide:** a page written to be followed step by step
- **Share:** giving one named person access to a page`),
  p('pay-review', 'finance', 'Pay review', 'team', `Working notes for the finance team. See [[Budgets]].`),
  p('hiring-notes', 'people', 'Interview notes', 'private', `Notes for my own use. See [[Hiring]].`),
  p('tooling-budget', 'finance', 'Engineering tooling budget', 'private', `Shared with Noor for comment. It feeds into [[Budgets]].`),
];
