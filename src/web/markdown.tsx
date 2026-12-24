import type { ReactNode } from 'react';
import { Boundary } from './Boundary';
import { Chart } from './Chart';
import { Diagram } from './Diagram';
import { parse, type Block } from './parse';

/**
 * Preview renderer. It builds React elements from a short list of blocks and never
 * injects HTML, so markup in a page is shown as text (decision 0002).
 */
export type LinkRenderer = (title: string, label: string, key: string) => ReactNode;
/** Draws `@[video](title)` and `@[api](GET /path)`. */
export type EmbedRenderer = (kind: 'video' | 'api', value: string) => ReactNode;

const STATUS = /^\{status:([^|}]+)(?:\|(grey|blue|green|amber|red))?\}$/;

const INLINE = /(\{status:[^}]+\}|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;

export const safeHref = (href: string) => (/^(https:\/\/|mailto:|#)/i.test(href) ? href : undefined);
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
  return parse(body).flatMap((b) => (b.type === 'heading' && b.level === 2 ? [{ text: b.text, id: id(b.text) }] : []));
}

function inline(text: string, link: LinkRenderer): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const key = `${i}`;
    if (part.startsWith('[[') && part.endsWith(']]')) {
      const [title, label] = part.slice(2, -2).split('|');
      return link(title.trim(), (label ?? title).trim(), key);
    }
    const status = STATUS.exec(part);
    if (status) return <span key={key} className="status" data-color={status[2] ?? 'grey'}>{status[1].trim()}</span>;
    const url = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (url) {
      const href = safeHref(url[2]);
      return href ? <a key={key} href={href} rel="noreferrer noopener">{url[1]}</a> : url[1];
    }
    if (/^\*\*.+\*\*$/.test(part)) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (/^`.+`$/.test(part)) return <code key={key}>{part.slice(1, -1)}</code>;
    if (/^\*.+\*$/.test(part)) return <em key={key}>{part.slice(1, -1)}</em>;
    return part;
  });
}

type Shared = { link: LinkRenderer; embed: EmbedRenderer; prefix?: string };

export const Markdown = ({ body, ...shared }: { body: string } & Shared) => <Blocks blocks={parse(body)} {...shared} />;

function Blocks({ blocks, link, embed, prefix }: { blocks: Block[] } & Shared) {
  const id = idMaker(prefix);
  const text = (value: string) => inline(value, link);
  const table = ([head, ...rest]: string[][], key?: string) => (
    <div key={key} className="table" tabIndex={0} role="region" aria-label="Table">
      <table>
        <thead><tr>{head.map((c, n) => <th key={n} scope="col">{text(c)}</th>)}</tr></thead>
        <tbody>{rest.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{text(c)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
  return blocks.map((b) => {
    const key = `b${b.from}`;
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
          {b.text === undefined ? <Blocks blocks={b.blocks} link={link} embed={embed} prefix={`${prefix ?? ''}${key}-`} /> : <p>{b.text}</p>}
        </div></details>
      );
      case 'embed': return <div key={key}>{embed(b.kind, b.value)}</div>;
      default: return <p key={key}>{text(b.text)}</p>;
    }
  });
}
