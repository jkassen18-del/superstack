import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { kinds, readChart, show, showAll, ticks, toNumber, type ChartData } from './chart';

const HEIGHT = 300, TIP = 210;
/** One series takes the team colour. Several take a fixed order that stays apart for colour-blind readers. */
const tint = (i: number, of: number) => (of === 1 ? 'var(--accent)' : `var(--c${i + 1})`);
const wide = (text: string) => text.length * 6.7;
const cut = (text: string, room: number) => (wide(text) <= room ? text : `${text.slice(0, Math.max(1, Math.floor(room / 6.7) - 1))}…`);

/** A bar with a rounded far end and a square foot on the baseline. */
function bar(along: number, from: number, to: number, thick: number, sideways: boolean, round = true) {
  const size = Math.abs(to - from), r = round ? Math.min(4, size, thick / 2) : 0, s = Math.sign(to - from) || 1;
  return sideways
    ? `M${from},${along}H${to - s * r}Q${to},${along} ${to},${along + r}V${along + thick - r}Q${to},${along + thick} ${to - s * r},${along + thick}H${from}Z`
    : `M${along},${from}V${to - s * r}Q${along},${to} ${along + r},${to}H${along + thick - r}Q${along + thick},${to} ${along + thick},${to - s * r}V${from}Z`;
}

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(680);
  useEffect(() => {
    const seen = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    seen.observe(ref.current!);
    return () => seen.disconnect();
  }, []);
  return [ref, width] as const;
}

interface Drawing { marks: ReactNode; height: number; at: (index: number) => { x: number; y: number }; near: (x: number, y: number) => number; count: number }

