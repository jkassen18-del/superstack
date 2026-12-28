import { Fragment, Schema, type DOMOutputSpec, type Mark, type Node } from 'prosemirror-model';
import { COLOURS, readInline, safeHref, sameInline, writeInline, type Colour, type Piece } from '../shared/inline';
import { cells as split, EMBEDS, MAX_CELLS, MAX_DEPTH, overLimit, parse, widest, type Block, type Embed } from '../shared/parse';

/**
 * The visual editor's document. Pages stay Markdown: `toDoc` reads them and `write` writes them.
 * Every block remembers the Markdown it came from, so text nobody changed is written back exactly.
 */
const kept = { src: { default: null }, gap: { default: 1 } };
const text = (el: HTMLElement, name: string) => el.getAttribute(`data-${name}`) ?? '';
const words = (el: HTMLElement, name: string) => text(el, name).replace(/[\r\n]+/g, ' ');

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*', attrs: kept, parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    heading: {
      group: 'block', content: 'inline*', defining: true, attrs: { ...kept, level: { default: 2 } },
      parseDOM: [1, 2, 3, 4, 5, 6].map((n) => ({ tag: `h${n}`, attrs: { level: n < 3 ? 2 : 3 } })), toDOM: (n) => [`h${n.attrs.level}`, 0],
    },
    quote: {
      group: 'block', content: 'inline*', defining: true, attrs: { ...kept, kind: { default: null } },
      parseDOM: [{ tag: 'aside[data-kind]', getAttrs: (el) => (['note', 'tip', 'warning'].includes(text(el, 'kind')) ? { kind: text(el, 'kind') } : false) }, { tag: 'blockquote' }],
      toDOM: (n) => (n.attrs.kind ? ['aside', { class: 'note', 'data-kind': n.attrs.kind, 'aria-label': n.attrs.kind }, 0] : ['blockquote', 0]),
    },
    list: {
      group: 'block', content: 'item+', attrs: { ...kept, kind: { default: 'bullets' } },
      parseDOM: [{ tag: 'ol', attrs: { kind: 'numbers' } }, { tag: 'ul.checks', attrs: { kind: 'checks' } }, { tag: 'ul' }],
      toDOM: (n) => [n.attrs.kind === 'numbers' ? 'ol' : 'ul', n.attrs.kind === 'checks' ? { class: 'checks' } : {}, 0],
    },
    item: {
      content: 'inline*', defining: true, attrs: { done: { default: false } },
      parseDOM: [{ tag: 'li', getAttrs: (el) => ({ done: text(el, 'done') === 'true' }) }],
      toDOM: (n) => ['li', { 'data-done': `${n.attrs.done}` }, ['span', { class: 'box', contenteditable: 'false', role: 'checkbox', 'aria-label': 'Done', 'aria-checked': `${n.attrs.done}` }], ['span', { class: 'words' }, 0]],
    },
    pre: {
      group: 'block', content: 'text*', marks: '', code: true, defining: true, attrs: { ...kept, info: { default: '' } },
      parseDOM: [{ tag: 'pre', preserveWhitespace: 'full', getAttrs: (el) => ({ info: words(el, 'info') }) }], toDOM: (n) => ['pre', n.attrs.info ? { 'data-info': n.attrs.info } : {}, ['code', 0]],
    },
    table: { group: 'block', content: 'head row*', isolating: true, attrs: kept, parseDOM: [{ tag: 'table' }], toDOM: () => ['div', { class: 'table' }, ['table', ['tbody', 0]]] },
    head: { content: 'title+', parseDOM: [{ tag: 'tr[data-head]' }], toDOM: () => ['tr', { 'data-head': '' }, 0] },
    row: { content: 'cell+', parseDOM: [{ tag: 'tr' }], toDOM: () => ['tr', 0] },
    title: { content: 'inline*', isolating: true, parseDOM: [{ tag: 'th' }], toDOM: () => ['th', { scope: 'col' }, 0] },
    cell: { content: 'inline*', isolating: true, parseDOM: [{ tag: 'td' }], toDOM: () => ['td', 0] },
    chart: {
      group: 'block', content: 'table', isolating: true, attrs: { ...kept, kind: { default: 'bar' }, title: { default: '' } },
      parseDOM: [{ tag: 'div[data-chart]', getAttrs: (el) => ({ kind: words(el, 'chart').replace(/\s/g, ''), title: words(el, 'title') }) }],
      toDOM: (n) => ['div', { 'data-chart': n.attrs.kind, 'data-title': n.attrs.title }, 0],
    },
    details: {
      group: 'block', content: 'block+', isolating: true, defining: true, attrs: { ...kept, summary: { default: 'More detail' } },
      parseDOM: [{ tag: 'div[data-details]', getAttrs: (el) => ({ summary: words(el, 'details') }) }], toDOM: (n) => ['div', { 'data-details': n.attrs.summary }, 0],
    },
    diagram: {
      group: 'block', atom: true, attrs: { ...kept, title: { default: '' }, text: { default: '' } },
      parseDOM: [{ tag: 'div[data-diagram]', getAttrs: (el) => ({ text: text(el, 'diagram'), title: words(el, 'title') }) }], toDOM: (n) => ['div', { 'data-diagram': n.attrs.text, 'data-title': n.attrs.title }],
    },
    embed: {
      group: 'block', atom: true, attrs: { ...kept, kind: { default: 'video' }, value: { default: '' } },
      parseDOM: [{ tag: 'div[data-embed]', getAttrs: (el) => ({ kind: EMBEDS.includes(text(el, 'embed') as Embed) ? text(el, 'embed') : 'video', value: words(el, 'value') }) }], toDOM: (n) => ['div', { 'data-embed': n.attrs.kind, 'data-value': n.attrs.value }],
    },
    /** Text the visual editor cannot take apart. It is shown as it is and changed in Markdown. */
    raw: { group: 'block', atom: true, attrs: { ...kept, text: { default: '' } }, parseDOM: [{ tag: 'div[data-raw]', getAttrs: (el) => ({ text: text(el, 'raw') }) }], toDOM: (n) => ['div', { 'data-raw': n.attrs.text }] },
    text: { group: 'inline' },
    status: {
      group: 'inline', inline: true, atom: true, attrs: { label: { default: 'Status' }, colour: { default: 'grey' } },
      parseDOM: [{ tag: 'span[data-status]', getAttrs: (el) => ({ label: words(el, 'status'), colour: COLOURS.includes(text(el, 'color') as Colour) ? text(el, 'color') : 'grey' }) }],
      toDOM: (n) => ['span', { class: 'status', 'data-status': n.attrs.label, 'data-color': n.attrs.colour }, n.attrs.label],
    },
    page: {
      group: 'inline', inline: true, atom: true, attrs: { title: {}, label: { default: '' } },
      parseDOM: [{ tag: 'span[data-page]', getAttrs: (el) => ({ title: words(el, 'page'), label: words(el, 'label') }) }],
      toDOM: (n) => ['span', { class: 'page-link', 'data-page': n.attrs.title, 'data-label': n.attrs.label }, n.attrs.label || n.attrs.title],
    },
  },
  marks: {
    link: {
      attrs: { href: {} }, inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: (el) => { const href = safeHref(el.getAttribute('href') ?? ''); return href ? { href } : false; } }],
      toDOM: (m): DOMOutputSpec => ['a', { href: safeHref(m.attrs.href) ?? '', rel: 'noreferrer noopener' }, 0],
    },
    strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
    em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
    code: { inclusive: false, parseDOM: [{ tag: 'code' }], toDOM: () => ['code', 0] },
  },
});
const N = schema.nodes, M = schema.marks;

