// @vitest-environment jsdom
import { DOMParser as Reader, type Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { schema, toDoc, write } from '../src/web/doc';
import { Fragment, Slice } from 'prosemirror-model';
import { cleaned, fromHtml, fromText, plainOf, rebuilt, sliceFor, tooBig } from '../src/web/paste';

const pasted = (html: string) => { const found = fromHtml(html); return found.length ? write(schema.node('doc', null, found)) : ''; };

describe('pasting', () => {
  it.each([
    ['Google Docs', '<b style="font-weight:normal"><p><span style="font-weight:700">Bold</span> text</p></b>', '**Bold** text'],
    ['Word lists', '<p class="MsoListParagraph"><span style="mso-list:Ignore">1.</span>One</p><p class="MsoListParagraph"><span style="mso-list:Ignore">2.</span>Two</p>', '1. One\n2. Two'],
    ['nested lists', '<ul><li><p>a</p><ul><li>b</li></ul></li><li>c</li></ul>', '- a\n- b\n- c'],
    ['task lists', '<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> not</li></ul>', '- [x] done\n- [ ] not'],
    ['tables', '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td><p>1</p></td></tr></tbody></table>', '| A | B |\n|---|---|\n| 1 |  |'],
    ['line breaks', 'one<br>two', 'one\n\ntwo'],
    ['code', '<pre>a\n  b</pre>', '```\na\n  b\n```'],
  ])('reads %s', (_, html, markdown) => expect(pasted(html)).toBe(markdown));

  it('brings in no script, style, image, frame, form or unsafe link', () => {
    const html = '<style>p{}</style><p onclick="x()" style="color:red">a<img src=x onerror=x()><svg onload=x()><text>s</text></svg></p><script>x()</script><iframe src=x></iframe><a href="javascript:x()">b</a><a href=" JaVaScRiPt:x()">c</a><a href="data:text/html,x">d</a><a href="//e.example">e</a><form action=x><button>f</button></form>';
    expect(pasted(html)).toBe('a\n\nbcde');
  });

  it('keeps a forged copy of editor content inside the allow-list', () => {
    const page = new DOMParser().parseFromString('<p><a href="javascript:x()">j</a><span data-status="s" data-color="url(x)">s</span></p><aside data-kind="evil">q</aside><div data-embed="frame" data-value="v"></div>', 'text/html');
    const doc = Reader.fromSchema(schema).parse(page.body), found: Node[] = [];
    doc.descendants((n) => { found.push(n); });
    expect(found.some((n) => n.marks.length)).toBe(false);
    expect(found.find((n) => n.type.name === 'status')!.attrs.colour).toBe('grey');
    expect(found.find((n) => n.type.name === 'embed')!.attrs.kind).toBe('video');
    expect(found.some((n) => n.type.name === 'quote')).toBe(false);
  });

  it('leaves unsafe links out while reading, not only while writing', () => {
    const links: string[] = [];
    fromHtml('<p><a href="javascript:x()">a</a><a href="http://x.example">b</a><a href="https://x.example">c</a></p>').forEach((n) => n.descendants((x) => { x.marks.forEach((m) => links.push(m.attrs.href)); }));
    expect(links).toEqual(['https://x.example']);
  });

  it('turns a huge uneven table into lines', () => {
    const start = performance.now(), found = fromHtml(`<table><tr>${'<td>a</td>'.repeat(1000)}</tr>${'<tr><td>b</td></tr>'.repeat(1000)}</table>`);
    expect(found.every((n) => n.type.name === 'paragraph')).toBe(true);
    expect(found.length).toBe(1001);
    expect(performance.now() - start).toBeLessThan(4000);
  });

  it('builds copied blocks again, without hidden notes or odd values', () => {
    const bad = schema.node('list', { src: '- [[Secret|a|hidden]]', gap: 3e8, kind: 5 }, [schema.node('item', { done: 'yes' }, [schema.text('a')])]);
    const chart = schema.node('chart', { kind: { x: 1 }, title: 'a\nb', src: 5 }, [schema.node('table', { src: 5 }, [schema.node('head', null, [schema.node('title')])])]);
    const [list, drawn] = rebuilt(schema.node('doc', null, [bad, chart]).content).content;
    expect(list.attrs).toEqual({ src: null, gap: 1, kind: 'bullets' });
    expect(list.firstChild!.attrs.done).toBe(false);
    expect([drawn.attrs, drawn.firstChild!.attrs.src]).toEqual([{ src: null, gap: 1, kind: 'bar', title: 'a b' }, null]);
  });

  it('lays out blocks nested thousands deep, and closes the ends of the slice', () => {
    let n = schema.node('paragraph', null, [schema.text('hello')]);
    for (let i = 0; i < 3000; i++) n = schema.node('details', { summary: 's' }, [n]);
    const { content, openStart } = cleaned(new Slice(Fragment.from(n), 3001, 3001));
    let deep = 0;
    for (let at = content.firstChild; at && !at.isLeaf; at = at.firstChild) deep++;
    expect([deep, openStart]).toEqual([7, 7]);
    expect(content.textBetween(0, content.size)).toBe(`${'s'.repeat(2994)}hello`);
  });

  it('keeps every word when copied as plain text', () => {
    expect(plainOf(toDoc('Ask [[On-call]] when {status:Blocked|red} please\n\n1. a\n2. b\n\n| x | y |\n|---|---|\n\n@[video](Tour)').content).trim()).toBe('Ask On-call when Blocked please\n\n1. a\n2. b\n\nx\ty\n\nTour');
  });

  it('knows what cannot go inside a list or a table', () => {
    const video = fromText('@[video](x)');
    expect([tooBig(schema.nodes.item.create(), video), tooBig(schema.nodes.cell.create(), video), tooBig(schema.nodes.paragraph.create(), video), tooBig(schema.nodes.item.create(), fromText('a\n\nb'))]).toEqual([true, true, false, false]);
  });

  it('fits what is pasted to the place it goes', () => {
    const two = fromText('## a\n- b');
    expect(sliceFor(schema.nodes.cell.create(), two).content.textBetween(0, 3)).toBe('a b');
    expect(sliceFor(schema.nodes.item.create(), two).content.firstChild!.childCount).toBe(2);
    expect(sliceFor(schema.nodes.paragraph.create(), fromText('word')).openStart).toBe(0);
  });
});
