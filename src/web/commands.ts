import { baseKeymap, chainCommands } from 'prosemirror-commands';
import { InputRule } from 'prosemirror-inputrules';
import type { Fragment, MarkType, Node, NodeType, ResolvedPos } from 'prosemirror-model';
import { NodeSelection, TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state';
import type { Block } from './blocks';
import { closedOff, schema, toNodes } from './doc';

const N = schema.nodes, M = schema.marks;
/** A kind of text block. For a list, `type` is the list and each item is one entry. */
export interface Kind { type: NodeType; attrs?: Record<string, unknown> }
export const TEXT: Kind = { type: N.paragraph };
const FLAT = [N.paragraph, N.heading, N.quote, N.list];
const is = (node: Node, kind: Kind) => node.type === kind.type && Object.entries(kind.attrs ?? {}).every(([k, v]) => node.attrs[k] === v);

/** The page or expandable block that holds the selection, and its first and last child inside the selection. */
function around($from: ResolvedPos, $to = $from) {
  let depth = $from.sharedDepth($to.pos);
  while (depth && $from.node(depth).type !== N.details) depth--;
  const box = $from.node(depth), first = $from.index(depth), last = Math.min(box.childCount - 1, $to.index(depth));
  return { depth, box, first, last, start: $from.posAtIndex(first, depth), end: $from.posAtIndex(last + 1, depth) };
}
export const kindAt = (state: EditorState) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if (FLAT.includes($from.node(d).type)) return $from.node(d);
  return null;
};

/** Changes the selected lines into another kind. Text and marks stay. Used twice, it goes back to plain text. */
export const turn = (to: Kind, toggle = true): Command => (state, dispatch) => {
  const { $from, $to, from, to: end } = state.selection;
  let { box, first, last, start, end: stop } = around($from, $to);
  for (let i = first; i <= last; i++) if (!FLAT.includes(box.child(i).type)) return false;
  if (state.selection instanceof NodeSelection && state.selection.node.isBlock) return false;
  // A list next to this one of the same kind becomes part of it, so numbers carry on.
  const near = (i: number) => to.type === N.list && i >= 0 && i < box.childCount && is(box.child(i), to);
  if (near(first - 1)) start -= box.child(--first).nodeSize;
  if (near(last + 1)) stop += box.child(++last).nodeSize;
  const entries: { content: Fragment; node: Node; at: number; done: boolean; chosen: boolean }[] = [];
  let pos = start;
  for (let i = first; i <= last; i++) {
    const node = box.child(i);
    const add = (n: Node, at: number) => entries.push({ content: n.content, node, at: at + 1, done: !!n.attrs.done, chosen: from <= at + n.nodeSize - 1 && end >= at + 1 });
    if (node.type === N.list) node.forEach((item, offset) => add(item, pos + 1 + offset)); else add(node, pos);
    pos += node.nodeSize;
  }
  const chosen = entries.filter((e) => e.chosen);
  if (!chosen.length) return false;
  const target = toggle && chosen.every((e) => is(e.node, to)) ? TEXT : to;
  const nodes: Node[] = [], places = new Map<number, number>();
  let at = start;
  for (const e of entries) {
    const kind: Kind = e.chosen ? target : { type: e.node.type, attrs: e.node.attrs }, before = nodes.at(-1);
    if (kind.type === N.list) {
      const item = N.item.create({ done: e.done && kind.attrs!.kind === 'checks' }, e.content);
      if (before?.type === N.list && before.attrs.kind === kind.attrs!.kind) { nodes[nodes.length - 1] = before.copy(before.content.addToEnd(item)); at--; } else { nodes.push(N.list.create({ kind: kind.attrs!.kind }, item)); at++; }
      places.set(e.at, at + 1);
      at += item.nodeSize + 1;
    } else {
      nodes.push(kind.type.create({ ...kind.attrs, ...(e.chosen && { src: null }) }, e.content));
      places.set(e.at, at + 1);
      at += e.content.size + 2;
    }
  }
  if (dispatch) {
    const tr = state.tr.replaceWith(start, stop, nodes);
    const move = (p: number) => { const e = entries.filter((x) => x.at <= p).at(-1) ?? entries[0]; return places.get(e.at)! + Math.max(0, Math.min(p - e.at, e.content.size)); };
    dispatch(tr.setSelection(TextSelection.between(tr.doc.resolve(move(from)), tr.doc.resolve(move(end)))).scrollIntoView());
  }
  return true;
};

