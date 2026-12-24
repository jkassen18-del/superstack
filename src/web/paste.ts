import { Fragment, Slice, type Mark, type Node } from 'prosemirror-model';
import { schema, tableOf, toNodes } from './doc';
import { safeHref } from './inline';

/**
 * Turns copied web content into editor blocks. It reads an inert document and builds new blocks from an allow-list,
 * so markup, scripts, styles, images and unsafe links are never carried over.
 */
const N = schema.nodes, M = schema.marks;
const SKIP = /^(SCRIPT|STYLE|TEMPLATE|HEAD|META|LINK|TITLE|NOSCRIPT|SVG|MATH|IFRAME|OBJECT|EMBED|IMG|PICTURE|VIDEO|AUDIO|CANVAS|INPUT|TEXTAREA|SELECT|BUTTON)$/i;
const BLOCK = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|NAV|FIGURE|FIGCAPTION|ADDRESS|DL|DT|DD|H[1-6]|UL|OL|LI|PRE|TABLE|BLOCKQUOTE|HR|FORM|FIELDSET|DETAILS|SUMMARY)$/;

function marksOf(el: HTMLElement, marks: readonly Mark[]): readonly Mark[] {
  let next = marks;
  const weight = el.style.fontWeight, plain = /^(normal|[1-4]00)$/.test(weight);
  // Google Docs wraps everything in a <b> of normal weight.
  if ((/^(B|STRONG)$/.test(el.tagName) && !plain) || /^(bold|[6-9]00)$/.test(weight)) next = M.strong.create().addToSet(next);
  if (/^(I|EM)$/.test(el.tagName) || el.style.fontStyle === 'italic') next = M.em.create().addToSet(next);
  if (/^(CODE|KBD|SAMP|TT)$/.test(el.tagName)) next = M.code.create().addToSet(next);
  const href = el.tagName === 'A' && safeHref(el.getAttribute('href')?.trim() ?? '');
  if (href) next = M.link.create({ href }).addToSet(next);
  return next;
}
/** Collapses spaces as a browser would, also across neighbours. */
function tidy(nodes: Node[]): Node[] {
  const out: Node[] = [];
  let space = true;
  for (const n of nodes) {
    let text = n.text!.replace(/[\s\u00a0]+/g, ' ');
    if (space) text = text.trimStart();
    if (!text) continue;
    space = text.endsWith(' ');
    out.push(schema.text(text, n.marks));
  }
  const last = out.pop();
  if (last?.text!.trimEnd()) out.push(schema.text(last.text!.trimEnd(), last.marks));
  return out;
}
/** All the text in an element as one line. */
function flat(el: ParentNode, marks: readonly Mark[] = [], skip?: RegExp): Node[] {
  const found: Node[] = [];
  const walk = (at: ParentNode, on: readonly Mark[]) => at.childNodes.forEach((n) => {
    if (n.nodeType === 3) { if (n.nodeValue) found.push(schema.text(n.nodeValue, on)); return; }
    const child = n as HTMLElement;
    if (n.nodeType !== 1 || SKIP.test(child.tagName) || skip?.test(child.tagName) || /mso-list:\s*ignore/i.test(child.getAttribute('style') ?? '')) return;
    if (child.tagName === 'BR' || BLOCK.test(child.tagName)) found.push(schema.text(' '));
    walk(child, marksOf(child, on));
    if (BLOCK.test(child.tagName)) found.push(schema.text(' '));
  });
  walk(el, marks);
  return tidy(found);
}
function items(list: HTMLElement): Node[] {
  return [...list.children].flatMap((el) => {
    if (/^(UL|OL)$/.test(el.tagName)) return items(el as HTMLElement);
    if (el.tagName !== 'LI') return [];
    const box = el.querySelector<HTMLInputElement>('input[type=checkbox]'), mine = box && box.closest('li') === el;
    const inside = [...el.querySelectorAll<HTMLElement>('ul,ol')].filter((x) => x.parentElement!.closest('li') === el);
    const own = N.item.create({ done: mine ? box.hasAttribute('checked') : false }, flat(el, [], /^(UL|OL)$/));
    return [...(own.childCount || !inside.length ? [own] : []), ...inside.flatMap(items)];
  });
}
export function fromHtml(html: string): Node[] {
  const page = new DOMParser().parseFromString(html, 'text/html'), out: Node[] = [];
  let line: Node[] = [];
  const flush = (make = (c: Node[]) => N.paragraph.create(null, c)) => { const c = tidy(line); line = []; if (c.length) out.push(make(c)); };
  const list = (kind: string, found: Node[]) => {
    const last = out.at(-1);
    if (last?.type === N.list && last.attrs.kind === kind) out[out.length - 1] = last.copy(last.content.append(Fragment.from(found)));
    else out.push(N.list.create({ kind }, found));
  };
  const walk = (at: ParentNode, marks: readonly Mark[]) => at.childNodes.forEach((n) => {
    if (n.nodeType === 3) { if (n.nodeValue) line.push(schema.text(n.nodeValue, marks)); return; }
    const el = n as HTMLElement, tag = el.tagName;
    if (n.nodeType !== 1 || SKIP.test(tag)) return;
    if (tag === 'BR') return flush();
    if (!BLOCK.test(tag)) return walk(el, marksOf(el, marks));
    flush();
    if (/^H[1-6]$/.test(tag)) { const c = flat(el); if (c.length) out.push(N.heading.create({ level: tag < 'H3' ? 2 : 3 }, c)); }
    else if (tag === 'UL' || tag === 'OL') { const c = items(el); if (c.length) list(el.querySelector('input[type=checkbox]') ? 'checks' : tag === 'OL' ? 'numbers' : 'bullets', c); }
    else if (/MsoListParagraph/.test(el.className)) { const c = flat(el); if (c.length) list(/^\s*\w+[.)]/.test(el.textContent ?? '') ? 'numbers' : 'bullets', [N.item.create(null, c)]); }
    else if (tag === 'BLOCKQUOTE') { const c = flat(el); if (c.length) out.push(N.quote.create(null, c)); }
    else if (tag === 'PRE') { const t = (el.textContent ?? '').replace(/\r/g, '').replace(/\n$/, ''); if (t) out.push(N.pre.create(null, schema.text(t))); }
    else if (tag === 'TABLE') {
      const rows = [...(el as HTMLTableElement).rows].filter((r) => r.closest('table') === el).map((r) => [...r.cells].map((c) => flat(c)));
      const wide = Math.max(0, ...rows.map((r) => r.length));
      // A table of one cell is only layout.
      if (wide < 2) return walk(el, marks), flush();
      out.push(tableOf([]).type.create(null, rows.map((r, i) => (i ? N.row : N.head).create(null, Array.from({ length: wide }, (_, c) => (i ? N.cell : N.title).create(null, r[c] ?? []))))));
    } else { walk(el, marksOf(el, marks)); flush(); }
  });
  walk(page.body, []);
  flush();
  return out;
}

