export interface Edge { from: string; to: string }
export interface Point { id: string; group: string; x: number; y: number }

const LINK = /\[\[([^[\]|\n]+)(?:\|[^\]\n]+)?\]\]/g;

/** Titles used in `[[wiki links]]`, in order, without repeats. */
export const linkTitles = (body: string) =>
  [...new Set([...body.matchAll(LINK)].map((m) => m[1].trim()))];

export function edgesOf(pages: readonly { id: string; title: string; body: string }[]): Edge[] {
  const byTitle = new Map(pages.map((page) => [page.title.toLowerCase(), page.id]));
  const seen = new Set<string>();
  const edges: Edge[] = [];
  for (const page of pages) {
    for (const title of linkTitles(page.body)) {
      const to = byTitle.get(title.toLowerCase());
      if (!to || to === page.id) continue;
      const key = [page.id, to].sort().join(' ');
      if (!seen.has(key)) { seen.add(key); edges.push({ from: page.id, to }); }
    }
  }
  return edges;
}

export interface Node { id: string; group: string; /** Width in pixels kept clear for the label. */ room?: number }

const TOP = 14, BOTTOM = 32, ROW = 36;

/** Repeatable layout: the same pages always give the same picture. `corner` keeps the bottom right free for a button. */
export function layout(nodes: readonly Node[], edges: Edge[], w: number, h: number, corner = 0): Point[] {
  const groups = [...new Set(nodes.map((n) => n.group))];
  const points = nodes.map((n, i) => {
    const angle = (groups.indexOf(n.group) / groups.length) * Math.PI * 2 + i * 0.37;
    const reach = groups.length > 1 ? 1 : 0.6 + (i % 3) * 0.25;
    return { id: n.id, group: n.group, x: Math.cos(angle) * reach, y: Math.sin(angle) * reach };
  });
  const index = new Map(points.map((q, i) => [q.id, i]));
  const ideal = 0.5;
  const links = edges.flatMap(({ from, to }) => (index.has(from) && index.has(to) ? [[index.get(from)!, index.get(to)!]] : []));

  // Repel every pair, pull linked pages together, cool down.
  for (let round = 0; round < 260; round++) {
    const fx = points.map((q) => -q.x * 0.5), fy = points.map((q) => -q.y * 0.5);
    for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) {
      const dx = points[a].x - points[b].x || 0.001, dy = points[a].y - points[b].y || 0.001;
      const push = (ideal * ideal) / Math.max(dx * dx + dy * dy, 0.002);
      fx[a] += dx * push; fy[a] += dy * push; fx[b] -= dx * push; fy[b] -= dy * push;
    }
    for (const [a, b] of links) {
      const dx = points[b].x - points[a].x, dy = points[b].y - points[a].y;
      const pull = (Math.hypot(dx, dy) / ideal) * (points[a].group === points[b].group ? 0.9 : 0.35);
      fx[a] += dx * pull; fy[a] += dy * pull; fx[b] -= dx * pull; fy[b] -= dy * pull;
    }
    const heat = 0.12 * (1 - round / 260) + 0.002;
    points.forEach((q, i) => {
      const size = Math.hypot(fx[i], fy[i]) || 1, move = Math.min(size, heat);
      q.x += (fx[i] / size) * move; q.y += (fy[i] / size) * move;
    });
  }

  // Stretch to the frame.
  const room = nodes.map((n) => Math.min(n.room ?? 20, w - 8));
  const span = (v: number[]) => [Math.min(...v), Math.max(...v) - Math.min(...v) || 1];
  const [x0, dx] = span(points.map((q) => q.x)), [y0, dy] = span(points.map((q) => q.y));
  const inside = (q: Point, i: number) => {
    q.x = Math.min(w - room[i] / 2 - 4, Math.max(room[i] / 2 + 4, q.x));
    const reaches = corner > 0 && q.x + room[i] / 2 > w - corner;
    q.y = Math.min(h - BOTTOM - (reaches ? corner : 0), Math.max(TOP, q.y));
  };
  points.forEach((q, i) => {
    q.x = 40 + ((q.x - x0) / dx) * (w - 80); q.y = TOP + ((q.y - y0) / dy) * (h - TOP - BOTTOM);
    inside(q, i);
  });
  // Nudge overlapping labels apart along the shorter way out.
  for (let round = 0; round < 200; round++) {
    let moved = false;
    for (let a = 0; a < points.length; a++) for (let b = a + 1; b < points.length; b++) {
      const p = points[a], q = points[b];
      const ox = (room[a] + room[b]) / 2 + 6 - Math.abs(p.x - q.x), oy = ROW - Math.abs(p.y - q.y);
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      if (oy < ox) { const d = (p.y <= q.y ? -1 : 1) * (oy / 2 + 0.5); p.y += d; q.y -= d; }
      else { const d = (p.x <= q.x ? -1 : 1) * (ox / 2 + 0.5); p.x += d; q.x -= d; }
      inside(p, a); inside(q, b);
    }
    if (!moved) break;
  }
  return points;
}

/** A gentle curve between two pages. */
export function curve(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const dx = b.x - a.x, dy = b.y - a.y, far = Math.hypot(dx, dy) || 1, bend = Math.min(26, far * 0.13);
  const n = (v: number) => Math.round(v * 100) / 100;
  return `M${n(a.x)} ${n(a.y)}Q${n((a.x + b.x) / 2 - (dy / far) * bend)} ${n((a.y + b.y) / 2 + (dx / far) * bend)} ${n(b.x)} ${n(b.y)}`;
}

/** How far a page has drifted after `seconds`: at most 4 pixels each way, and each page on its own path. */
export const drift = (index: number, seconds: number): [x: number, y: number] => [
  Math.sin(seconds * (0.45 + (index % 5) * 0.05) + index * 2.4) * 4,
  Math.cos(seconds * (0.38 + (index % 7) * 0.04) + index * 1.7) * 4,
];

/** The first sentence or two of a page, as plain text. */
export const lead = (page: { body: string }) => (page.body.split('\n').find((l) => /^[A-Z]/.test(l)) ?? '').replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2').replace(/\{status:[^}]*\}|[*`]/g, '');