const cursor = (state: EditorState) => (state.selection instanceof TextSelection ? state.selection.$cursor : null);
/** Enter on an empty line of a list, heading or quote ends it. */
const leave: Command = (state, dispatch) => {
  const at = cursor(state);
  return !!at && !at.parent.content.size && [N.item, N.heading, N.quote].includes(at.parent.type) && turn(TEXT, false)(state, dispatch);
};
/** Backspace at the start first removes the kind, then joins the line above. */
const back: Command = (state, dispatch) => {
  const at = cursor(state);
  if (!at || at.parentOffset) return false;
  if ([N.item, N.heading, N.quote].includes(at.parent.type)) return turn(TEXT, false)(state, dispatch);
  const before = at.parent.type === N.paragraph && at.index(-1) > 0 ? at.node(-1).child(at.index(-1) - 1) : null;
  if (before?.type !== N.list) return false;
  if (dispatch) {
    const start = at.before(), tr = state.tr.delete(start, at.after()).insert(start - 2, at.parent.content);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, start - 2)).scrollIntoView());
  }
  return true;
};

export interface Spot { table: Node; start: number; row: number; column: number }
export function tableAt(state: EditorState): Spot | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === N.table) return $from.depth > d + 1 ? { table: $from.node(d), start: $from.start(d), row: $from.index(d), column: $from.index(d + 1) } : null;
  return null;
}
function cellPos({ table, start }: Spot, row: number, column: number) {
  let pos = start;
  for (let r = 0; r < row; r++) pos += table.child(r).nodeSize;
  pos++;
  for (let c = 0; c < Math.min(column, table.child(row).childCount); c++) pos += table.child(row).child(c).nodeSize;
  return pos;
}
const into = (tr: Transaction, pos: number) => tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)))).scrollIntoView();
const emptyRow = (table: Node) => N.row.create(null, table.firstChild!.children.map(() => N.cell.create()));
const cell = (by: number): Command => (state, dispatch) => {
  const spot = tableAt(state);
  if (!spot) return false;
  const wide = spot.table.child(spot.row).childCount, n = spot.column + by, row = spot.row + (n < 0 ? -1 : n >= wide ? 1 : 0);
  // At the ends, Tab moves on through the page, so the keyboard is never caught in a table.
  if (row < 0 || row >= spot.table.childCount) return false;
  const pos = cellPos(spot, row, n < 0 ? spot.table.child(row).childCount - 1 : n >= wide ? 0 : n);
  if (dispatch) { const inside = state.doc.nodeAt(pos)!; dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos + 1, pos + 1 + inside.content.size)).scrollIntoView()); }
  return true;
};
const down: Command = (state, dispatch) => {
  const spot = tableAt(state);
  if (!spot) return false;
  if (spot.row < spot.table.childCount - 1) { dispatch?.(into(state.tr, cellPos(spot, spot.row + 1, Math.min(spot.column, spot.table.child(spot.row + 1).childCount - 1)) + 1)); return true; }
  if (!spot.table.child(spot.row).textContent && spot.row > 0) return beside(1)(state, dispatch);
  return tableEdits.rowBelow(state, dispatch);
};
export const tableEdits = {
  rowBelow: ((state, dispatch) => {
    const spot = tableAt(state);
    if (!spot) return false;
    const pos = cellPos(spot, spot.row, 0) - 1 + spot.table.child(spot.row).nodeSize;
    if (dispatch) dispatch(into(state.tr.insert(pos, emptyRow(spot.table)), pos + 2));
    return true;
  }) as Command,
  columnRight: ((state, dispatch) => {
    const spot = tableAt(state);
    if (!spot) return false;
    const tr = state.tr;
    for (let r = spot.table.childCount - 1; r >= 0; r--) tr.insert(cellPos(spot, r, spot.column + 1), (r ? N.cell : N.title).create());
    dispatch?.(into(tr, cellPos({ ...spot, table: tr.doc.nodeAt(spot.start - 1)! }, spot.row, spot.column + 1) + 1));
    return true;
  }) as Command,
  deleteRow: ((state, dispatch) => {
    const spot = tableAt(state);
    if (!spot || spot.table.childCount < 2) return false;
    const pos = cellPos(spot, spot.row, 0) - 1, row = spot.table.child(spot.row), next = spot.table.maybeChild(1);
    // The first row holds the headings, so the next row takes its place.
    const tr = spot.row ? state.tr.delete(pos, pos + row.nodeSize) : state.tr.replaceWith(pos, pos + row.nodeSize + next!.nodeSize, N.head.create(null, next!.children.map((c) => N.title.create(null, c.content))));
    dispatch?.(into(tr, Math.min(pos, tr.doc.content.size) + 2));
    return true;
  }) as Command,
  deleteColumn: ((state, dispatch) => {
    const spot = tableAt(state);
    if (!spot || spot.table.child(spot.row).childCount < 2 || spot.table.children.some((r) => r.childCount < 2)) return false;
    const tr = state.tr;
    for (let r = spot.table.childCount - 1; r >= 0; r--) {
      const found = spot.table.child(r).maybeChild(spot.column), pos = cellPos(spot, r, spot.column);
      if (found) tr.delete(pos, pos + found.nodeSize);
    }
    dispatch?.(into(tr, cellPos(spot, 0, 0) + 1));
    return true;
  }) as Command,
};

