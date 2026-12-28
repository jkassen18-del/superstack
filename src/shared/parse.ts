/** Reads page Markdown into blocks. The page view and the contents list both use it, so they always agree. */
interface Place { from: number; to: number; /** False when a block that needs a closing line has none. */ closed?: boolean }
export type Block = Place & (
  | { type: 'heading'; level: 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'code'; info: string; text: string }
  | { type: 'diagram'; title: string; text: string }
  | { type: 'quote'; kind?: 'note' | 'tip' | 'warning'; text: string }
  | { type: 'bullets' | 'numbers'; items: string[] }
  | { type: 'checks'; items: { done: boolean; text: string }[] }
  | { type: 'table'; rows: string[][] }
  | { type: 'chart'; heading: string; rows: string[][] }
  | { type: 'details'; summary: string; blocks: Block[]; /** The text itself, when blocks are nested too deeply to read. */ text?: string }
  | { type: 'embed'; kind: Embed; value: string }
);

/** Something that is shown in the page but is not text. All but `api` name a file of this site. */
export const EMBEDS = ['image', 'video', 'file', 'api'] as const;
export type Embed = (typeof EMBEDS)[number];
/** The file that an embed names, and the words with it. */
export function fileIn(value: string): { id?: string; words: string } {
  const [, id, words] = /^([0-9a-f]{32})(?:\s+(.*))?$/.exec(value.trim()) ?? [];
  return id ? { id, words: words ?? '' } : { words: value.trim() };
}
/** Every file that a text could show. It also counts those inside code, so it never misses one. */
export const filesIn = (body: string) => [...new Set([...body.matchAll(/^@\[(?:image|video|file)\]\(\s*([0-9a-f]{32})/gm)].map((m) => m[1]))];

/** Expandable blocks can hold others, up to this depth. */
export const MAX_DEPTH = 6;
/** A short text can describe millions of cells, because the widest row sets the width of all. Larger tables are shown as text. */
export const MAX_CELLS = 4000;
export const MAX_PAGE_CELLS = 20_000;
export const widest = (rows: { length: number }[]) => rows.reduce((n, r) => Math.max(n, r.length), 0);
/** The tables that are over the limit, alone or together with those before them. */
export function overLimit(blocks: Block[], over = new Set<Block>(), room = { cells: MAX_PAGE_CELLS }): Set<Block> {
  for (const b of blocks) {
    if (b.type === 'table' || b.type === 'chart') {
      const size = b.rows.length * widest(b.rows);
      if (size > MAX_CELLS || size > room.cells) over.add(b); else room.cells -= size;
    } else if (b.type === 'details' && b.text === undefined) overLimit(b.blocks, over, room);
  }
  return over;
}
const PANEL = /^\[!(NOTE|TIP|WARNING)\]\s*/;
const OPENS = /^:::(details|chart)\b/;
const RULE = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;
const ends = (line: string) => line.trim() === ':::';

/** Splits a table row. A pipe inside code or after a backslash is part of the cell. */
export function cells(given: string) {
  const row = given.trim().replace(/^\|/, ''), out: string[] = [], last = new Map<string, number>();
  for (const m of row.matchAll(/`+/g)) last.set(m[0], m.index);
  let cell = '', i = 0;
  while (i < row.length) {
    if (row[i] === '\\') { cell += row[i + 1] === '|' ? '|' : row.slice(i, i + 2); i += 2; continue; }
    if (row[i] === '|') { out.push(cell.trim()); cell = ''; i++; continue; }
    let end = i + 1;
    if (row[i] === '`') {
      while (row[end] === '`') end++;
      const fence = row.slice(i, end);
      if (last.get(fence)! > i) for (const run = /`+/g; ;) { run.lastIndex = end; const m = run.exec(row)!; end = m.index + m[0].length; if (m[0] === fence) break; }
    }
    cell += row.slice(i, end).replace(/\\?\|/g, '|');
    i = end;
  }
  // A pipe at the end closes the row. It does not start another cell.
  if (cell.trim() || !row.endsWith('|') || !out.length) out.push(cell.trim());
  return out;
}
/** Only the second row can be the line under the headings. A table cannot start with that line. */
const grid = (rows: string[]) => (rows.length && !RULE.test(rows[0]) ? rows.filter((l, n) => n !== 1 || !RULE.test(l)).map(cells) : []);

export const parse = (body: string): Block[] => read(body.split('\n'), 0, 0, { left: 20 }).blocks;

/** Reads blocks from line `i` to the end, or to the `:::` that closes an expandable block. `repairs` limits repeated reading. */
function read(lines: string[], i: number, depth: number, repairs: { left: number }): { blocks: Block[]; next: number; closed: boolean } {
  const blocks: Block[] = [];
  const take = (test: (line: string) => boolean) => {
    const found: string[] = [];
    while (i < lines.length && test(lines[i])) found.push(lines[i++]);
    return found;
  };
  while (i < lines.length) {
    const line = lines[i], from = i;
    const add = (block: Block extends infer B ? B extends Block ? Omit<B, 'from' | 'to'> : never : never) => blocks.push({ ...block, from, to: i } as Block);
    if (!line.trim()) { i++; continue; }
    if (depth && ends(line)) return { blocks, next: i + 1, closed: true };
    const fence = /^`{3,}/.exec(line)?.[0];
    if (fence) {
      i++;
      // A longer fence can hold lines that start with three backticks.
      const text = take((l) => !l.startsWith(fence)).join('\n'), closed = i < lines.length;
      if (closed) i++;
      const diagram = /^mermaid(?:\s+(.*))?$/.exec(line.slice(fence.length).trimEnd());
      add(diagram ? { type: 'diagram', title: (diagram[1] ?? '').trim(), text, closed } : { type: 'code', info: line.slice(fence.length).trim(), text, closed });
    } else if (/^#{2,3} /.test(line)) {
      i++;
      add({ type: 'heading', level: line.startsWith('###') ? 3 : 2, text: line.replace(/^#+ /, '').trim() });
    } else if (line.startsWith('>')) {
      const text = take((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join(' ');
      add({ type: 'quote', kind: PANEL.exec(text)?.[1].toLowerCase() as 'note' | undefined, text: text.replace(PANEL, '') });
    } else if (line.startsWith('|')) {
      const found = take((l) => l.startsWith('|')), rows = grid(found);
      add(rows.length ? { type: 'table', rows } : { type: 'paragraph', text: found.join(' ') });
    } else if (/^- \[[ x]\] /.test(line)) {
      add({ type: 'checks', items: take((l) => /^- \[[ x]\] /.test(l)).map((l) => ({ done: l[3] === 'x', text: l.slice(6) })) });
    } else if (line.startsWith('- ')) {
      add({ type: 'bullets', items: take((l) => l.startsWith('- ')).map((l) => l.slice(2)) });
    } else if (/^\d+\. /.test(line)) {
      add({ type: 'numbers', items: take((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, '')) });
    } else if (/^:::chart\b/.test(line)) {
      i++;
      take((l) => !l.trim());
      const rows = grid(take((l) => l.startsWith('|'))), after = i;
      take((l) => !l.trim());
      // Without a closing line the chart ends with its table, so the rest of the page is kept.
      const closed = i < lines.length && ends(lines[i]);
      i = closed ? i + 1 : after;
      add({ type: 'chart', heading: line.slice(8), rows, closed });
    } else if (/^:::details\b/.test(line)) {
      const summary = line.slice(10).trim() || 'More detail';
      if (depth >= MAX_DEPTH) {
        i++;
        const start = i;
        for (let open = 1; i < lines.length; i++) {
          if (OPENS.test(lines[i])) open++;
          else if (ends(lines[i]) && !--open) break;
        }
        const text = lines.slice(start, i).join(' '), closed = i < lines.length;
        if (closed) i++;
        add({ type: 'details', summary, blocks: [], text, closed });
        continue;
      }
      const inner = read(lines, i + 1, depth + 1, repairs);
      i = inner.next;
      if (!inner.closed && !depth && repairs.left-- > 0) {
        // One closing line is missing. The last one inside then closes this block, so it cannot hide the rest of the page.
        const last = inner.blocks.map((b) => (b.type === 'chart' || b.type === 'details') && !!b.closed).lastIndexOf(true);
        if (last >= 0) {
          i = inner.blocks[last].to;
          inner.blocks.length = last + 1;
        }
      }
      add({ type: 'details', summary, blocks: inner.blocks, closed: inner.closed });
    } else if (/^@\[(?:image|video|file|api)\]\(.+\)$/.test(line)) {
      i++;
      const kind = line.slice(2, line.indexOf(']')) as Embed;
      add({ type: 'embed', kind, value: line.slice(kind.length + 4, -1) });
    } else {
      i++;
      add({ type: 'paragraph', text: line });
    }
  }
  return { blocks, next: i, closed: false };
}
