/** Reads a `:::chart` block: a kind, a title and a Markdown table. Drawing is in Chart.tsx. */
export const kinds = ['bar', 'stacked', 'line', 'area', 'pie', 'doughnut', 'scatter'] as const;
export type Kind = (typeof kinds)[number];
export interface Series { name: string; values: (number | null)[] }
export interface ChartData { kind: Kind; title: string; axis: string; labels: string[]; series: Series[]; unit: [before: string, after: string] }

const MAX_ROWS = 200;

/** Table cells are shown as plain words in a chart, so link and emphasis marks are dropped. */
const plain = (cell: string) => cell.replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|[*`]/g, '').trim();

/** Reads `1,284`, `-3.5`, `£1 200` and `42%`. An empty cell or a dash is a gap, not a zero. */
export function toNumber(cell: string): { value: number | null; before: string; after: string } | undefined {
  const text = plain(cell);
  if (/^[-–—]?$/.test(text)) return { value: null, before: '', after: '' };
  const hit = /^([-−]?)\s*([\p{Sc}]|[A-Z]{1,3}[\p{Sc}]?)?\s*([-−]?)(\d{1,3}(?:[,\s]\d{3})+|\d+)?(\.\d+)?\s*(%?)$/u.exec(text);
  if (!hit || (!hit[4] && !hit[5]) || (hit[1] && hit[3])) return undefined;
  const value = Number(`${(hit[4] ?? '0').replace(/[,\s]/g, '')}${hit[5] ?? ''}`) * (hit[1] || hit[3] ? -1 : 1);
  return Number.isFinite(value) ? { value, before: hit[2] ?? '', after: hit[6] } : undefined;
}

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
  const units = new Set<string>();
  const series: Series[] = head.slice(1).map((name) => ({ name: plain(name), values: [] }));
  for (const [r, row] of body.entries()) {
    for (const [c, one] of series.entries()) {
      const cell = toNumber(row[c + 1] ?? '');
      if (!cell) return `Row ${r + 1}, “${one.name}” is not a number: ${plain(row[c + 1] ?? '')}`;
      if (cell.value !== null) units.add(`${cell.before}|${cell.after}`);
      if ((round || kind === 'stacked') && (cell.value ?? 0) < 0) return `A ${kind} chart cannot show numbers below zero. Use a bar chart.`;
      one.values.push(cell.value);
    }
  }
  if (!series.some((s) => s.values.some((v) => v !== null)) || (round && !series[0].values.some(Boolean))) return 'Add at least one number to the table.';
  if (units.size > 1) return 'Use the same unit for every number, such as all in % or all in £.';
  const labels = body.map((row) => plain(row[0] ?? ''));
  if (kind === 'scatter') {
    const bad = labels.findIndex((l) => typeof toNumber(l)?.value !== 'number');
    if (bad >= 0) return `Row ${bad + 1}: the first column of a scatter chart must be a number.`;
  }
  const [before = '', after = ''] = ([...units][0] ?? '').split('|');
  return { kind, title: rest.join(' ') || series.map((s) => s.name).join(', '), axis: plain(head[0]), labels, series, unit: [before, after] };
}

/** Round axis steps that cover the numbers. Bars and areas always start from zero. */
export function ticks(values: number[], fromZero: boolean, count = 5): number[] {
  let low = Math.min(...values), high = Math.max(...values);
  if (fromZero) { low = Math.min(0, low); high = Math.max(0, high); }
  if (low === high) { low = Math.min(0, low); high = high > 0 ? high : low + 1; }
  const rough = (high - low) / count, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)!;
  const first = Math.floor(low / step + 1e-9), last = Math.ceil(high / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

export function show(value: number, [before, after]: ChartData['unit'], short = false): string {
  const text = new Intl.NumberFormat('en-GB', short ? { notation: 'compact', maximumFractionDigits: 2 } : { maximumFractionDigits: 6 }).format(Math.abs(value));
  return `${value < 0 ? '−' : ''}${before}${before.length > 1 ? ' ' : ''}${text}${after}`;
}
