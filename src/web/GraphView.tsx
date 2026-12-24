import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { edgesOf, layout, type Point } from './graph';
import type { Page, Team } from './sample';

interface Props { pages: Page[]; teams: Team[]; focus?: string; still?: boolean; label: string }

/** Interactive graph, or a quiet picture of one when `still` is set. */
export function GraphView({ pages, teams, focus, still, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: still ? 720 : 900, h: still ? 200 : 540 });
  const [hover, setHover] = useState<string>();
  const [points, setPoints] = useState<Point[]>([]);
  const drag = useRef<{ id: string; moved: boolean; x: number; y: number } | null>(null);

  const shape = pages.map((page) => `${page.id}:${page.team}:${page.title}:${page.body}`).join('\n');
  const edges = useMemo(() => edgesOf(pages), [shape]);
  const roomy = !still && (size.w >= 620 || pages.length <= 8);
  const start = useMemo(
    () => layout(pages.map((page) => ({ id: page.id, group: page.team, room: roomy ? page.title.length * 6.8 : 20 })), edges, size.w, size.h),
    [shape, edges, size.w, size.h, roomy],
  );
  useEffect(() => setPoints(start), [start]);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width), h = Math.round(entry.contentRect.height);
      if (w > 40 && h > 40) setSize((old) => (old.w === w && old.h === h ? old : { w, h }));
    });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  const shown = points.length === start.length && points.every((q, i) => q.id === start[i].id) ? points : start;
  const at = new Map(shown.map((q) => [q.id, q]));
  const page = new Map(pages.map((x) => [x.id, x]));
  const color = new Map(teams.map((t) => [t.id, t.color]));
  const degree = new Map<string, number>();
  for (const { from, to } of edges) { degree.set(from, (degree.get(from) ?? 0) + 1); degree.set(to, (degree.get(to) ?? 0) + 1); }
  const active = hover ?? focus;
  const near = new Set(active ? [active, ...edges.flatMap((l) => (l.from === active ? [l.to] : l.to === active ? [l.from] : []))] : []);

  const place = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** The page follows the pointer; the pages it links to follow a little. */
  const move = (id: string, x: number, y: number) => setPoints((old) => {
    const all = old.length ? old : start;
    const from = all.find((q) => q.id === id)!;
    const keep = (v: number, max: number) => Math.max(12, Math.min(max, v));
    const linked = new Set(edges.flatMap((l) => (l.from === id ? [l.to] : l.to === id ? [l.from] : [])));
    const dx = keep(x, size.w - 12) - from.x, dy = keep(y, size.h - 24) - from.y;
    return all.map((q) => {
      const share = q.id === id ? 1 : linked.has(q.id) ? 0.25 : 0;
      return share ? { ...q, x: keep(q.x + dx * share, size.w - 12), y: keep(q.y + dy * share, size.h - 24) } : q;
    });
  });

  const lines = edges.map(({ from, to }) => {
    const a = at.get(from), b = at.get(to);
    if (!a || !b) return null;
    return <line key={`${from} ${to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} data-on={!!active && (from === active || to === active)} />;
  });
  const radius = (id: string) => 4.5 + Math.min(degree.get(id) ?? 0, 9) * (still ? 0.9 : 0.85);

  if (still) {
    return (
      <div ref={box} className="graph still" aria-hidden="true">
        <svg viewBox={`0 0 ${size.w} ${size.h}`}>{lines}{shown.map((q) => <circle key={q.id} cx={q.x} cy={q.y} r={radius(q.id)} />)}</svg>
      </div>
    );
  }
  return (
    <div ref={box} className="graph" data-active={!!active}>
      <svg viewBox={`0 0 ${size.w} ${size.h}`} role="group" aria-label={label}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const p = place(e);
          if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 5) return;
          d.moved = true;
          move(d.id, p.x, p.y);
        }}
        onPointerLeave={() => { drag.current = null; setHover(undefined); }}>
        {lines}
        {shown.map((q) => (
          <a key={q.id} href={`#p-${q.id}`} draggable={false} aria-label={page.get(q.id)?.title}
            style={{ '--dot': color.get(q.group) } as CSSProperties}
            data-dim={!!active && !near.has(q.id)} data-focus={q.id === focus}
            onPointerEnter={() => { if (!drag.current) setHover(q.id); }} onPointerOut={() => { if (!drag.current) setHover(undefined); }}
            onFocus={() => setHover(q.id)} onBlur={() => setHover(undefined)}
            onDragStart={(e) => e.preventDefault()}
            onPointerDown={(e) => { drag.current = { id: q.id, moved: false, ...place(e) }; }}
            onClick={(e) => { if (drag.current?.moved) e.preventDefault(); drag.current = null; }}>
            <circle className="hit" cx={q.x} cy={q.y} r="18" />
            <circle className="dot" cx={q.x} cy={q.y} r={radius(q.id)} />
            {(roomy || near.has(q.id) || (!active && (degree.get(q.id) ?? 0) >= 6)) && <text x={q.x} y={q.y + radius(q.id) + 15}>{page.get(q.id)?.title}</text>}
          </a>
        ))}
      </svg>
    </div>
  );
}
