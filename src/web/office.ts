import { safeHref, wordsOf, readInline, type Piece } from '../shared/inline';
import { fileIn, parse, type Block } from '../shared/parse';
import { chartTitle, toNumber } from './chart';
import { pack, type Bytes } from './zip';

/** Writes a page as a Word or Excel file, in the browser, from the text that the reader already has. */
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006', PACKAGE = 'http://schemas.openxmlformats.org/package/2006', MIME = 'application/vnd.openxmlformats-officedocument';
/** Text for XML. Characters that XML cannot hold would make the file unreadable, so they are left out. */
export const xml = (text: string) => text.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const relations = (list: { id: string; type: string; target: string; outside?: boolean }[]) => `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${list.map((r) => `<Relationship Id="${r.id}" Type="${OFFICE}/relationships/${r.type}" Target="${xml(r.target)}"${r.outside ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
const types = (defaults: Record<string, string>, parts: Record<string, string>) => `${HEAD}<Types xmlns="${PACKAGE}/content-types">${Object.entries({ rels: `application/vnd.openxmlformats-package.relationships+xml`, xml: 'application/xml', ...defaults }).map(([x, t]) => `<Default Extension="${x}" ContentType="${t}"/>`).join('')}${Object.entries(parts).map(([p, t]) => `<Override PartName="${p}" ContentType="${MIME}.${t}+xml"/>`).join('')}</Types>`;

export interface Picture { bytes: Bytes; type: 'png' | 'jpeg' | 'gif'; width: number; height: number }
/** What the Word file asks for while it is written. Without an answer, the words stand alone. */
export interface Drawings { image(id: string): Promise<Picture | undefined>; diagram(source: string): Promise<Picture | undefined>; /** The full address of a file. */ address(id: string): string }

export async function toWord(title: string, body: string, drawings: Drawings): Promise<Blob> {
  const links: Parameters<typeof relations>[0] = [{ id: 'styles', type: 'styles', target: 'styles.xml' }, { id: 'numbering', type: 'numbering', target: 'numbering.xml' }], media: Record<string, Bytes> = {};
  let lists = 1, count = 0;
  const run = (text: string, marks = '') => `<w:r>${marks && `<w:rPr>${marks}</w:rPr>`}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  const linked = (href: string, inside: string) => { const id = `link${++count}`; links.push({ id, type: 'hyperlink', target: href, outside: true }); return `<w:hyperlink r:id="${id}">${inside}</w:hyperlink>`; };
  const piece = (p: Piece) => {
    // Word reads these in this order.
    const href = p.href && safeHref(p.href), marks = `${p.type === 'code' ? '<w:rStyle w:val="CodeWords"/>' : href ? '<w:rStyle w:val="Hyperlink"/>' : ''}${p.strong || p.type === 'status' ? '<w:b/>' : ''}${p.em ? '<w:i/>' : ''}`;
    const inside = run('text' in p ? p.text : p.label, marks);
    // A link to a place in the page has nowhere to go in Word.
    return href && !href.startsWith('#') ? linked(href, inside) : inside;
  };
  const words = (text: string) => readInline(text).map(piece).join('');
  const para = (inside: string, style = '', more = '') => `<w:p>${style || more ? `<w:pPr>${style && `<w:pStyle w:val="${style}"/>`}${more}</w:pPr>` : ''}${inside}</w:p>`;
  const item = (text: string, list: number) => para(words(text), 'ListParagraph', `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${list}"/></w:numPr>`);
  const code = (text: string) => para(text.split('\n').map((l, i) => `<w:r>${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xml(l)}</w:t></w:r>`).join(''), 'Code');
  const picture = (p: Picture, about: string) => {
    const id = ++count, name = `image${id}.${p.type}`, scale = Math.min(9525, 5_760_000 / p.width, 7_600_000 / p.height), [wide, high] = [p.width, p.height].map((n) => Math.max(1, Math.round(n * scale)));
    media[`word/media/${name}`] = p.bytes;
    links.push({ id: `image${id}`, type: 'image', target: `media/${name}` });
    return para(`<w:r><w:drawing><wp:inline><wp:extent cx="${wide}" cy="${high}"/><wp:docPr id="${id}" name="Picture ${id}" descr="${xml(about)}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="image${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${wide}" cy="${high}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`);
  };
  const table = (rows: string[][]) => {
    // Word cannot open a table of more than 63 columns.
    const wide = Math.min(63, Math.max(...rows.map((r) => r.length))), width = Math.floor(9000 / wide);
    const line = (r: string[], head: boolean) => `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${Array.from({ length: wide }, (_, i) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F0F0F0"/>' : ''}</w:tcPr>${para(words(i === wide - 1 ? r.slice(i).join(' ') : r[i] ?? ''), head ? 'TableHead' : 'TableText')}</w:tc>`).join('')}</w:tr>`;
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(wide)}</w:tblGrid>${rows.map((r, i) => line(r, !i)).join('')}</w:tbl>${para('')}`;
  };
  const block = async (b: Block): Promise<string> => {
    switch (b.type) {
      case 'heading': return para(words(b.text), `Heading${b.level - 1}`);
      case 'paragraph': return para(words(b.text));
      case 'code': return code(b.text);
      case 'quote': return b.kind ? para(`${b.kind === 'note' ? '' : run(b.kind === 'tip' ? 'Tip: ' : 'Warning: ', '<w:b/>')}${words(b.text)}`, 'Panel') : para(words(b.text), 'Quote');
      case 'bullets': return b.items.map((t) => item(t, 1)).join('');
      // Each numbered list has its own number, so it starts at 1.
      case 'numbers': { const list = ++lists; return b.items.map((t) => item(t, list)).join(''); }
      case 'checks': return b.items.map((t) => para(`${run(t.done ? '\u2611 ' : '\u2610 ')}${words(t.text)}`, 'ListParagraph')).join('');
      case 'table': return table(b.rows);
      case 'chart': return `${para(run(chartTitle(b.heading) || 'Chart', '<w:b/>'), '', '<w:keepNext/>')}${b.rows.length ? table(b.rows) : ''}`;
      case 'diagram': { const drawn = await drawings.diagram(b.text); return `${b.title ? para(run(b.title, '<w:b/>'), '', '<w:keepNext/>') : ''}${drawn ? picture(drawn, b.title || 'Diagram') : code(b.text)}`; }
      case 'details': return `${para(run(b.summary, '<w:b/>'), '', '<w:keepNext/>')}${b.text === undefined ? await all(b.blocks) : para(run(b.text))}`;
      case 'embed': {
        const { id, words: about } = fileIn(b.value), drawn = b.kind === 'image' && id ? await drawings.image(id) : undefined;
        if (drawn) return picture(drawn, about);
        if (b.kind === 'api' || !id) return para(run(about, '<w:i/>'));
        return para(linked(drawings.address(id), run(about || { image: 'Image', video: 'Video', file: 'File' }[b.kind], '<w:rStyle w:val="Hyperlink"/>')));
      }
    }
  };
  const all = async (blocks: Block[]) => { const out: string[] = []; for (const b of blocks) out.push(await block(b)); return out.join(''); };
  const content = `${para(run(title), 'Title')}${await all(parse(body))}`;
  const space = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const style = (id: string, name: string, inside: string, kind = 'paragraph') => `<w:style w:type="${kind}" w:styleId="${id}"${kind === 'paragraph' ? '' : ' w:customStyle="0"'}><w:name w:val="${name}"/>${id === 'Normal' || kind !== 'paragraph' ? '' : '<w:basedOn w:val="Normal"/>'}<w:qFormat/>${inside}</w:style>`;
  const heading = (n: number, size: number) => style(`Heading${n}`, `heading ${n}`, `<w:pPr><w:keepNext/><w:spacing w:before="320" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr>`);
  const mono = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>';
  const edge = (names: string[], width: number, colour: string) => names.map((n) => `<w:${n} w:val="single" w:sz="${width}" w:space="0" w:color="${colour}"/>`).join('');
  const level = (kind: string, sign: string) => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${kind}"/><w:lvlText w:val="${sign}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="500" w:hanging="360"/></w:pPr></w:lvl>`;
  return pack({
    '[Content_Types].xml': types({ png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif' }, { '/word/document.xml': 'wordprocessingml.document.main', '/word/styles.xml': 'wordprocessingml.styles', '/word/numbering.xml': 'wordprocessingml.numbering' }),
    '_rels/.rels': relations([{ id: 'document', type: 'officeDocument', target: 'word/document.xml' }]),
    'word/document.xml': `${HEAD}<w:document ${space} xmlns:r="${OFFICE}/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${content}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1300" w:right="1440" w:bottom="1300" w:left="1440" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/_rels/document.xml.rels': relations(links),
    'word/numbering.xml': `${HEAD}<w:numbering ${space}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/>${level('bullet', '\u2022')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/>${level('decimal', '%1.')}</w:abstractNum>${Array.from({ length: lists }, (_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i ? 1 : 0}"/>${i ? '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>' : ''}</w:num>`).join('')}</w:numbering>`,
    'word/styles.xml': `${HEAD}<w:styles ${space}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${[
      style('Normal', 'Normal', '').replace('<w:style ', '<w:style w:default="1" '),
      style('Title', 'Title', '<w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/></w:rPr>'), heading(1, 30), heading(2, 25),
      style('ListParagraph', 'List Paragraph', '<w:pPr><w:spacing w:after="60"/></w:pPr>'),
      style('Quote', 'Quote', `<w:pPr><w:pBdr>${edge(['left'], 18, 'BBBBBB')}</w:pBdr><w:ind w:left="240"/></w:pPr><w:rPr><w:color w:val="555555"/></w:rPr>`),
      style('Panel', 'Panel', `<w:pPr><w:pBdr>${edge(['top', 'left', 'bottom', 'right'], 4, 'CCCCCC')}</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F6F6F6"/><w:ind w:left="120" w:right="120"/></w:pPr>`),
      style('Code', 'Code', `<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F4F4"/><w:spacing w:line="240" w:lineRule="auto"/></w:pPr><w:rPr>${mono}<w:sz w:val="19"/></w:rPr>`),
      style('TableText', 'Table Text', '<w:pPr><w:spacing w:after="0"/></w:pPr>'), style('TableHead', 'Table Head', '<w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:b/></w:rPr>'),
      `<w:style w:type="character" w:styleId="CodeWords"><w:name w:val="Code Words"/><w:rPr>${mono}</w:rPr></w:style>`, '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0B57D0"/><w:u w:val="single"/></w:rPr></w:style>',
      `<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders>${edge(['top', 'left', 'bottom', 'right', 'insideH', 'insideV'], 4, 'BBBBBB')}</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>`,
    ].join('')}</w:styles>`,
    ...media,
  }, `${MIME}.wordprocessingml.document`);
}

/** Every table and the numbers of every chart, with a name for each: the chart title, or the heading above it. */
export function tablesIn(body: string): { name: string; rows: string[][] }[] {
  const out: { name: string; rows: string[][] }[] = [];
  const walk = (blocks: Block[], above: string) => {
    for (const b of blocks) {
      if (b.type === 'heading') above = wordsOf(b.text);
      if ((b.type === 'table' || b.type === 'chart') && b.rows.length) out.push({ name: (b.type === 'chart' && chartTitle(b.heading)) || above, rows: b.rows });
      if (b.type === 'details') walk(b.blocks, b.summary);
    }
  };
  walk(parse(body), '');
  return out;
}

const column = (n: number): string => (n < 26 ? '' : column(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));
/** Excel reads text with one of these at its start as a formula when someone edits the cell, or saves the sheet as CSV. */
const RISKY = /^[\s'"]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/;

/** A number only when nothing is lost. A code such as `007` or a long card number stays text. */
function numberIn(cell: string): { value: number; format: string } | undefined {
  const text = wordsOf(cell).trim(), digits = text.replace(/\D/g, '');
  const read = digits && digits.length <= 15 && !/^\D*0\d/.test(text) ? toNumber(cell) : undefined;
  if (!read || read.value === null) return undefined;
  const places = /\.(\d+)/.exec(text)?.[1].length ?? 0, before = read.before && `"${read.before}${read.before.length > 1 ? ' ' : ''}"`;
  return { value: read.after ? Number((read.value / 100).toPrecision(15)) : read.value, format: `${before}${/\d[,\s]\d/.test(text) ? '#,##0' : '0'}${places ? `.${'0'.repeat(places)}` : ''}${read.after}` };
}

/** One sheet for each table. Text is written as text, never as a formula. */
export function toExcel(body: string): Blob {
  const formats: string[] = [], names = new Set<string>(), tables = tablesIn(body);
  const sheets = tables.map(({ name, rows }, i) => {
    const base = name.replace(/[^\u0020-\uffff]|[[\]:*?/\\\ufffe\uffff\ud800-\udfff]/gu, ' ').replace(/\s+/g, ' ').replace(/^['\s]+|['\s]+$/g, '').slice(0, 26).trim() || `Table ${i + 1}`;
    // Excel keeps the name History for itself.
    let own = base.toLowerCase() === 'history' ? `${base} 1` : base;
    for (let n = 2; names.has(own.toLowerCase()); n++) own = `${base} ${n}`;
    names.add(own.toLowerCase());
    const wide = Math.max(...rows.map((r) => r.length)), widths = Array.from({ length: wide }, (_, c) => Math.min(60, Math.max(9, ...rows.map((r) => wordsOf(r[c] ?? '').length + 2))));
    const cell = (value: string, r: number, c: number) => {
      const at = `r="${column(c)}${r + 1}"`, number = r ? numberIn(value) : undefined;
      if (number) { let n = formats.indexOf(number.format); if (n < 0) n = formats.push(number.format) - 1; return `<c ${at} s="${n + 4}"><v>${number.value}</v></c>`; }
      const text = wordsOf(value).slice(0, 32_767);
      return text ? `<c ${at} t="inlineStr" s="${(r ? 0 : 1) + (RISKY.test(text) ? 2 : 0)}"><is><t xml:space="preserve">${xml(text)}</t></is></c>` : '';
    };
    return { name: own, content: `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${i ? '' : ' tabSelected="1"'}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, n) => `<row r="${n + 1}">${r.map((v, c) => cell(v, n, c)).join('')}</row>`).join('')}</sheetData></worksheet>` };
  });
  const look = (font: number, quote: boolean, format = 0) => `<xf numFmtId="${format}" fontId="${font}" fillId="0" borderId="0" xfId="0"${font ? ' applyFont="1"' : ''}${format ? ' applyNumberFormat="1"' : ''}${quote ? ' quotePrefix="1"' : ''}/>`;
  return pack({
    '[Content_Types].xml': types({}, { '/xl/workbook.xml': 'spreadsheetml.sheet.main', '/xl/styles.xml': 'spreadsheetml.styles', ...Object.fromEntries(sheets.map((_, i) => [`/xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet'])) }),
    '_rels/.rels': relations([{ id: 'workbook', type: 'officeDocument', target: 'xl/workbook.xml' }]),
    'xl/workbook.xml': `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE}/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="sheet${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relations([{ id: 'styles', type: 'styles', target: 'styles.xml' }, ...sheets.map((_, i) => ({ id: `sheet${i + 1}`, type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` }))]),
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${formats.length + 4}">${look(0, false)}${look(1, false)}${look(0, true)}${look(1, true)}${formats.map((_, i) => look(0, false, 164 + i)).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s.content])),
  }, `${MIME}.spreadsheetml.sheet`);
}

/** A page as Markdown. Importing the file again gives the same title and text. */
export const toMarkdown = (title: string, body: string) => new Blob([`# ${title}\n\n${body.trimEnd()}\n`], { type: 'text/markdown;charset=utf-8' });
/** A name that every system can save. */
export const fileName = (title: string) => title.normalize('NFC').replace(/[\p{C}\\/:*?"<>|]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 100).trim() || 'Page';
