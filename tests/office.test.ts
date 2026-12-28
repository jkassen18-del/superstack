// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { takeIn, withImages, MAX_IMPORT } from '../src/web/intake';
import { fileName, tablesIn, toExcel, toMarkdown, toWord, xml, type Drawings } from '../src/web/office';
import { crc, pack, unpack, type Bytes } from '../src/web/zip';
import { pages } from './support/sample';

const nothing: Drawings = { image: async () => undefined, diagram: async () => undefined, address: (id) => `https://docs.example/api/files/${id}` };
/** jsdom has its own Blob, without the parts that read it. */
const bytesOf = (blob: Blob) => new Promise<Bytes>((done) => { const read = new FileReader(); read.onload = () => done(new Uint8Array(read.result as ArrayBuffer) as Bytes); read.readAsArrayBuffer(blob); });
const part = async (blob: Blob, name: string) => new TextDecoder().decode(await unpack(await bytesOf(blob)).get(name));
const asFile = (content: Bytes | string, name: string) => ({ name, size: content.length, stream: undefined, arrayBuffer: async () => (typeof content === 'string' ? new TextEncoder().encode(content) : content).buffer }) as unknown as File;
const well = (text: string) => { const doc = new DOMParser().parseFromString(text, 'application/xml'); expect(doc.getElementsByTagName('parsererror')).toHaveLength(0); return doc; };
const word = async (body: string, title = 'Title', drawings = nothing) => { const file = await toWord(title, body, drawings); const bytes = await bytesOf(file); for (const n of unpack(bytes).names) if (/xml|rels/.test(n)) well(await part(file, n)); return { file, bytes, text: await part(file, 'word/document.xml'), links: await part(file, 'word/_rels/document.xml.rels') }; };
const docx = (body: string, more: Record<string, string> = {}) => bytesOf(pack({ 'word/document.xml': `<w:document xmlns:w="w" xmlns:r="r" xmlns:a="a" xmlns:wp="wp"><w:body>${body}</w:body></w:document>`, ...more }, 'x'));
const p = (text: string, look = '') => `<w:p>${look && `<w:pPr>${look}</w:pPr>`}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const read = async (bytes: Bytes, name = 'a file.docx') => takeIn(asFile(bytes, name));

describe('a ZIP file', () => {
  it('holds what was put in it', async () => {
    expect(crc(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const zip = unpack(await bytesOf(pack({ 'a/ü.txt': 'héllo', empty: '', b: new Uint8Array([0, 1, 2]) }, 'x')));
    expect(zip.names).toEqual(['a/ü.txt', 'empty', 'b']);
    expect(new TextDecoder().decode(await zip.get('a/ü.txt'))).toBe('héllo');
    expect([...(await zip.get('b'))!]).toEqual([0, 1, 2]);
    expect(await zip.get('c')).toBeUndefined();
  });

  it('is refused when it is damaged, locked, or unpacks to far more than its size', async () => {
    const { deflateRawSync } = await import('node:zlib'), good = await bytesOf(pack({ a: 'x'.repeat(100) }, 'x'));
    for (const bytes of [new Uint8Array(0), new Uint8Array(100), good.slice(0, 60), good.slice(20)]) await expect((async () => unpack(bytes as Bytes).get('a'))()).rejects.toThrow(/damaged/);
    const locked = good.slice(); locked[good.length - 22 - 47 + 8] |= 1;
    expect(() => unpack(locked)).toThrow(/password/);
    // 40 MB of zeros in 40 KB.
    const zeros = new Uint8Array(deflateRawSync(new Uint8Array(40_000_000))) as Bytes, bomb = await bytesOf(pack({ 'word/document.xml': zeros }, 'x'));
    const view = new DataView(bomb.buffer), list = view.getUint32(bomb.length - 6, true);
    view.setUint16(list + 10, 8, true);
    expect(bomb.length).toBeLessThan(60_000);
    await expect(read(bomb)).rejects.toThrow('This file is too large to import.');
    await expect(takeIn({ ...asFile('', 'a.docx'), size: MAX_IMPORT + 1 } as File)).rejects.toThrow('too large');
  });
});

describe('a Word file', () => {
  it('has every block of the sample pages, and comes back as the same words', async () => {
    for (const page of pages) {
      const { bytes } = await word(page.body, page.title), again = await read(bytes);
      expect(again.title).toBe(page.title);
      expect(again.body.length).toBeGreaterThan(20);
    }
  });

  it('comes back as the same Markdown for the blocks that both have', async () => {
    const body = ['## One', 'Plain **bold** and *slanted* and `code` with [a link](https://example.com/a?b=1&c=2).', '### Two', '- a\n- b **c**', '1. first\n2. second', 'Between', '1. first again', '- [x] done\n- [ ] not done', '| A | B |\n|---|---|\n| 1 | x \\| y |\n|  | z |', '```\nline 1\n  line 2 <&>\n```', '> Words of someone', 'End \\*not slanted\\*'].join('\n\n');
    const again = await read((await word(body)).bytes);
    expect(again.body).toBe(body);
  });

  it('keeps hostile text as text, and takes no unsafe link', async () => {
    const { text, links } = await word('<w:p>&amp; ]]> \u0000\u0008\ud800 x\n\n[a](javascript:alert) [b](https://e.example/"><x) [c](#here)\n\n@[image](nothing)\n\n{ HYPERLINK "x" } =cmd', '</w:t> <&"');
    expect(text).toContain('&lt;w:p&gt;&amp;amp; ]]&gt;');
    expect(text).not.toMatch(/instrText|fldChar|fldSimple/);
    expect(links).not.toContain('javascript');
    expect([...links.matchAll(/TargetMode="External"/g)]).toHaveLength(1);
    expect(links).toContain('https://e.example/&quot;&gt;&lt;x');
  });

  it('holds an image with its words, and links to a video, a file and an image it cannot show', async () => {
    const id = 'a'.repeat(32), other = 'b'.repeat(32), image = { bytes: new Uint8Array([1, 2, 3]) as Bytes, type: 'png' as const, width: 3000, height: 1000 };
    const { text, links, bytes } = await word(`@[image](${id} A "cat")\n\n@[image](${other} Gone)\n\n@[file](${other} Plan.pdf)\n\n\`\`\`mermaid Flow\nflowchart LR\nA-->B\n\`\`\``, 'T', { ...nothing, image: async (x) => (x === id ? image : undefined) });
    expect(text).toContain('descr="A &quot;cat&quot;"');
    expect(text).toContain('<wp:extent cx="5760000" cy="1920000"/>');
    expect([...links.matchAll(/https:\/\/docs\.example\/api\/files\/b{32}/g)]).toHaveLength(2);
    expect(text).toContain('A--&gt;B');
    const again = await read(bytes);
    expect(again.images).toHaveLength(1);
    expect(withImages(again.body, [other])).toContain(`@[image](${other} A "cat")\n\n[Gone](https://`);
    expect(withImages(again.body, [undefined])).not.toContain('image-to-upload');
  });
});