/** Text with marks, as editor nodes. */
export function toInline(source: string | Piece[]): Node[] {
  return (typeof source === 'string' ? readInline(source) : source).flatMap((p) => {
    const marks: Mark[] = [], href = p.href && safeHref(p.href);
    if (href && p.type !== 'page') marks.push(M.link.create({ href }));
    if (p.strong) marks.push(M.strong.create());
    if (p.em) marks.push(M.em.create());
    if (p.type === 'status') return [N.status.create({ label: p.label, colour: p.colour }, null, marks)];
    if (p.type === 'page') return [N.page.create({ title: p.title, label: p.label === p.title ? '' : p.label }, null, marks)];
    return p.text ? [schema.text(p.text, p.type === 'code' ? M.code.create().addToSet(marks) : marks)] : [];
  });
}
export function toPieces(node: Node): Piece[] {
  const out: Piece[] = [];
  node.forEach((n) => {
    const marks: Record<string, unknown> = {};
    for (const m of n.marks) if (m.type === M.link) marks.href = m.attrs.href; else if (m.type !== M.code) marks[m.type.name] = true;
    if (n.type === N.status) out.push({ ...marks, type: 'status', label: n.attrs.label, colour: n.attrs.colour });
    else if (n.type === N.page) out.push({ ...marks, type: 'page', title: n.attrs.title, label: n.attrs.label || n.attrs.title });
    else out.push({ ...marks, type: M.code.isInSet(n.marks) ? 'code' : 'text', text: n.text ?? '' });
  });
  return out;
}

