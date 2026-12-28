import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent } from 'react';
import type { Edge } from '../shared/answers';
import { curve, drift, layout, type Point } from './graph';
import { Icon } from './icons';

export interface Spot { id: string; team: string; title: string }
interface Props { pages: Spot[]; links?: Edge[]; teams: { id: string; color: string }[]; focus?: string; still?: boolean; label: string }

const REDUCED = '(prefers-reduced-motion: reduce)';
/** Moving many pages at once would use too much power. */
const MOST = 120;
/** Space kept clear for the pause button. */
export const CORNER = 54;
const KEY = 'graph-motion';
/** Whether graphs move. Every graph on the page shares the choice, and the browser remembers it. */
let motion = (() => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } })();
const listeners = new Set<() => void>();
const listen = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
function setMotion(on: boolean) {
  motion = on;
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* The choice then lasts until the page closes. */ }
  listeners.forEach((tell) => tell());
}

const NONE: Edge[] = [];
/** Links between pages that are shown. Two pages that link to each other get one line. */
export function between(pages: Spot[], links: Edge[]): Edge[] {
  const shown = new Set(pages.map((x) => x.id));
  return [...new Map(links.filter((l) => l.from !== l.to && shown.has(l.from) && shown.has(l.to)).map((l) => [[l.from, l.to].sort().join(' '), l])).values()];
}