/** Adds an empty line before (-1) or after (1) the block that holds the selection. */
export const beside = (side: 1 | -1): Command => (state, dispatch) => {
  const { $from } = state.selection;
  let depth = $from.depth ? 1 : 0;
  for (let d = $from.depth; d > 0; d--) if (closedOff($from.node(d))) { depth = d; if ($from.node(d - 1).type !== N.chart) break; }
  const pos = depth ? (side > 0 ? $from.after(depth) : $from.before(depth)) : side > 0 ? state.selection.to : state.selection.from;
  dispatch?.(into(state.tr.insert(pos, N.paragraph.create()), pos + 1));
  return true;
};
/** The place after the list or table that holds the selection, for blocks that cannot go inside. */
export function outside(state: EditorState): number {
  const { $to } = state.selection;
  for (let d = $to.depth; d > 0; d--) if ([N.list, N.table].includes($to.node(d).type)) return $to.after($to.node(d - 1).type === N.chart ? d - 1 : d);
  return $to.pos;
}
/** The block with its own controls that holds the selection, such as a table or a chart. */
export function holder(state: EditorState): { node: Node; pos: number } | null {
  const { $from } = state.selection;
  if (state.selection instanceof NodeSelection && closedOff(state.selection.node)) return { node: state.selection.node, pos: state.selection.from };
  for (let d = $from.depth; d > 0; d--) if (closedOff($from.node(d)) && $from.node(d - 1).type !== N.chart) return { node: $from.node(d), pos: $from.before(d) };
  return null;
}
export const removeHolder: Command = (state, dispatch) => {
  const found = holder(state);
  if (!found) return false;
  const tr = state.tr.delete(found.pos, found.pos + found.node.nodeSize);
  dispatch?.(into(tr, found.pos));
  return true;
};

/** Puts blocks at a place: instead of an empty line, or after the block that is there. */
export function place(tr: Transaction, pos: number, nodes: readonly Node[]): Transaction {
  const { box, first, start, end } = around(tr.doc.resolve(pos)), here = first < box.childCount ? box.child(first) : undefined;
  const blank = here?.type === N.paragraph && !here.content.size, own = nodes.map((n) => n.type.create({ ...n.attrs, src: null, gap: 1 }, n.content));
  return blank ? tr.replaceWith(start, end, own) : tr.insert(here ? end : pos, own);
}