function drawAxes(data: ChartData, width: number, active: number | undefined): Drawing {
  const { kind, labels, series, unit } = data;
  const n = labels.length, many = series.length;
  const stacked = kind === 'stacked', bars = kind === 'bar' || stacked, scatter = kind === 'scatter';
  const totals = labels.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  const all = stacked ? totals : series.flatMap((s) => s.values.filter((v) => v !== null));
  const steps = ticks(all, bars || kind === 'area');
  const low = steps[0], high = steps.at(-1)!;
  const names = showAll(steps, unit);
  const left = Math.max(...names.map(wide)) + 10;
  /** Names that do not fit under their bars read better beside them, and so do bars that would be too thin to see. */
  const sideways = bars && (Math.max(...labels.map(wide)) + 8 > (width - left) / n || ((width - left) / n - 10) / (stacked ? 1 : many) < 6);

  if (bars) {
    const gutter = sideways ? Math.min(Math.max(...labels.map(wide)) + 14, width * 0.4) : left;
    const deep = stacked ? 1 : many;
    const band = sideways ? Math.max(deep * (deep > 3 ? 9 : 14) + 14, 30) : (width - gutter) / n;
    const height = sideways ? band * n + 28 : HEIGHT;
    const labelled = many === 1 && n <= 12;
    const values = labelled ? showAll(series[0].values.map((v) => v ?? 0), unit) : [];
    /** Room for the numbers beside bars that run below zero, so they do not cover the names. */
    const under = values.filter((_, i) => (series[0].values[i] ?? 0) < 0);
    const spare = !under.length ? 0 : sideways ? Math.max(...under.map(wide)) + 10 : 18;
    const end = sideways ? width - Math.max(44, ...values.map((v) => wide(v) + 10)) : 16, foot = sideways ? gutter + spare : height - 28 - spare;
    const scale = (v: number) => foot + ((v - low) / (high - low)) * (end - foot);
    const thick = Math.min(24, (band - 10) / deep);
    const start = (i: number) => (sideways ? 0 : gutter) + band * i + (band - thick * deep) / 2;
    const zero = scale(Math.max(low, Math.min(0, high)));
    return {
      height, count: n,
      at: (i) => (sideways ? { x: scale(Math.max(0, stacked ? totals[i] : Math.max(...series.map((s) => s.values[i] ?? 0)))), y: start(i) } : { x: gutter + band * (i + 0.5), y: scale(Math.max(0, stacked ? totals[i] : Math.max(...series.map((s) => s.values[i] ?? 0)))) }),
      near: (x, y) => Math.floor((sideways ? y : x - gutter) / band),
      marks: <>
        {active !== undefined && <rect className="c-band" {...(sideways ? { x: 0, y: band * active, width, height: band } : { x: gutter + band * active, y: 0, width: band, height: foot })} />}
        {steps.map((v, i) => (sideways
          ? <g key={v}><line x1={scale(v)} x2={scale(v)} y1={0} y2={height - 28} />{(steps.length < 5 || width > 460 || i % 2 === 0) && <text x={scale(v)} y={height - 8} textAnchor="middle">{names[i]}</text>}</g>
          : <g key={v}><line x1={gutter} x2={width} y1={scale(v)} y2={scale(v)} /><text x={gutter - 8} y={scale(v) + 4} textAnchor="end">{names[i]}</text></g>))}
        {labels.map((label, i) => {
          let sum = 0;
          return (
            <g key={i}>
              {sideways ? <text x={gutter - 8} y={band * (i + 0.5) + 4} textAnchor="end">{cut(label, gutter - 10)}</text> : <text x={gutter + band * (i + 0.5)} y={height - 8} textAnchor="middle">{label}</text>}
              {series.map((s, k) => {
                const v = s.values[i];
                if (!v) return null;
                const from = stacked ? sum : 0, top = stacked && series.slice(k + 1).every((x) => !x.values[i]);
                sum += v;
                const a = stacked ? scale(from) : zero, b = scale(from + v);
                // Two pixels of background keep touching bars apart.
                const gap = stacked && from ? Math.sign(b - a) * Math.min(2, Math.abs(b - a) / 2) : 0;
                return <path key={k} className="c-bar" style={{ fill: tint(k, many) }} d={bar(start(i) + (stacked ? 0 : k * thick) + 1, a + gap, b, thick - 2, sideways, !stacked || top)} />;
              })}
              {labelled && series[0].values[i] !== null && (() => {
                const v = series[0].values[i]!, to = scale(v), text = values[i];
                if (!sideways && wide(text) > band - 2) return null;
                return sideways ? <text className="c-value" x={v < 0 ? to - 6 : to + 6} y={band * (i + 0.5) + 4} textAnchor={v < 0 ? 'end' : 'start'}>{text}</text> : <text className="c-value" x={gutter + band * (i + 0.5)} y={v < 0 ? to + 14 : to - 6} textAnchor="middle">{text}</text>;
              })()}
            </g>
          );
        })}
      </>,
    };
  }

  const foot = HEIGHT - (scatter ? 46 : 28), right = width - (scatter ? 22 : 10);
  const y = (v: number) => foot + ((v - low) / (high - low)) * (12 - foot);
  const xs = scatter ? labels.map((l) => toNumber(l)!.value!) : labels.map((_, i) => i);
  const across = scatter ? ticks(xs, false, width < 460 ? 3 : 6) : [0, Math.max(1, n - 1)];
  const places = scatter ? showAll(across, data.across) : [];
  const x = (v: number) => left + 6 + ((v - across[0]) / (across.at(-1)! - across[0])) * (right - left - 6);
  const every = Math.max(1, Math.ceil((n * (Math.max(...labels.map(wide)) + 14)) / (right - left)));
  /** Splits a line where a number is missing, so a gap looks like a gap. */
  const runs = (values: (number | null)[]) => values.reduce<[number, number][][]>((out, v, i) => { if (v === null) out.push([]); else out.at(-1)!.push([x(xs[i]), y(v)]); return out; }, [[]]).filter((r) => r.length);
  const topOf = (i: number) => Math.min(...series.map((s) => (s.values[i] === null ? foot : y(s.values[i]!))));
  return {
    height: HEIGHT, count: n,
    at: (i) => ({ x: x(xs[i]), y: topOf(i) }),
    near: (px, py) => xs.reduce((best, _, i) => { const far = (k: number) => Math.hypot(x(xs[k]) - px, scatter ? topOf(k) - py : 0); return far(i) < far(best) ? i : best; }, 0),
    marks: <>
      {steps.map((v, i) => <g key={v}><line x1={left} x2={right} y1={y(v)} y2={y(v)} /><text x={left - 8} y={y(v) + 4} textAnchor="end">{names[i]}</text></g>)}
      {scatter
        ? <>{across.map((v, i) => <text key={v} x={x(v)} y={foot + 18} textAnchor="middle">{places[i]}</text>)}<text x={(left + right) / 2} y={HEIGHT - 6} textAnchor="middle">{cut(data.axis, right - left)}</text></>
        : labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={HEIGHT - 8} textAnchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}>{l}</text>)}
      {active !== undefined && <line className="c-hair" x1={x(xs[active])} x2={x(xs[active])} y1={12} y2={foot} />}
      {series.map((s, k) => {
        const color = tint(k, many);
        if (scatter) return <g key={k}>{s.values.map((v, i) => v !== null && <circle key={i} cx={x(xs[i])} cy={y(v)} r={i === active ? 7 : 5} style={{ fill: color }} />)}</g>;
        return (
          <g key={k}>
            {runs(s.values).map((run, i) => {
              const d = run.map(([a, b]) => `${a},${b}`).join('L');
              return <g key={i}>{kind === 'area' && <path d={`M${run[0][0]},${y(0)}L${d}L${run.at(-1)![0]},${y(0)}Z`} style={{ fill: color, opacity: 0.12 }} />}{run.length > 1 ? <path className="c-line" d={`M${d}`} style={{ stroke: color }} /> : <circle cx={run[0][0]} cy={run[0][1]} r={4} style={{ fill: color }} />}</g>;
            })}
            {active !== undefined && s.values[active] !== null && <circle cx={x(xs[active])} cy={y(s.values[active]!)} r={5} style={{ fill: color }} />}
          </g>
        );
      })}
    </>,
  };
}