function tableOf(rows: string[][], attrs?: object): Node {
  const wide = Math.max(1, widest(rows));
  const line = (r: string[], head: boolean) => (head ? N.head : N.row).create(null, Array.from({ length: wide }, (_, i) => (head ? N.title : N.cell).create(null, toInline(r[i] ?? ''))));
  return N.table.create(attrs, rows.map((r, i) => line(r, i === 0)));
}
function nodeOf(b: Block, attrs: object, lines: string[], over: Set<Block>): Node {
  const raw = () => N.raw.create({ ...attrs, text: lines.slice(b.from, b.to).join('\n') });
  if (over.has(b)) return raw();
  switch (b.type) {
    case 'heading': return N.heading.create({ ...attrs, level: b.level }, toInline(b.text));
    case 'quote': return N.quote.create({ ...attrs, kind: b.kind ?? null }, toInline(b.text));
    case 'bullets': case 'numbers': return N.list.create({ ...attrs, kind: b.type }, b.items.map((t) => N.item.create(null, toInline(t))));
    case 'checks': return N.list.create({ ...attrs, kind: 'checks' }, b.items.map((t) => N.item.create({ done: t.done }, toInline(t.text))));
    case 'code': return N.pre.create({ ...attrs, info: b.info }, b.text ? schema.text(b.text) : null);
    case 'table': return tableOf(b.rows, attrs);
    case 'chart': {
      const [kind = '', ...title] = b.heading.trim().split(/\s+/);
      return N.chart.create({ ...attrs, kind, title: title.join(' ') }, tableOf(b.rows.length ? b.rows : [['', '']]));
    }
    case 'details': return b.text === undefined
      ? N.details.create({ ...attrs, summary: b.summary }, b.blocks.length ? nodesOf(b.blocks, lines, b.from + 1, over) : N.paragraph.create())
      : raw();
    case 'diagram': return N.diagram.create({ ...attrs, title: b.title, text: b.text });
    case 'embed': return N.embed.create({ ...attrs, kind: b.kind, value: b.value.trim() });
    default: return N.paragraph.create(attrs, toInline(b.text));
  }
}
function nodesOf(blocks: Block[], lines: string[], from: number, over: Set<Block>): Node[] {
  return blocks.flatMap((b, i) => {
    const gap = b.from - (i ? blocks[i - 1].to : from);
    const src = b.closed === false ? null : lines.slice(b.from, b.to).join('\n');
    // Two blank lines or more are room to write in, as in a template.
    return gap > 1 && i ? [N.paragraph.create({ src: '' }), nodeOf(b, { src, gap: gap - 2 }, lines, over)] : [nodeOf(b, { src, gap }, lines, over)];
  });
}
/** Markdown as editor blocks. */
export function toNodes(markdown: string): Node[] {
  const lines = markdown.split('\n'), blocks = parse(markdown);
  return nodesOf(blocks, lines, 0, overLimit(blocks));
}
/** Blocks with nowhere to type after them. */
export const closedOff = (n: Node) => [N.table, N.chart, N.details, N.pre, N.diagram, N.embed, N.raw].includes(n.type);
export function toDoc(markdown: string): Node {
  const nodes = toNodes(markdown), last = nodes.at(-1);
  if (!last || closedOff(last) || /\n[ \t]*\n[ \t]*$/.test(markdown)) nodes.push(N.paragraph.create());
  return N.doc.create(null, nodes);
}