/** Copied content, shaped for the place it goes to. */
export function sliceFor(target: Node, nodes: Node[]): Slice {
  if (!nodes.length) return Slice.empty;
  const texts: Node[] = [];
  Fragment.from(nodes).descendants((n) => { if (n.isTextblock) texts.push(n); return !n.isTextblock; });
  const oneLine = () => Fragment.from(texts.flatMap((n, i) => [...(i ? [schema.text(' ')] : []), ...(n.type === N.pre ? (n.textContent ? [schema.text(n.textContent.replace(/\s+/g, ' '))] : []) : n.children)]));
  if (target.type === N.item && nodes.length > 1 || target.type === N.item && nodes[0].type === N.list) return new Slice(Fragment.from(N.list.create(null, texts.map((n) => (n.type === N.item ? n : N.item.create(null, n.type === N.pre ? schema.text(n.textContent || ' ') : n.content))))), 2, 2);
  if (target.type === N.title || target.type === N.cell || (nodes.length === 1 && nodes[0].type === N.paragraph)) return new Slice(oneLine(), 0, 0);
  return new Slice(Fragment.from(nodes), nodes[0].type === N.paragraph ? 1 : 0, nodes.at(-1)!.type === N.paragraph ? 1 : 0);
}
/** Plain text is read as Markdown. */
export const fromText = (text: string) => toNodes(text.replace(/\r\n?/g, '\n')).map((n) => n.type.create({ ...n.attrs, gap: 1 }, n.content));