function drawRound(data: ChartData, width: number, active: number | undefined): Drawing {
  const values = data.series[0].values.map((v) => v ?? 0), total = values.reduce((a, b) => a + b, 0);
  const size = Math.min(width, 260), r = size / 2 - 6, inner = data.kind === 'doughnut' ? r * 0.62 : 0, cx = size / 2;
  const ends = values.map((_, i) => (values.slice(0, i + 1).reduce((a, b) => a + b, 0) / total) * Math.PI * 2);
  const point = (angle: number, far: number) => [cx + Math.sin(angle) * far, cx - Math.cos(angle) * far];
  const middle = (i: number) => ((ends[i - 1] ?? 0) + ends[i]) / 2;
  return {
    height: size, count: values.length,
    at: (i) => { const [x, y] = point(middle(i), (r + inner) / 2); return { x, y }; },
    near: (x, y) => { const far = Math.hypot(x - cx, y - cx), angle = (Math.atan2(x - cx, cx - y) + Math.PI * 2) % (Math.PI * 2); return far > r + 6 || far < inner ? -1 : ends.findIndex((e) => angle <= e); },
    marks: <>
      {values.map((v, i) => {
        if (!v) return null;
        // A whole circle has no start or end, so its arc stops just short of closing.
        const from = ends[i - 1] ?? 0, to = Math.min(ends[i], from + Math.PI * 2 - 1e-4), big = to - from > Math.PI ? 1 : 0;
        const [a, b] = [point(from, r), point(to, r)], [c, d] = [point(to, inner), point(from, inner)];
        return <path key={i} className={v === total ? undefined : 'c-slice'} style={{ fill: `var(--c${i + 1})`, opacity: active === undefined || active === i ? 1 : 0.45 }} d={`M${a}A${r},${r} 0 ${big} 1 ${b}L${c}${inner ? `A${inner},${inner} 0 ${big} 0 ${d}` : ''}Z`} />;
      })}
      {inner > 0 && <text className="c-total" x={cx} y={cx + 7} textAnchor="middle">{showAll([total], data.unit)[0]}</text>}
    </>,
  };
}

