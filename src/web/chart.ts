import { wordsOf } from '../shared/inline';

/** Reads a `:::chart` block: a kind, a title and a Markdown table. Drawing is in Chart.tsx. */
export const kinds = ['bar', 'stacked', 'line', 'area', 'pie', 'doughnut', 'scatter'] as const;
export type Kind = (typeof kinds)[number];
export interface Series { name: string; values: (number | null)[] }
type Unit = [before: string, after: string];
export interface ChartData { kind: Kind; title: string; axis: string; labels: string[]; series: Series[]; unit: Unit; /** Unit of the first column of a scatter chart. */ across: Unit }

const MAX_ROWS = 200;
/** Numbers outside this range cannot be placed on a scale exactly. */
const LARGEST = 1e15, SMALLEST = 1e-9;

/** Table cells are shown as plain words in a chart, so link and emphasis marks are dropped. */
const plain = (cell: string) => wordsOf(cell).trim();

/** Reads `1,284`, `-3.5`, `£1 200`, `R50`, `USD 20` and `42%`. An empty cell or a dash is a gap, not a zero. */
export function toNumber(cell: string): { value: number | null; before: string; after: string } | undefined {
  const text = plain(cell);
  if (/^[-–—]?$/.test(text)) return { value: null, before: '', after: '' };
  const hit = /^([-−]?)\s*([A-Z]{0,3}\p{Sc}|[A-Z]{3}|R)?\s*([-−]?)(\d{1,3}(?:[,\s]\d{3})+|\d+)?(\.\d+)?\s*(%?)$/u.exec(text);
  if (!hit || (!hit[4] && !hit[5]) || (hit[1] && hit[3])) return undefined;
  const value = Number(`${(hit[4] ?? '0').replace(/[,\s]/g, '')}${hit[5] ?? ''}`) * (hit[1] || hit[3] ? -1 : 1);
  return Number.isFinite(value) ? { value, before: hit[2] ?? '', after: hit[6] } : undefined;
}

/** The words after the kind of chart. */
export const chartTitle = (heading: string) => heading.trim().replace(new RegExp(`^(?:${kinds.join('|')})\\b\\s*`, 'i'), '');

/** Returns the chart, or a sentence that tells the author what to change. */
export function readChart(heading: string, rows: string[][]): ChartData | string {
  const [word = '', ...rest] = heading.trim().split(/\s+/);
  const kind = kinds.find((k) => k === word.toLowerCase());
  if (!kind) return `Start with a kind of chart: ${kinds.join(', ')}.`;
  const [head, ...body] = rows;
  if (!head || head.length < 2 || !body.length) return 'Add a table with a heading row, a column of names and at least one column of numbers.';
  if (body.length > MAX_ROWS) return `Use ${MAX_ROWS} rows or fewer.`;
  const round = kind === 'pie' || kind === 'doughnut';
  const most = round ? 1 : kind === 'scatter' ? 3 : 8;
  if (head.length - 1 > most) return `A ${kind} chart can show ${most === 1 ? 'one column' : `up to ${most} columns`} of numbers.`;
  if (round && body.length > 8) return `A ${kind} chart can show up to 8 rows. Group the smallest ones, or use a bar chart.`;
  const wider = body.findIndex((row) => row.slice(head.length).some(Boolean));
  if (wider >= 0) return `Row ${wider + 1} has more cells than the heading row.`;
  const units = new Set<string>();
  const fits = (n: number) => !n || (Math.abs(n) < LARGEST && Math.abs(n) >= SMALLEST);
  const series: Series[] = head.slice(1).map((name) => ({ name: plain(name), values: [] }));
  for (const [r, row] of body.entries()) {
    for (const [c, one] of series.entries()) {
      const cell = toNumber(row[c + 1] ?? '');
      if (!cell) return `Row ${r + 1}, “${one.name}” is not a number: ${plain(row[c + 1] ?? '')}`;
      if (cell.value !== null) units.add(`${cell.before}|${cell.after}`);
      if ((round || kind === 'stacked') && (cell.value ?? 0) < 0) return `A ${kind} chart cannot show numbers below zero. Use a bar chart.`;
      if (!fits(cell.value ?? 0)) return `Row ${r + 1}, “${one.name}” is too ${Math.abs(cell.value!) < 1 ? 'small' : 'large'} to draw. Use a unit such as millions.`;
      one.values.push(cell.value);
    }
  }
  if (!series.some((s) => s.values.some((v) => v !== null)) || (round && !series[0].values.some(Boolean))) return 'Add at least one number to the table.';
  if (units.size > 1) return 'Use the same unit for every number, such as all in % or all in £.';
  const labels = body.map((row) => plain(row[0] ?? ''));
  let across: Unit = ['', ''];
  if (kind === 'scatter') {
    const bad = labels.findIndex((l) => typeof toNumber(l)?.value !== 'number');
    if (bad >= 0) return `Row ${bad + 1}: the first column of a scatter chart must be a number.`;
    const first = labels.map((l) => toNumber(l)!);
    if (first.some((n) => !fits(n.value!))) return 'The first column has a number that is too large or too small to draw.';
    if (first.some((n) => n.before !== first[0].before || n.after !== first[0].after)) return 'Use the same unit for every number in the first column.';
    across = [first[0].before, first[0].after];
  }
  const [before = '', after = ''] = ([...units][0] ?? '').split('|');
  if (round && after) {
    const sum = series[0].values.reduce<number>((a, b) => a + (b ?? 0), 0);
    // Each share can be half a point out after rounding.
    if (Math.abs(sum - 100) > Math.max(1, labels.length / 2)) return `These add up to ${show(sum, ['', '%'])}. A ${kind} chart needs 100%, or use a bar chart.`;
  }
  return { kind, title: rest.join(' ') || series.map((s) => s.name).join(', '), axis: plain(head[0]), labels, series, unit: [before, after], across };
}

/** Round axis steps that cover the numbers. Bars and areas always start from zero. */
export function ticks(values: number[], fromZero: boolean, count = 5): number[] {
  let low = Math.min(...values), high = Math.max(...values);
  if (fromZero) { low = Math.min(0, low); high = Math.max(0, high); }
  // Numbers this close together share one place on the scale.
  if (high - low < Math.max(Math.abs(low), Math.abs(high)) * 1e-9 || low === high) { low = Math.min(0, low); high = high > 0 ? high : low + 1; }
  const rough = (high - low) / count, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)!;
  const first = Math.floor(low / step + 1e-9), last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

export function show(value: number, [before, after]: Unit, compact?: number): string {
  const small = value !== 0 && Math.abs(value) < 0.001;
  const text = new Intl.NumberFormat('en-GB', small ? { maximumSignificantDigits: 6 } : compact === undefined ? { maximumFractionDigits: 6 } : { notation: 'compact', maximumFractionDigits: compact }).format(Math.abs(value));
  return `${value < 0 ? '−' : ''}${before}${before.length > 1 ? ' ' : ''}${text}${after}`;
}

/** Writes numbers that share a scale. Large ones are shortened, but never so far that two different numbers look the same. */
export function showAll(values: number[], unit: Unit): string[] {
  const full = values.map((v) => show(v, unit));
  if (Math.max(...values.map(Math.abs)) < 10_000) return full;
  const different = new Set(values).size;
  for (const digits of [2, 3, 4]) {
    const short = values.map((v) => show(v, unit, digits));
    if (new Set(short).size === different) return short;
  }
  return full;
}