describe('reading a Word file', () => {
  const styles = '<w:styles xmlns:w="w"><w:style w:styleId="U1"><w:name w:val="Überschrift"/><w:basedOn w:val="H1"/></w:style><w:style w:styleId="H1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="T"><w:name w:val="Title"/></w:style><w:style w:styleId="loop"><w:name w:val="x"/><w:basedOn w:val="loop"/></w:style></w:styles>';
  const rels = (list: string) => ({ 'word/_rels/document.xml.rels': `<Relationships>${list}</Relationships>`, 'word/styles.xml': styles });
  const styled = '<Relationship Id="s" Type="x/styles" Target="styles.xml"/>';

  it('takes the title, headings by style, and only text that shows', async () => {
    const got = await read(await docx(`${p('My plan', '<w:pStyle w:val="T"/>')}${p('Start', '<w:pStyle w:val="U1"/>')}${p('In a loop', '<w:pStyle w:val="loop"/>')}<w:p><w:r><w:t xml:space="preserve">Kept </w:t></w:r><w:del><w:r><w:delText>deleted</w:delText><w:t>gone</w:t></w:r></w:del><w:ins><w:r><w:t>added</w:t></w:r></w:ins><w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t> plain</w:t></w:r><w:r><w:instrText>HYPERLINK</w:instrText></w:r></w:p>`, rels(styled)));
    expect(got).toEqual({ title: 'My plan', body: '## Start\n\nIn a loop\n\nKept added plain', images: [] });
  });

  it('keeps one list together when its first item has a number of its own', async () => {
    const item = (n: number) => p(`Step ${n}`, `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${n === 1 ? 3 : 2}"/></w:numPr>`);
    const got = await read(await docx([1, 2, 3].map(item).join(''), { ...rels('<Relationship Id="n" Type="x/numbering" Target="numbering.xml"/>'), 'word/numbering.xml': '<w:numbering xmlns:w="w"><w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num></w:numbering>' }));
    expect(got.body).toBe('1. Step 1\n2. Step 2\n3. Step 3');
  });

  it('escapes text that would mean something in Markdown', async () => {
    const lines = ['# not a heading', '- not a list', '@[image](x)', ':::details', '```', '[a](javascript:x)', '| a | b |', '&lt;script&gt;'], got = await read(await docx(lines.map((l) => p(l)).join('')));
    const { parse } = await import('../src/shared/parse');
    expect(parse(got.body).map((b) => b.type)).toEqual(lines.map(() => 'paragraph'));
    expect(got.title).toBe('A file');
  });

  it('takes images from the file only, drops unsafe links, and says what stayed behind', async () => {
    const pic = (id: string, about = '') => `<w:p><w:r><w:drawing><wp:inline><wp:docPr descr="${about}"/><a:blip r:embed="${id}"/></wp:inline></w:drawing></w:r></w:p>`;
    const got = await read(await docx(`${pic('i', 'A ) cat')}${pic('emf')}${pic('out')}<w:p><w:hyperlink r:id="bad"><w:r><w:t>bad</w:t></w:r></w:hyperlink></w:p>`, {
      ...rels('<Relationship Id="i" Type="x/image" Target="../word/media/a.png"/><Relationship Id="emf" Type="x/image" Target="media/b.emf"/><Relationship Id="out" Type="x/image" TargetMode="External" Target="https://track.example/a.png"/><Relationship Id="bad" TargetMode="External" Type="x/hyperlink" Target="javascript:alert(1)"/>'), 'word/media/a.png': 'png', 'word/media/b.emf': 'emf',
    }));
    expect(got.images.map((x) => [x.name, x.type])).toEqual([['a.png', 'image/png']]);
    expect(got.left).toBe('Left out: 2 pictures');
    expect(withImages(got.body, ['c'.repeat(32)])).toBe(`@[image](${'c'.repeat(32)} A ) cat)\n\nbad`);
  });

  it('keeps joined cells in place and stops at the limit of a table', async () => {
    const cell = (t: string, look = '') => `<w:tc><w:tcPr>${look}</w:tcPr>${p(t)}</w:tc>`;
    const got = await read(await docx(`<w:tbl><w:tr>${cell('Wide', '<w:gridSpan w:val="2"/>')}${cell('C')}</w:tr><w:tr>${cell('a', '<w:vMerge w:val="restart"/>')}${cell('b')}${cell('c')}</w:tr><w:tr>${cell('lost', '<w:vMerge/>')}${cell('d')}${cell('e')}</w:tr></w:tbl>`));
    expect(got.body).toBe('| Wide |  | C |\n|---|---|---|\n| a | b | c |\n|  | d | e |');
    const long = await read(await docx(`<w:tbl>${`<w:tr>${cell('1')}${cell('2')}</w:tr>`.repeat(3000)}</w:tbl>`));
    expect(long.body.split('\n')).toHaveLength(2001);
    expect(long.left).toContain('very large table');
  });

  it('refuses other files, files that are not XML, and files that define their own entities', async () => {
    await expect(read(await bytesOf(pack({ 'xl/workbook.xml': '<workbook/>' }, 'x')))).rejects.toThrow('not a Word file');
    await expect(read(await bytesOf(pack({ 'word/document.xml': '<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>' }, 'x')))).rejects.toThrow('not a normal');
    await expect(read(await bytesOf(pack({ 'word/document.xml': '<x>' }, 'x')))).rejects.toThrow('damaged');
    await expect(read(await docx(''))).rejects.toThrow('no text');
    for (const name of ['a.svg', 'a.docm', 'a.doc', 'a', 'md']) await expect(read(await docx(p('x')), name)).rejects.toThrow('Use a .docx');
  });
});

