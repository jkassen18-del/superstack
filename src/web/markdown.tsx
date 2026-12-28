import type { ReactNode } from 'react';
import { Boundary } from './Boundary';
import { Chart } from './Chart';
import { chartTitle } from './chart';
import { Diagram } from './Diagram';
import { readInline, safeHref, wordsOf, type Piece } from '../shared/inline';
import { overLimit, parse, type Block, type Embed } from '../shared/parse';

/**
 * Preview renderer. It builds React elements from a short list of blocks and never
 * injects HTML, so markup in a page is shown as text (decision 0002).
 */
export type LinkRenderer = (title: string, label: string, key: string) => ReactNode;
/** Draws `@[image](id words)` and `@[api](GET /path)`. */
export type EmbedRenderer = (kind: Embed, value: string) => ReactNode;

export { safeHref };
const slug = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'section';
/** Gives repeated headings different IDs, in page order. */
function idMaker(prefix = '') {
  const used = new Map<string, number>();
  return (text: string) => {
    const base = `h-${prefix}${slug(text)}`, n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n > 1 ? `${base}--${n}` : base;
  };
}
/** Main headings for the contents list. */
export function headings(body: string): { text: string; id: string }[] {
  const id = idMaker();
  return parse(body).flatMap((b) => (b.type === 'heading' && b.level === 2 ? [{ text: wordsOf(b.text), id: id(b.text) }] : []));
}

/** Puts neighbours that share a mark into one element: a link outside, then bold, then italic. */
function group(pieces: Piece[], marks: readonly ('href' | 'strong' | 'em')[], link: LinkRenderer, at: string): ReactNode[] {
  const [mark, ...rest] = marks;
  if (!mark) return pieces.map((p, i) => {
    const key = `${at}${i}`;
    if ('text' in p) return p.type === 'code' ? <code key={key}>{p.text}</code> : p.text;
    if (p.type === 'page') return link(p.title, p.label, key);
    return <span key={key} className="status" data-color={p.colour}>{p.label}</span>;
  });
  const out: ReactNode[] = [];
  for (let i = 0; i < pieces.length;) {
    let end = i + 1;
    while (end < pieces.length && pieces[end][mark] === pieces[i][mark]) end++;
    const key = `${at}${i}`, value = pieces[i][mark], inside = group(pieces.slice(i, end), rest, link, `${key}-`);
    const href = mark === 'href' && value ? safeHref(value as string) : undefined;
    if (href) out.push(<a key={key} href={href} rel="noreferrer noopener">{inside}</a>);
    else if (mark === 'strong' && value) out.push(<strong key={key}>{inside}</strong>);
    else if (mark === 'em' && value) out.push(<em key={key}>{inside}</em>);
    else out.push(...inside);
    i = end;
  }
  return out;
}
const inline = (text: string, link: LinkRenderer) => group(readInline(text), ['href', 'strong', 'em'], link, '');

type Shared = { link: LinkRenderer; embed: EmbedRenderer; prefix?: string };

export const Markdown = ({ body, ...shared }: { body: string } & Shared) => {
  const blocks = parse(body);
  return <Blocks blocks={blocks} over={overLimit(blocks)} {...shared} />;
};

function Blocks({ blocks, over, link, embed, prefix }: { blocks: Block[]; over: Set<Block> } & Shared) {
  const id = idMaker(prefix);
  const text = (value: string) => inline(value, link);
  const table = ([head, ...rest]: string[][], key?: string) => (
    <div key={key} className="table" tabIndex={0} role="group" aria-label="Table">
      <table>
        <thead><tr>{head.map((c, n) => <th key={n} scope="col">{text(c)}</th>)}</tr></thead>
        <tbody>{rest.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{text(c)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
  return blocks.map((b) => {
    const key = `b${b.from}`;
    if (over.has(b) && 'rows' in b) return <div key={key}>{b.type === 'chart' && chartTitle(b.heading) && <p><strong>{chartTitle(b.heading)}</strong></p>}<p className="hint">This table is too large to show as a table.</p><pre tabIndex={0}><code>{b.rows.map((r) => r.join(' | ').trim()).filter(Boolean).join('\n')}</code></pre></div>;
    switch (b.type) {
      case 'code': return <pre key={key} tabIndex={0}><code>{b.text}</code></pre>;
      case 'diagram': return <Diagram key={key} source={b.text} title={b.title} />;
      case 'heading': return b.level === 3 ? <h3 key={key}>{text(b.text)}</h3> : <h2 key={key} id={id(b.text)} tabIndex={-1}>{text(b.text)}</h2>;
      case 'quote': return b.kind
        ? <aside key={key} className="note" data-kind={b.kind} aria-label={b.kind}><p>{b.kind !== 'note' && <strong>{b.kind === 'tip' ? 'Tip: ' : 'Warning: '}</strong>}{text(b.text)}</p></aside>
        : <blockquote key={key}><p>{text(b.text)}</p></blockquote>;
      case 'table': return table(b.rows, key);
      case 'checks': return (
        <ul key={key} className="checks">
          {b.items.map((item, n) => <li key={n} data-done={item.done}><span className="box" role="img" aria-label={item.done ? 'Done' : 'Not done'} /><span>{text(item.text)}</span></li>)}
        </ul>
      );
      case 'bullets': return <ul key={key}>{b.items.map((item, n) => <li key={n}>{text(item)}</li>)}</ul>;
      case 'numbers': return <ol key={key}>{b.items.map((item, n) => <li key={n}>{text(item)}</li>)}</ol>;
      case 'chart': {
        const shown = b.rows.length > 0 && table(b.rows);
        return <Boundary key={key} reset={`${b.heading}${JSON.stringify(b.rows)}`} fallback={shown}><Chart heading={b.heading} rows={b.rows} table={shown} /></Boundary>;
      }
      case 'details': return (
        <details key={key}><summary>{b.summary}</summary><div>
          {b.text === undefined ? <Blocks blocks={b.blocks} over={over} link={link} embed={embed} prefix={`${prefix ?? ''}${key}-`} /> : <p>{b.text}</p>}
        </div></details>
      );
      case 'embed': return <div key={key}>{embed(b.kind, b.value)}</div>;
      default: return <p key={key}>{text(b.text)}</p>;
    }
  });
}
