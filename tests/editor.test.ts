import type { Node } from 'prosemirror-model';
import { AllSelection, EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { blocks, matching, templates } from '../src/web/blocks';
import { beside, insert, linkAt, place, removeHolder, tableEdits, turn } from '../src/web/commands';
import { schema, toDoc, toNodes, write } from '../src/web/doc';
import { readInline, wordsOf, writeInline, type Piece } from '../src/shared/inline';
import { pages } from './support/sample';

/** Repeatable random numbers, so a failure can be run again. */
const random = (seed: number) => (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const trim = (s: string) => s.replace(/(\n[ \t]*)+$/, '');
/** Every word, label and field on the page, in order. */
const seen = (doc: Node) => {
  let out = '';
  doc.descendants((n) => { out += n.isText ? n.text : n.type.name === 'details' ? n.attrs.summary : n.isLeaf ? JSON.stringify([n.attrs.label, n.attrs.text, n.attrs.value, n.attrs.title]) : ''; });
  return out.replace(/\s+/g, '');
};
/** The kinds of block, in order. Empty lines do not count. */
const outline = (doc: Node) => { const out: string[] = []; doc.descendants((n) => { if (n.isBlock && !(n.type.name === 'paragraph' && !n.content.size)) out.push(`${n.type.name}${n.attrs.level ?? n.attrs.kind ?? ''}`); }); return out.join(' '); };
/** The same page without any memory of its Markdown, as if someone had typed it all. */
const typed = (n: Node): Node => (n.isText ? n : n.type.create('src' in n.attrs ? { ...n.attrs, src: null } : n.attrs, n.children.map(typed), n.marks));

describe('text inside a block', () => {
  it('finds the same links as one pattern would, in any text', () => {
    const next = random(11), parts = ['[', ']', '](', ')', ' ', 'a', '\\', '\n', 'https://a.example/', '#b', '[c](#d)', 'x'.repeat(1999), '\u00a0'];
    const link = /\[((?:\\.|[^[\]\\])+)\]\(([^)\s]{1,2000})\)/y;
    let found = 0;
    for (let round = 0; round < 3000; round++) {
      const text = Array.from({ length: 1 + next(14) }, () => parts[next(parts.length)]).join(''), want: string[] = [];
      for (let i = 0; i < text.length;) {
        link.lastIndex = i;
        const m = text[i] === '[' ? link.exec(text) : null;
        if (m) want.push(m[2]);
        i += m ? m[0].length : text[i] === '\\' && /[!-/:-@[-`{-~]/.test(text[i + 1] ?? '') ? 2 : 1;
      }
      const have = readInline(text).flatMap((x) => ('href' in x && x.href !== undefined ? [x.href] : []));
      expect([text, [...new Set(have)]]).toEqual([text, [...new Set(want)]]);
      found += want.length;
    }
    expect(found).toBeGreaterThan(300);
  });

  it('reads a million opening marks of links quickly', () => {
    const start = performance.now();
    expect(readInline('[a]('.repeat(1_000_000))).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it.each([
    ['**a *b* c**', 'a |b|c', 'b,bi,b'], ['***x***', 'x', 'bi'], ['2*3*4', '2|3|4', ',i,'], ['a * b * c', 'a * b * c', ''], ['\\*no\\*', '*no*', ''], ['**Date:** x', 'Date:| x', 'b,'], ['`` a`b ``', 'a`b', ''],
  ])('reads %s', (source, words, marks) => {
    const found = readInline(source);
    expect(found.map((p) => ('text' in p ? p.text : '')).join('|').replace(/\s\|/g, ' |').replace(/\|\s/g, '|')).toBe(words.replace(/\|\s/g, '|'));
    expect(found.map((p) => `${p.strong ? 'b' : ''}${p.em ? 'i' : ''}`).join()).toBe(marks);
  });

  it.each(['*a ', '**a *', '`a``', '[[', '[a](', '{status:', 'a* ', '***a**b*', '\\'])('reads 100,000 times %j quickly', (part) => {
    const start = performance.now();
    readInline(part.repeat(100_000));
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it('never loses a word when it writes marks', () => {
    const r = random(7), pick = <T,>(from: T[]) => from[r(from.length)];
    for (let n = 0; n < 4000; n++) {
      const pieces: Piece[] = Array.from({ length: 1 + r(5) }, () => ({
        ...(r(3) === 0 && { strong: true as const }), ...(r(3) === 0 && { em: true as const }), ...(r(4) === 0 && { href: pick(['https://a.example/(x)', '#p-1', 'javascript:alert(1)']) }),
        ...pick<Piece>([{ type: 'text', text: pick(['word', ' a b ', '*', '[a](b)', '\\', '`', '{status:q}', '[[z]]', '**']) }, { type: 'code', text: pick(['x', 'a`b', '`', '[x']) }, { type: 'status', label: 'Go', colour: 'red' }, { type: 'page', title: 'T', label: 'L' }]),
      }));
      const out = writeInline(pieces);
      expect(wordsOf(out), out).toBe(pieces.map((p) => ('text' in p ? p.text : p.label)).join(''));
      expect(out).not.toContain('](javascript');
    }
  });
});

describe('pages in the visual editor', () => {
  it('writes every sample page, template and block back exactly', () => {
    for (const body of [...pages.map((p) => p.body), ...templates.map((t) => t.body), ...blocks.map((b) => b.before + b.sample + (b.after ?? ''))]) expect(write(toDoc(body))).toBe(trim(body));
  });

  it('writes the same blocks when nothing is remembered', () => {
    for (const body of [...pages.map((p) => p.body), ...blocks.map((b) => b.before + b.sample + (b.after ?? ''))]) {
      const doc = toDoc(body), again = toDoc(write(typed(doc)));
      expect([outline(again), seen(again)]).toEqual([outline(doc), seen(doc)]);
    }
  });

  it('keeps every word of broken and mixed Markdown', () => {
    const lines = ['', '', 'text **b** x', '## Head', '### Sub', '- a', '- [ ] t', '- [x] d', '1. n', '> q', '> [!TIP] t', '| a | b |', '|---|---|', '| c \\| `x|y` |', ':::', ':::details Sum', ':::chart bar T', '```', '````', '```mermaid Z', '```js', '@[video](V)', '@[api](GET /x)', '  lead', '# x', '- ', '{status:A|red} [[P|l]]', '\\# no', '|', '*a', '`'];
    const r = random(11);
    for (let n = 0; n < 2500; n++) {
      const body = Array.from({ length: 1 + r(14) }, () => lines[r(lines.length)]).join('\n'), doc = toDoc(body);
      doc.check();
      expect(seen(toDoc(write(doc))), body).toBe(seen(doc));
      const fresh = write(typed(doc));
      expect(seen(toDoc(fresh)), body).toBe(seen(doc));
      expect(write(toDoc(fresh)), body).toBe(fresh);
    }
  });

  it('changes only the block that was edited', () => {
    const body = '##  Odd   spacing \n\n*  star\n1) not a list\n\n|a|b|\n|:-|-:|\n|1|2|\n\nEdit me', doc = toDoc(body);
    expect(write(EditorState.create({ doc }).tr.insertText('!', doc.content.size - 1).doc)).toBe(`${body}!`);
  });

  it.each(['## no', '- no', '1. no', '> no', '| no', ':::', '```', '@[video](x)', '- [ ] no', ':::chart bar'])('keeps typed %j as plain text', (words) => {
    const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text(words)])]), again = toDoc(write(doc));
    expect([again.firstChild!.type.name, again.textContent]).toEqual(['paragraph', words]);
  });

  it('writes tables with pipes, and code that holds a fence', () => {
    expect(toDoc(write(typed(toDoc('| a \\| b | c |\n|---|---|\n| `x\\|y` | 2 |')))).textContent).toBe('a | bcx|y2');
    const code = schema.node('doc', null, [schema.node('pre', null, [schema.text('```\nin\n```')])]);
    expect(toDoc(write(code)).firstChild!.textContent).toBe('```\nin\n```');
  });
});

describe('limits and awkward text', () => {
  const quick = (work: () => unknown) => { const start = performance.now(); work(); return performance.now() - start; };

  it('keeps an uneven table as text instead of filling it up', () => {
    const body = `|${'a|'.repeat(1500)}\n${'|\n'.repeat(1500)}End`;
    let doc!: Node;
    expect(quick(() => { doc = toDoc(body); })).toBeLessThan(1000);
    expect(doc.firstChild!.type.name).toBe('raw');
    expect(write(doc)).toBe(body);
    // Many smaller ones share one limit.
    let cells = 0;
    toDoc(`|${'a|'.repeat(60)}\n${'|\n'.repeat(60)}\n`.repeat(200)).descendants((n) => { cells += n.type.name === 'cell' ? 1 : 0; });
    expect(cells).toBeLessThanOrEqual(20_000);
  });

  it('writes thousands of empty lines and marks quickly', () => {
    const lines = toDoc(`a${'\n'.repeat(60_000)}b${'\n'.repeat(60_000)}`);
    expect(quick(() => write(lines))).toBeLessThan(500);
    const marks = typed(toDoc('`a` *b* '.repeat(6000)));
    expect(quick(() => write(marks))).toBeLessThan(3000);
  });

  it('gives back every table, whatever the cells hold', () => {
    const r = random(5), parts = ['`', '``', '|', '\\', '*', '**', 'a', ' ', '5`', '[', ']', '{', 'x y', '\\|', '-'];
    for (let n = 0; n < 4000; n++) {
      const wide = 1 + r(4), text = () => Array.from({ length: r(5) }, () => parts[r(parts.length)]).join('').trim();
      const inline = () => { const words = text(); return words ? [schema.text(words, r(4) ? [] : [schema.marks.code.create()])] : []; };
      const row = (head: boolean) => schema.node(head ? 'head' : 'row', null, Array.from({ length: wide }, () => schema.node(head ? 'title' : 'cell', null, inline())));
      const table = schema.node('table', null, [row(true), row(false), row(false)]), out = write(schema.node('doc', null, [table])), again = toDoc(out).firstChild!;
      const all = (t: Node) => t.children.map((x) => x.children.map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
      expect(all(again), out).toEqual(all(table));
    }
  });

  it('keeps cells apart when a label, a link or an address holds a backtick', () => {
    const { status, page } = schema.nodes, link = schema.text('here', [schema.marks.link.create({ href: 'https://x.example/`a' })]);
    for (const odd of [status.create({ label: '5`', colour: 'red' }), page.create({ title: 'A`', label: '' }), page.create({ title: 'A', label: 'b`' }), link]) {
      const row = (kind: string, cell: string, words: Node[][]) => schema.node(kind, null, words.map((w) => schema.node(cell, null, w)));
      const table = schema.node('table', null, [row('head', 'title', [[], [], []]), row('row', 'cell', [[odd], [schema.text('6`')], [schema.text('z')]])]);
      const last = toDoc(write(schema.node('doc', null, [table]))).firstChild!.child(1);
      expect(last.children.map((c) => c.textContent).slice(1)).toEqual(['6`', 'z']);
      expect(last.firstChild!.childCount).toBe(1);
    }
  });

  it('keeps pipes and escapes in table rows readable', () => {
    const cells = (row: string) => toDoc(`${row}\n|---|`).firstChild!.firstChild!.children.map((c) => c.textContent);
    expect(cells('| `a|b` | c\\|d | e |')).toEqual(['a|b', 'c|d', 'e']);
    expect(cells('| 5\\` | 6\\` | x |')).toEqual(['5`', '6`', 'x']);
    expect(cells('| a |  |')).toEqual(['a', '']);
  });

  it('keeps the words of a line that starts with awkward code', () => {
    for (const words of ['a``b`c', '```', '`a``b```c']) {
      const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text(words, [schema.marks.code.create()]), schema.text(' end')])]);
      expect(toDoc(write(doc)).textContent).toBe(`${words} end`);
    }
  });

  it('shows every part of a page link', () => expect(wordsOf('[[a|b|hidden]]')).toBe('b|hidden'));

  it('does not rewrite an expandable block because of the empty line at its end', () => {
    const body = ':::details S\n| a |\n|---|\n:::\n\nx', doc = toDoc(body), box = doc.firstChild!;
    const longer = box.type.create(box.attrs, [...box.children, schema.node('paragraph')]);
    expect(write(doc.type.create(null, [longer, ...doc.children.slice(1)]))).toBe(body);
  });
});

describe('editing commands', () => {
  const at = (body: string, find: string, end = find) => {
    const doc = toDoc(body);
    let a = 0, b = 0;
    doc.descendants((n, pos) => { if (n.isText && n.text!.includes(find)) a ||= pos + n.text!.indexOf(find); if (n.isText && n.text!.includes(end)) b = pos + n.text!.indexOf(end) + end.length; });
    return EditorState.create({ doc, selection: TextSelection.create(doc, a, b) });
  };
  const after = (state: EditorState, command: (s: EditorState, d: (tr: typeof state.tr) => void) => boolean) => { let next = state; const did = command(state, (tr) => { next = state.apply(tr); }); return did ? write(next.doc) : false; };
  const list = (kind: string) => ({ type: schema.nodes.list, attrs: { kind } });

  it('turns lines into a list and back, and joins a list beside them', () => {
    expect(after(at('a\n\nb\n\nc', 'a', 'b'), turn(list('numbers')))).toBe('1. a\n2. b\n\nc');
    expect(after(at('1. a\n2. b\n3. c', 'b'), turn(list('numbers')))).toBe('1. a\n\nb\n\n1. c');
    expect(after(at('1. a\n2. b\n\nc', 'c'), turn(list('numbers')))).toBe('1. a\n2. b\n3. c');
    expect(after(at('- **a**', 'a'), turn({ type: schema.nodes.heading, attrs: { level: 3 } }))).toBe('### **a**');
  });

  it('changes a whole page that starts with a list', () => {
    const all = (body: string) => { const doc = toDoc(body); return EditorState.create({ doc, selection: new AllSelection(doc) }); };
    expect(after(all('- a\n- b\n\nText'), turn({ type: schema.nodes.quote, attrs: { kind: null } }))).toBe('> a\n\n> b\n\n> Text');
    expect(after(all('- a\n- b\n\nText'), turn({ type: schema.nodes.heading, attrs: { level: 2 } }))).toBe('## a\n\n## b\n\n## Text');
  });

  it('keeps the selected words when a label, a page link or bold is inserted', () => {
    const use = (name: string, from = 'waiting', to = from) => { const s = at('It is waiting now\n\nLast', from, to); return write(s.apply(insert(s, blocks.find((b) => b.name === name)!)).doc); };
    expect(use('Status')).toBe('It is {status:waiting|blue} now\n\nLast');
    expect(use('Page link')).toBe('It is [[waiting]] now\n\nLast');
    expect(use('Bold')).toBe('It is **waiting** now\n\nLast');
    expect(use('Status', 'waiting', 'Last')).toBe('It is waiting now\n\nLast{status:In progress|blue}');
  });

  it('puts a label after a drawing, a video or code instead of replacing it', () => {
    const status = blocks.find((b) => b.name === 'Status')!;
    const doc = toDoc('@[video](Tour)\n\nEnd'), chosen = EditorState.create({ doc, selection: NodeSelection.create(doc, 0) });
    expect(write(chosen.apply(insert(chosen, status)).doc)).toBe('@[video](Tour)\n\n{status:In progress|blue}\n\nEnd');
    const code = at('```js\nlet a\n```\n\nEnd', 'let a');
    expect(write(code.apply(insert(code, status)).doc)).toBe('```js\nlet a\n```\n\n{status:In progress|blue}\n\nEnd');
  });

  it('adds a label for any selection without failing or losing words', () => {
    const doc = toDoc('Para\n\n```\ncode\n```\n\n- one\n- two\n\n| a | b |\n|---|---|\n| c | d |\n\n@[video](V)\n\n> [!NOTE] note\n\nEnd'), spots: number[] = [];
    doc.descendants((n, p) => { if (n.isTextblock) spots.push(p + 1, p + 1 + n.content.size); });
    for (const name of ['Status', 'Page link', 'Bold']) {
      const block = blocks.find((b) => b.name === name)!;
      expect(block, name).toBeDefined();
      for (const a of spots) for (const b of spots.filter((x) => x >= a)) {
        const s = EditorState.create({ doc, selection: TextSelection.create(doc, a, b) }), next = s.apply(insert(s, block)).doc;
        next.check();
        if (!doc.resolve(a).sameParent(doc.resolve(b))) for (const word of ['Para', 'code', 'one', 'two', 'note', 'End']) expect(next.textContent, `${name} ${a} ${b}`).toContain(word);
      }
    }
  });

  it('puts the cursor after a new drawing, so typing does not replace it', () => {
    const s = at('Text', ''), next = s.apply(insert(s, blocks.find((b) => b.name === 'Diagram')!));
    expect(write(next.apply(next.tr.insertText('hello')).doc)).toMatch(/```\n\nhello$/);
  });

  it('puts an image instead of an empty line, or after the block that is there', () => {
    const line = `@[image](${'a'.repeat(32)} A cat)`, nodes = toNodes(line);
    expect(write(place(at('One\n\nTwo', 'One').tr, 2, nodes).doc)).toBe(`One\n\n${line}\n\nTwo`);
    const doc = toDoc('Para\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n:::details S\nIn\n:::\n\n');
    for (let pos = 0; pos <= doc.content.size; pos++) {
      const next = place(EditorState.create({ doc }).tr, pos, nodes).doc;
      next.check();
      const out = write(next);
      expect(out.split(line).length, `${pos}`).toBe(2);
      for (const word of ['Para', '- one\n- two', '| 1 | 2 |', 'In']) expect(out, `${pos}`).toContain(word);
      expect(seen(toDoc(out)), `${pos}`).toBe(seen(next.lastChild!.type.name === 'paragraph' ? next : toDoc(out)));
    }
  });

  it('adds and removes rows and columns, and always keeps a heading row', () => {
    const table = '| a | b |\n|---|---|\n| 1 | 2 |';
    expect(after(at(table, '1'), tableEdits.rowBelow)).toBe(`${table}\n|  |  |`);
    expect(after(at(table, '1'), tableEdits.columnRight)).toBe('| a |  | b |\n|---|---|---|\n| 1 |  | 2 |');
    expect(after(at(table, 'a'), tableEdits.deleteRow)).toBe('| 1 | 2 |\n|---|---|');
    expect(after(at(table, '2'), tableEdits.deleteColumn)).toBe('| a |\n|---|\n| 1 |');
    expect(after(at('| a |\n|---|', 'a'), tableEdits.deleteRow)).toBe(false);
    expect(after(at('| a |\n|---|', 'a'), tableEdits.deleteColumn)).toBe(false);
    expect(after(at(table, '1'), removeHolder)).toBe('');
  });

  it('inserts every block from the menu, in a line, a list, a table and an expandable block', () => {
    for (const block of blocks.filter((b) => !b.pick)) for (const body of ['Word', '- Word', '| Word | b |\n|---|---|', ':::details S\nWord\n:::']) {
      const next = EditorState.create({ doc: at(body, 'Word').doc }).apply(insert(at(body, 'Word'), block));
      next.doc.check();
      expect(seen(toDoc(write(next.doc))), `${block.name} in ${body}`).toBe(seen(next.doc));
    }
  });

  it('adds a line beside a block, and finds a link', () => {
    expect(after(at(':::details S\nin\n:::', 'in'), (s, d) => beside(1)(s, (tr) => d(tr.insertText('out'))))).toBe(':::details S\nin\n:::\n\nout');
    expect(linkAt(at('a [b **c**](https://x.example) d', 'b'))?.href).toBe('https://x.example');
    expect(linkAt(at('a [b](https://x.example) d', ' d', ' d'))?.href).not.toBe('');
  });

  it('puts names that start with the typed letters first', () => expect(matching('ta')[0].name).toBe('Table'));
});