/** Compares what a reader would see. `src` and `gap` are only notes for writing. */
function same(a: Node, b: Node): boolean {
  if (a.type !== b.type || Object.keys(a.attrs).some((k) => k !== 'src' && k !== 'gap' && a.attrs[k] !== b.attrs[k])) return false;
  if (a.type === N.pre) return a.textContent === b.textContent;
  if (a.inlineContent) return Fragment.from(a.content).eq(b.content) || sameInline(toPieces(a), toPieces(b));
  // An expandable block always ends with a line to type on. Left empty, it is not a change.
  const count = (n: Node) => n.childCount - (n.type === N.details && n.childCount > 1 && n.lastChild!.type === N.paragraph && !n.lastChild!.content.size ? 1 : 0);
  if (count(a) !== count(b)) return false;
  for (let i = 0; i < count(a); i++) if (!same(a.child(i), b.child(i))) return false;
  return true;
}

const line = (value: string) => value.replace(/[\r\n]+/g, ' ').trim();
function cells(row: Node): string[] {
  const write = (plain?: boolean) => row.children.map((c) => writeInline(toPieces(c).map((p): Piece => {
    if (!plain) return p;
    // Labels and addresses have no escapes, so a backtick there takes another form.
    const bare = { ...p, href: p.href?.replaceAll('`', '%60') }, swap = (t: string) => t.replaceAll('`', '\u2019');
    return bare.type === 'status' ? { ...bare, label: swap(bare.label) } : bare.type === 'page' ? { ...bare, title: swap(bare.title), label: swap(bare.label) } : bare;
  }), true).replaceAll('|', '\\|').trim());
  const out = write(), again = split(`| ${out.join(' | ')} |`);
  return again.length === out.length && again.every((c, i) => c === out[i].replaceAll('\\|', '|')) ? out : write(true);
}
function writeTable(table: Node): string {
  const rows: string[][] = [];
  table.forEach((r) => { rows.push(cells(r)); });
  const wide = widest(rows), fill = wide * rows.length <= MAX_CELLS;
  const row = (r: string[]) => `| ${(fill ? Array.from({ length: wide }, (_, i) => r[i] ?? '') : r).join(' | ')} |`;
  // Headings made only of dashes would look like the line under the headings.
  return [row(rows[0]).replace(/^\| (?=[-:| ]+$)([^-]*)-/, '| $1\\-'), `|${'---|'.repeat(wide)}`, ...rows.slice(1).map(row)].join('\n');
}
/** Text that would start another kind of block gets a backslash in front. */
function guard(prefix: string, given: string, type: Block['type']): string {
  const out = prefix + given, [block, more] = parse(out);
  if (!given.trim() || (block?.type === type && !more && (type !== 'quote' || !!(block as { kind?: string }).kind === /^> \[!/.test(prefix)))) return out;
  return prefix + given.replace(/^(\s*)(\d*)/, '$1$2\\');
}
function fresh(n: Node, depth: number): string {
  const inside = () => writeInline(toPieces(n));
  switch (n.type) {
    case N.heading: return `${n.attrs.level === 3 ? '###' : '##'} ${inside().trim()}`;
    case N.quote: return guard(n.attrs.kind ? `> [!${n.attrs.kind.toUpperCase()}] ` : '> ', inside(), 'quote').trimEnd();
    case N.list: {
      const out: string[] = [];
      n.forEach((item, _, i) => {
        const words = writeInline(toPieces(item));
        out.push(n.attrs.kind === 'numbers' ? `${i + 1}. ${words}` : n.attrs.kind === 'checks' ? `- [${item.attrs.done ? 'x' : ' '}] ${words}` : guard('- ', words, 'bullets'));
      });
      return out.join('\n');
    }
    case N.pre: {
      const body = n.textContent, longest = Math.max(2, ...[...body.matchAll(/^`{3,}/gm)].map((m) => m[0].length)), fence = '`'.repeat(longest + 1);
      return `${fence}${line(n.attrs.info).replace(/^`+|^mermaid\b/, '')}\n${body}\n${fence}`;
    }
    case N.table: return writeTable(n);
    case N.chart: return `:::chart ${line(`${n.attrs.kind} ${n.attrs.title}`)}\n${writeTable(n.firstChild!)}\n:::`;
    case N.details: {
      const summary = line(n.attrs.summary) || 'More detail';
      // The reader stops at this depth, so the content follows its title instead.
      if (depth >= MAX_DEPTH) return `${writeInline([{ type: 'text', text: summary, strong: true }])}\n\n${join(n, depth)}`;
      return `:::details ${summary}\n${join(n, depth + 1)}\n:::`;
    }
    case N.diagram: {
      const body: string = n.attrs.text.replace(/\r/g, ''), longest = Math.max(2, ...[...body.matchAll(/^`{3,}/gm)].map((m) => m[0].length)), fence = '`'.repeat(longest + 1);
      return `${fence}mermaid${line(n.attrs.title) && ` ${line(n.attrs.title)}`}\n${body}\n${fence}`;
    }
    case N.embed: return `@[${n.attrs.kind}](${line(n.attrs.value) || ' '})`;
    case N.raw: return n.attrs.text;
    default: {
      let words = inside();
      // Code that needs three backticks would open a code block here, so its words stay as plain text.
      if (/^\s*`{3}/.test(words)) words = writeInline(toPieces(n).map((p) => (p.type === 'code' ? { ...p, type: 'text' } : p)), true);
      return words.trim() ? guard('', words, 'paragraph') : '';
    }
  }
}
/** Blocks never change in place, so one that was written before is not written again. */
const done = new WeakMap<Node, { out: string; kept: boolean; depth: number }>();
function writeBlock(n: Node, depth: number) {
  const known = done.get(n);
  if (known?.depth === depth) return known;
  const src: string | null = n.attrs.src;
  let kept = false;
  if (src !== null && !(depth && src.trim() === ':::')) {
    const [only, ...more] = src.trim() ? toNodes(src) : [N.paragraph.create()];
    kept = !more.length && same(only, n);
  }
  // Text nested too deeply to take apart keeps its own form.
  if (n.type === N.raw) kept = true;
  const result = { out: kept ? src ?? n.attrs.text : fresh(n, depth), kept, depth };
  done.set(n, result);
  return result;
}
/** Two blocks of these kinds would be read as one if no blank line stood between them. */
const FAMILY = [/^>/, /^\|/, /^- /, /^\d+\. /];
function join(parent: Node, depth: number): string {
  let out = '', before: { out: string; kept: boolean } | undefined;
  parent.forEach((n) => {
    const now = writeBlock(n, depth);
    if (!before) out = now.out;
    else {
      const last = before.out.slice(before.out.lastIndexOf('\n') + 1), merges = FAMILY.some((f) => f.test(last) && f.test(now.out));
      const roomy = merges || ((!before.kept || !now.kept) && !!before.out && !!now.out);
      out += '\n'.repeat(1 + Math.max(n.attrs.gap, roomy ? 1 : 0)) + now.out;
    }
    before = now;
  });
  return out;
}
export function write(doc: Node): string {
  const out = join(doc, 0);
  // Drops empty lines at the end. A pattern would take far longer on thousands of them.
  let end = out.length;
  for (let i = end; i > 0;) { const c = out[--i]; if (c === '\n') end = i; else if (c !== ' ' && c !== '\t') break; }
  return out.slice(0, end);
}
/** One block or cell on its own, for previews. */
export const writeNode = (n: Node): string => writeBlock(n, 0).out;