export function Chart({ heading, rows, table }: { heading: string; rows: string[][]; table: ReactNode }) {
  const data = readChart(heading, rows);
  if (typeof data !== 'string') return <Drawn data={data} table={table} />;
  const title = heading.trim().replace(new RegExp(`^(?:${kinds.join('|')})\\b\\s*`, 'i'), '');
  return <div className="chart-fault">{title && <p>{title}</p>}<p><strong>This chart needs a change.</strong> {data}</p>{table}</div>;
}

/** Kept apart from the message above, so a chart that is fixed measures its space again. */
function Drawn({ data, table }: { data: ChartData; table: ReactNode }) {
  const [box, width] = useWidth();
  const [active, setActive] = useState<number>();
  const { kind, title, axis, labels, series, unit } = data;
  const round = kind === 'pie' || kind === 'doughnut';
  const now = active !== undefined && active < labels.length ? active : undefined;
  const { marks, height, at, near, count } = (round ? drawRound : drawAxes)(data, width, now);
  const total = round ? series[0].values.reduce<number>((a, b) => a + (b ?? 0), 0) : 0;
  const share = (v: number) => `${Math.round((v / total) * 1000) / 10}%`;
  const move = (e: PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(), i = near(e.clientX - r.left, e.clientY - r.top); setActive(i >= 0 && i < count ? i : undefined); };
  const key = (e: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) { e.preventDefault(); setActive(((now ?? (step > 0 ? -1 : count)) + step + count) % count); }
    if (e.key === 'Escape') setActive(undefined);
  };
  const spot = now === undefined ? undefined : at(now);
  const shown = (v: number | null) => (v === null ? 'No number' : show(v, unit));
  return (
    <figure className="chart" data-kind={kind}>
      <figcaption>{title}</figcaption>
      {series.length > 1 && <ul className="c-key">{series.map((s, i) => <li key={i} data-line={kind === 'line' || undefined} style={{ '--k': tint(i, series.length) } as CSSProperties}>{s.name}</li>)}</ul>}
      <div className="c-row">
        <div className="c-plot" ref={box}>
          <div style={{ width: round ? height : undefined }} tabIndex={0} role="group" aria-label={`${title}. Use the arrow keys to read each value.`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setActive(undefined)} onBlur={() => setActive(undefined)} onKeyDown={key}>
            <svg width={round ? height : width} height={height} aria-hidden="true">{marks}</svg>
            <div className="c-tip" role="status" data-side={round ? 'under' : spot && spot.x > width / 2 ? 'left' : 'right'} hidden={!spot}
              style={spot && { left: round ? Math.max(TIP / 2, Math.min(height - TIP / 2, spot.x)) : spot.x, top: Math.max(0, spot.y - 20), maxWidth: round ? TIP : Math.min(TIP, Math.max(110, width / 2 - 14)) }}>
              {now !== undefined && <><b>{kind === 'scatter' ? `${axis}: ` : ''}{labels[now]}</b>{series.map((s, i) => <span key={i} style={{ '--k': round ? `var(--c${now + 1})` : tint(i, series.length) } as CSSProperties}><strong>{shown(s.values[now])}</strong> {round ? share(s.values[now] ?? 0) : s.name}</span>)}</>}
            </div>
          </div>
        </div>
        {round && <ul className="c-key" data-list="">{labels.map((l, i) => <li key={i} style={{ '--k': `var(--c${i + 1})` } as CSSProperties}>{l}<span>{share(series[0].values[i] ?? 0)}</span></li>)}</ul>}
      </div>
      <details><summary>Show the numbers</summary><div>{table}</div></details>
    </figure>
  );
}
