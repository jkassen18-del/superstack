---
title: Charts and diagrams from text
---

Charts come from an ordinary table, so anyone who can change a number can change the chart.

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

```mermaid From idea to published page
flowchart LR
  A[Draft] --> B[Review]
  B --> C{Ready?}
  C -->|Yes| D[Published]
  C -->|Not yet| A
```

Flowcharts, sequences, timelines, mind maps, Gantt charts and more are written in [Mermaid](https://mermaid.js.org).

[[Write without Markdown]] explains how to add your own.