/** Inserts a block from the menu. `from` is where the typed `/` starts. */
export function insert(state: EditorState, block: Block, from?: number): Transaction {
  const tr = state.tr;
  if (from !== undefined) tr.delete(from, state.selection.to);
  const nodes = toNodes(block.before + block.sample + (block.after ?? '')).map((n) => n.type.create({ ...n.attrs, gap: 1 }, n.content)), node = nodes[0];
  if (node.type === N.paragraph) {
    const { $from, $to, empty } = tr.selection, only = node.firstChild!;
    if (closedOff($from.parent) || (!only.isText && closedOff($to.parent)) || (tr.selection instanceof NodeSelection && closedOff(tr.selection.node))) {
      // Code and drawings hold no labels or marks, so the new one starts a line after them.
      if (from !== undefined && empty) return tr.insertText(block.sample);
      let deep = $to.depth;
      while (deep > 1 && !$to.node(deep - 1).canReplaceWith($to.indexAfter(deep - 1), $to.indexAfter(deep - 1), N.paragraph)) deep--;
      const after = tr.selection instanceof NodeSelection ? tr.selection.to : $to.after(deep);
      tr.insert(after, N.paragraph.create(null, node.content));
      return tr.setSelection(only.isText ? TextSelection.create(tr.doc, after + 1, after + 1 + only.nodeSize) : NodeSelection.create(tr.doc, after + 1)).scrollIntoView();
    }
    if (!empty && from === undefined) {
      if (only.isText && $from.parent.inlineContent) return tr.addMark($from.pos, $to.pos, only.marks[0]).scrollIntoView();
      const words = $from.sameParent($to) && $from.parent.inlineContent ? tr.doc.textBetween($from.pos, $to.pos, ' ', (n) => n.attrs.label || n.attrs.title || '').trim() : '';
      if (words) {
        // The chosen words become the label, so they are not lost.
        tr.replaceWith($from.pos, $to.pos, only.type.create(only.type === N.page ? { title: words } : { ...only.attrs, label: words }));
        return tr.setSelection(NodeSelection.create(tr.doc, $from.pos)).scrollIntoView();
      }
      if ($to.parent.inlineContent) tr.setSelection(TextSelection.create(tr.doc, $to.pos));
      else return tr;
    }
    const at = tr.selection.from;
    tr.replaceWith(at, tr.selection.to, node.content);
    return tr.setSelection(only.isText ? TextSelection.create(tr.doc, at, at + only.nodeSize) : NodeSelection.create(tr.doc, at)).setStoredMarks([]).scrollIntoView();
  }
  if (FLAT.includes(node.type)) {
    const { type, attrs } = node, kind: Kind = { type, attrs: type === N.heading ? { level: attrs.level } : { kind: attrs.kind } };
    let turned = false;
    turn(kind, from === undefined)(state.apply(tr), (made) => { turned = true; made.steps.forEach((s) => tr.step(s)); tr.setSelection(TextSelection.create(tr.doc, made.selection.from, made.selection.to)); });
    if (turned) return tr.scrollIntoView();
  }
  const { box, first, start, end } = around(tr.selection.$from), here = box.child(first), blank = here.type === N.paragraph && !here.content.size;
  const pos = blank ? start : end;
  if (blank) tr.replaceWith(start, end, node); else tr.insert(end, node);
  let hit = -1;
  node.descendants((n, p) => { if (hit < 0 && n.isText && n.text === block.sample) hit = pos + 1 + p; });
  if (hit >= 0) tr.setSelection(TextSelection.create(tr.doc, hit, hit + block.sample.length));
  else if (node.isAtom) {
    // The cursor goes to the line after it, so the next words do not replace it.
    const after = pos + node.nodeSize;
    if (tr.doc.resolve(after).nodeAfter?.type !== N.paragraph) tr.insert(after, N.paragraph.create());
    tr.setSelection(TextSelection.create(tr.doc, after + 1));
  }
  else tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
  return tr.scrollIntoView();
}

