// @vitest-environment jsdom
import { DOMParser as Reader, type Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { schema, write } from '../src/web/doc';
import { fromHtml, fromText, sliceFor } from '../src/web/paste';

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

  it('fits what is pasted to the place it goes', () => {
    const two = fromText('## a\n- b');
    expect(sliceFor(schema.nodes.cell.create(), two).content.textBetween(0, 3)).toBe('a b');
    expect(sliceFor(schema.nodes.item.create(), two).content.firstChild!.childCount).toBe(2);
    expect(sliceFor(schema.nodes.paragraph.create(), fromText('word')).openStart).toBe(0);
  });
});