describe('an Excel file', () => {
  const sheet = async (body: string, n = 1) => well(await part(toExcel(body), `xl/worksheets/sheet${n}.xml`));
  const cellsOf = (doc: Document) => Object.fromEntries([...doc.getElementsByTagName('c')].map((c) => [c.getAttribute('r'), c]));

  it('never holds a formula, and marks text that looks like one', async () => {
    const risky = ['=1+1', '+1+1', '-1+1', '@SUM(A1)', '=cmd|calc!A0', ' =1', '\u2003=1', "'=1", '\uff1dSUM(1)', '=HYPERLINK("https://e.example","x")', '**=1**', '`=1`', '[=1](https://e.example)'];
    const file = toExcel(`| ${risky.map((r) => r.replaceAll('|', '\\|')).join(' | ')} |\n|${'---|'.repeat(risky.length)}\n| ${risky.map((r) => r.replaceAll('|', '\\|')).join(' | ')} |`), doc = well(await part(file, 'xl/worksheets/sheet1.xml')), looks = [...well(await part(file, 'xl/styles.xml')).getElementsByTagName('cellXfs')[0].children];
    expect(doc.getElementsByTagName('f')).toHaveLength(0);
    const all = [...doc.getElementsByTagName('c')];
    expect(all).toHaveLength(risky.length * 2);
    for (const c of all) { expect(c.getAttribute('t'), c.textContent!).toBe('inlineStr'); expect(looks[Number(c.getAttribute('s'))].getAttribute('quotePrefix'), c.textContent!).toBe('1'); }
  });

  it('writes numbers as numbers only when nothing is lost', async () => {
    const values = ['1,284', '-3.50', '42%', '£1,200.50', 'USD 20', '0', '0.5', '007', '1234567890123456', '+27 82 555 0100', '2026-12-26', '-', ''], doc = await sheet(`| n | v |\n|---|---|\n${values.map((v, i) => `| ${i} | ${v} |`).join('\n')}`), cell = cellsOf(doc);
    expect(values.map((_, i) => { const c = cell[`B${i + 2}`]; return !c ? null : c.getAttribute('t') ? c.textContent : Number(c.textContent); })).toEqual([1284, -3.5, 0.42, 1200.5, 20, 0, 0.5, '007', '1234567890123456', '+27 82 555 0100', '2026-12-26', '-', null]);
    const styles = await part(toExcel('| a |\n|---|\n| £1,200.50 |\n| 42% |'), 'xl/styles.xml');
    expect([...styles.matchAll(/formatCode="([^"]*)"/g)].map((m) => m[1])).toEqual(['&quot;£&quot;#,##0.00', '0%']);
  });

  it('gives each table its own sheet with a name that Excel accepts', async () => {
    const table = '| a |\n|---|\n| 1 |', body = [`## Sales [2026]: *all* / most of the regions`, table, '## History', table, '### History', table, `:::chart bar Visits\n| m | n |\n|---|---|\n| 1 | 2 |\n:::`, `:::details More\n${table}\n:::`, `## 🙂🙂`, table, "## '''", table].join('\n\n');
    const book = well(await part(toExcel(body), 'xl/workbook.xml')), names = [...book.getElementsByTagName('sheet')].map((s) => s.getAttribute('name')!);
    expect(names).toEqual(['Sales 2026 all most of the', 'History 1', 'History 2', 'Visits', 'More', 'Table 6', 'Table 7']);
    for (const n of names) { expect(n.length).toBeLessThanOrEqual(31); expect(n).not.toMatch(/[[\]:*?/\\]|^'|'$/); }
    expect(tablesIn('No tables')).toEqual([]);
  });

  it('comes back as the same table', async () => {
    const table = '| Name | Rate | Total |\n|---|---|---|\n| =a | 42% | £1200.5 |\n| b |  | -£3 |', got = await read(await bytesOf(toExcel(`## Costs\n\n${table}`)), 'My costs.xlsx');
    expect(got).toEqual({ title: 'My costs', body: `## Costs\n\n${table}`, images: [] });
  });

  it('is read with last results, dates and shared text, and without hidden parts', async () => {
    const book = { 'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="A" r:id="1"/><sheet name="Secret" state="veryHidden" r:id="2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="1" Type="x/worksheet" Target="/xl/s1.xml"/><Relationship Id="2" Type="x/worksheet" Target="s2.xml"/><Relationship Id="3" Type="x/sharedStrings" Target="ss.xml"/><Relationship Id="4" Type="x/styles" Target="st.xml"/></Relationships>',
      'xl/ss.xml': '<sst><si><t>Name</t><rPh><t>phonetic</t></rPh></si><si><r><t>two </t></r><r><t>parts</t></r></si></sst>', 'xl/st.xml': '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$-409]d mmm yyyy"/><numFmt numFmtId="171" formatCode="&quot;days&quot; 0"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="10"/><xf numFmtId="22"/></cellXfs></styleSheet>',
      'xl/s2.xml': '<worksheet><sheetData><row><c><v>99</v></c></row></sheetData></worksheet>',
      'xl/s1.xml': '<worksheet><cols><col min="3" max="3" hidden="1"/></cols><sheetData><row r="2"><c r="B2" t="s"><v>0</v></c><c r="C2" t="s"><v>1</v></c><c r="D2" t="s"><v>1</v></c></row><row hidden="1"><c r="B3"><v>13</v></c></row><row><c r="B4"><f>1+1</f><v>2</v></c><c r="D4" s="1" t="n"><v>46382</v></c></row><row><c r="B5" s="2"><v>46382</v></c><c r="D5" s="3"><v>46382</v></c></row><row><c r="B6" s="4"><v>0.125</v></c><c r="D6" t="b"><v>1</v></c></row><row><c r="B7" t="e"><v>#DIV/0!</v></c><c r="D7" s="5"><v>46382.5</v></c></row></sheetData></worksheet>' };
    const got = await read(await bytesOf(pack(book, 'x')), 'b.xlsx');
    expect(got.body).toBe('## A\n\n| Name | two parts |\n|---|---|\n| 2 | 2026-12-26 |\n| 2026-12-26 | 46382 |\n| 12.5% | Yes |\n| #DIV/0! | 2026-12-26 12:00 |');
    expect(got.left).toBe('Left out: 1 hidden sheet');
  });

  it('stops at the limit of a page', async () => {
    const got = await read(await bytesOf(pack({ 'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="A" r:id="1"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="1" Target="s.xml"/></Relationships>', 'xl/s.xml': `<worksheet><cols><col min="1" max="99999999999" hidden="0"/></cols><sheetData>${'<row><c><v>1</v></c><c><v>2</v></c></row>'.repeat(5000)}<row><c r="XFD1"><v>3</v></c></row></sheetData></worksheet>` }, 'x')), 'b.xlsx');
    expect(got.body.split('\n')).toHaveLength(2003);
    expect(got.left).toContain('over the limit');
  });
});

it('gives Markdown that reads back the same, and a name that can be saved', async () => {
  for (const page of pages) expect(await takeIn(asFile(await bytesOf(toMarkdown(page.title, page.body)), 'x.md'))).toEqual({ title: page.title, body: page.body.trim(), images: [] });
  expect(fileName('../a:b*"c"\u202e\n.docx.')).toBe('a b c .docx');
  expect(fileName('///')).toBe('Page');
  expect(xml('a\u0000\ufffe\ud83d b\ud83d\ude42')).toBe('a b\ud83d\ude42');
});