/** Interactive graph, or a quiet picture of one when `still` is set. */
export function GraphView({ pages, links = NONE, teams, focus, still, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: still ? 720 : 900, h: still ? 200 : 540 });
  const [over, setOver] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const [points, setPoints] = useState<Point[]>([]);
  const drag = useRef<{ id: string; moved: boolean; x: number; y: number } | null>(null);

  const shape = pages.map((page) => `${page.id}:${page.team}:${page.title}`).join('\n');
  const edges = useMemo(() => between(pages, links), [shape, links]);
  const roomy = !still && (size.w >= 620 || pages.length <= 8);
  const start = useMemo(
    () => layout(pages.map((page) => ({ id: page.id, group: page.team, room: roomy ? page.title.length * 6.8 : 20 })), edges, size.w, size.h, still ? 0 : CORNER),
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

  const moving = useSyncExternalStore(listen, () => motion, () => true);
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const query = matchMedia(REDUCED), look = () => setAllowed(!still && pages.length <= MOST && !query.matches);
    look();
    query.addEventListener('change', look);
    return () => query.removeEventListener('change', look);
  }, [still, pages.length]);

  const shown = points.length === start.length && points.every((q, i) => q.id === start[i].id) ? points : start;
  const at = new Map(shown.map((q) => [q.id, q]));
  const page = new Map(pages.map((x) => [x.id, x]));
  const color = new Map(teams.map((t) => [t.id, t.color]));
  const degree = new Map<string, number>();
  for (const { from, to } of edges) { degree.set(from, (degree.get(from) ?? 0) + 1); degree.set(to, (degree.get(to) ?? 0) + 1); }
  // A page that a filter has just removed cannot hold the graph still.
  const chosen = [over, focused].find((id) => id && page.has(id));
  const active = chosen ?? focus;
  const near = new Set(active ? [active, ...edges.flatMap((l) => (l.from === active ? [l.to] : l.to === active ? [l.from] : []))] : []);

  // Pages drift a little and settle when someone points at one, so it is easy to select.
  // The drift is written straight to the drawing: rendering the whole graph each frame would be slow.
  const busy = useRef(false);
  busy.current = !!chosen;
  const now = useRef(shown);
  now.current = shown;
  const wake = useRef(() => {});
  const wanted = useRef(moving);
  useEffect(() => { wanted.current = moving; wake.current(); }, [moving]);
  useEffect(() => {
    if (!allowed) return;
    let frame = 0, last = 0, time = 0, force = 0, visible = false;
    const step = (stamp: number) => {
      const calm = !wanted.current || busy.current || drag.current;
      frame = !wanted.current && !force ? 0 : requestAnimationFrame(step);
      // Slow movement looks the same at 30 frames a second, for half the work.
      if (stamp - last < 30) return;
      const wait = Math.min(stamp - last, 50);
      last = stamp;
      if (calm && !force) return;
      time += wait / 1000;
      force = Math.max(0, Math.min(1, force + (calm ? -wait / 250 : wait / 1500)));
      paint(time, force);
    };
    wake.current = () => { if (visible && !frame) frame = requestAnimationFrame(step); };
    const paint = (at: number, size: number) => {
      const spots = new Map(now.current.map((q, i) => { const [x, y] = drift(i, at); return [q.id, { x: q.x + x * size, y: q.y + y * size, dx: x * size, dy: y * size }]; }));
      box.current?.querySelectorAll<SVGElement>('[data-page]').forEach((el) => {
        const spot = spots.get(el.dataset.page!);
        if (spot) el.setAttribute('transform', `translate(${spot.dx.toFixed(2)} ${spot.dy.toFixed(2)})`);
      });
      box.current?.querySelectorAll<SVGElement>('[data-from]').forEach((el) => {
        const a = spots.get(el.dataset.from!), b = spots.get(el.dataset.to!);
        if (a && b) el.setAttribute('d', curve(a, b));
      });
    };
    const watch = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      box.current!.dataset.seen = `${visible}`;
      cancelAnimationFrame(frame);
      frame = 0;
      wake.current();
    });
    watch.observe(box.current!);
    return () => { watch.disconnect(); cancelAnimationFrame(frame); wake.current = () => {}; paint(0, 0); };
  }, [allowed]);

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
    const on = !!active && (from === active || to === active), path = { d: curve(a, b), 'data-from': from, 'data-to': to };
    const blend = { '--from': color.get(a.group), '--to': color.get(b.group) } as CSSProperties;
    return <g key={`${from} ${to}`} style={blend}><path className="link" {...path} data-on={on} />{on && allowed && moving && <path className="flow" {...path} />}</g>;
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
        onPointerLeave={() => { drag.current = null; setOver(undefined); }}>
        {lines}
        {shown.map((q) => (
          <a key={q.id} data-page={q.id} href={`/p/${q.id}`} draggable={false} aria-label={page.get(q.id)?.title}
            style={{ '--dot': color.get(q.group) } as CSSProperties}
            data-dim={!!active && !near.has(q.id)} data-focus={q.id === focus}
            onPointerEnter={() => { if (!drag.current) setOver(q.id); }} onPointerOut={() => { if (!drag.current) setOver(undefined); }}
            onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setFocused(q.id); }} onBlur={() => setFocused(undefined)}
            onDragStart={(e) => e.preventDefault()}
            onPointerDown={(e) => { drag.current = { id: q.id, moved: false, ...place(e) }; }}
            onClick={(e) => { if (drag.current?.moved) e.preventDefault(); drag.current = null; }}>
            <circle className="hit" cx={q.x} cy={q.y} r="18" />
            <circle className="glow" cx={q.x} cy={q.y} r={radius(q.id) + 5} />
            <circle className="dot" cx={q.x} cy={q.y} r={radius(q.id)} />
            {(roomy || near.has(q.id) || (!active && (degree.get(q.id) ?? 0) >= 6)) && <text x={q.x} y={q.y + radius(q.id) + 15}>{page.get(q.id)?.title}</text>}
          </a>
        ))}
      </svg>
      {allowed && (
        <button className="icon-button motion" aria-label={moving ? 'Pause the movement' : 'Play the movement'} title={moving ? 'Pause the movement' : 'Play the movement'}
          onClick={() => setMotion(!moving)}>
          <Icon name={moving ? 'pause' : 'play'} />
        </button>
      )}
    </div>
  );
}