/** The link around the cursor, or the first one in the selection. */
export function linkAt(state: EditorState): { from: number; to: number; href: string } | null {
  const { $from, from, to } = state.selection;
  if (!$from.parent.inlineContent) return null;
  let found: { from: number; to: number; href: string } | null = null, pos = $from.start(), open = false;
  for (const n of $from.parent.children) {
    const mark = M.link.isInSet(n.marks), end = pos + n.nodeSize;
    if (mark && open && found!.href === mark.attrs.href) found!.to = end;
    else if (found && found.to >= from) break;
    else if (mark) { found = { from: pos, to: end, href: mark.attrs.href }; }
    open = !!mark && found?.to === end;
    pos = end;
  }
  return found && found.from <= to && found.to >= from ? found : null;
}

const inParagraph = (state: EditorState, from: number) => state.doc.resolve(from).parent.type === N.paragraph;
const starts = (pattern: RegExp, kind: Kind, done?: boolean) => new InputRule(pattern, (state, _, from, to) => {
  if (!inParagraph(state, from)) return null;
  const tr = state.tr.delete(from, to);
  let ok = false;
  turn(kind, false)(state.apply(tr), (made) => { ok = true; made.steps.forEach((s) => tr.step(s)); tr.setSelection(TextSelection.create(tr.doc, made.selection.from)); });
  if (ok && done) tr.setNodeAttribute(tr.selection.$from.before(), 'done', true);
  return ok ? tr : null;
});
const wraps = (pattern: RegExp, mark: MarkType) => new InputRule(pattern, (state, hit, from, to) => {
  const text = hit[3], start = from + hit[1].length;
  if (state.doc.rangeHasMark(start, to, M.code)) return null;
  const tr = state.tr.delete(start, to), inside = state.doc.slice(start + hit[2].length, start + hit[2].length + text.length);
  tr.insert(start, inside.content).addMark(start, start + inside.size, mark.create());
  return tr.removeStoredMark(mark);
}, { inCodeMark: false });
/** Markdown habits keep working while typing. */
export const rules = [
  starts(/^## $/, { type: N.heading, attrs: { level: 2 } }), starts(/^# $/, { type: N.heading, attrs: { level: 2 } }), starts(/^### $/, { type: N.heading, attrs: { level: 3 } }),
  starts(/^[-*] $/, { type: N.list, attrs: { kind: 'bullets' } }), starts(/^1[.)] $/, { type: N.list, attrs: { kind: 'numbers' } }),
  starts(/^\[ ?\] $/, { type: N.list, attrs: { kind: 'checks' } }), starts(/^\[x\] $/, { type: N.list, attrs: { kind: 'checks' } }, true),
  starts(/^> $/, { type: N.quote, attrs: { kind: null } }),
  new InputRule(/^\[ ?\] $/, (state, _, from, to) => { const at = state.doc.resolve(from), list = at.node(-1); return list?.type === N.list && list.attrs.kind === 'bullets' && list.childCount === 1 ? state.tr.setNodeAttribute(at.before(-1), 'kind', 'checks').delete(from, to) : null; }),
  new InputRule(/^```$/, (state, _, from, to) => (inParagraph(state, from) ? state.tr.delete(from, to).setBlockType(from, from, N.pre) : null)),
  wraps(/(^|[^*])(?=(\*\*))\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, M.strong), wraps(/(^|[^*])(?=(\*))\*([^*\s](?:[^*]*[^*\s])?)\*$/, M.em), wraps(/(^|[^`])(?=(`))`([^`]+)`$/, M.code),
];
export const keys: Record<string, Command> = {
  Enter: chainCommands(down, leave), 'Shift-Enter': chainCommands(down, leave, baseKeymap.Enter), Backspace: back, 'Mod-Enter': beside(1), Tab: cell(1), 'Shift-Tab': cell(-1),
};
