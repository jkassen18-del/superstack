---
title: Who can read what
---

Every page shows who can read it. You choose when you publish, and you can change it later.

| Level | Who can read it |
|---|---|
| Public | Anyone on the internet |
| Company | Everyone in the organisation |
| Team | Members of the team |
| Private | You, and people you share it with |

You can also share a team page or a private page with someone by name.

## One rule for every way in

A page you may not read is missing everywhere: from search, lists and links. The server decides this for every request, and gives the same answer for a hidden page as for one that does not exist. The same rule will cover export, files and AI assistants.

```mermaid How a page is opened
flowchart LR
  A[You open or search] --> B{May you read it?}
  B -->|Yes| C[The page]
  B -->|No| D[Page not found]
```

[[Security]] explains how this is protected.
