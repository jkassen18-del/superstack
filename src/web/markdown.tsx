import type { ReactNode } from 'react';
import { Boundary } from './Boundary';
import { Chart } from './Chart';
import { Diagram } from './Diagram';

/**
 * Preview renderer. It builds React elements from a short list of blocks and never
 * injects HTML, so markup in a page is shown as text (decision 0002).
 */
export type LinkRenderer = (title: string, label: string, key: string) => ReactNode;
/** Draws `@[video](title)` and `@[api](GET /path)`. */
export type EmbedRenderer = (kind: 'video' | 'api', value: string) => ReactNode;

const STATUS = /^\{status:([^|}]+)(?:\|(grey|blue|green|amber|red))?\}$/;
/** Blocks that run until a line of `:::`. */
const OPENS = /^:::(details|chart)\b/;
const PANEL = /^\[!(NOTE|TIP|WARNING)\]\s*/;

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
/** Main headings for the contents list. Skips code and expandable blocks. */
export function headings(body: string): { text: string; id: string }[] {
  const id = idMaker();
  let code = false, depth = 0;
  return body.split('\n').flatMap((line) => {
    if (line.startsWith('```')) { code = !code; return []; }
    if (code) return [];
    if (OPENS.test(line)) depth++;
    else if (line.trim() === ':::') depth = Math.max(0, depth - 1);
    const text = line.slice(3).trim();
    return !depth && line.startsWith('## ') ? [{ text, id: id(text) }] : [];
  });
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

/** Splits a table row. A pipe inside code or after a backslash is part of the cell. */
const cells = (row: string) => row.replace(/\\\||`[^`]*`/g, (m) => m.replace(/\\?\|/g, '\0')).trim().replace(/^\||\|$/g, '').split('|').map((c) => c.replaceAll('\0', '|').trim());
const RULE = /^\|(?:\s*:?-+:?\s*\|)+\s*$/;

export function Markdown({ body, link, embed, prefix, level = 0 }: { body: string; link: LinkRenderer; embed: EmbedRenderer; prefix?: string; level?: number }) {
  const lines = body.split('\n');
  const out: ReactNode[] = [];
  const id = idMaker(prefix);
  const take = (test: (line: string) => boolean) => {
    const found: string[] = [];
    while (i < lines.length && test(lines[i])) found.push(lines[i++]);
    return found;
  };
  /** Draws a table, and returns its cells for a chart. Only the second row can be the line under the headings. */
  const table = (rows: string[], key: string): [ReactNode, string[][]] => {
    if (!rows.length || RULE.test(rows[0])) return [rows.length > 0 && <p key={key}>{rows.join(' ')}</p>, []];
    const all = rows.filter((l, n) => n !== 1 || !RULE.test(l)).map(cells);
    const [head, ...rest] = all;
    return [
      <div key={key} className="table" tabIndex={0} role="region" aria-label="Table">
        <table>
          <thead><tr>{head.map((c, n) => <th key={n} scope="col">{inline(c, link)}</th>)}</tr></thead>
          <tbody>{rest.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{inline(c, link)}</td>)}</tr>)}</tbody>
        </table>
      </div>, all];
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i], key = `b${i}`;
    if (!line.trim()) { i++; continue; }
    if (line.startsWith('```')) {
      i++;
      const code = take((l) => !l.startsWith('```'));
      i++;
      const source = code.join('\n'), diagram = /^```mermaid(?:\s+(.*))?$/.exec(line.trimEnd());
      out.push(diagram ? <Diagram key={key} source={source} title={(diagram[1] ?? '').trim()} /> : <pre key={key} tabIndex={0}><code>{source}</code></pre>);
    } else if (/^#{2,3} /.test(line)) {
      const text = line.replace(/^#+ /, '').trim();
      out.push(line.startsWith('###') ? <h3 key={key}>{inline(text, link)}</h3> : <h2 key={key} id={id(text)} tabIndex={-1}>{inline(text, link)}</h2>);
      i++;
    } else if (line.startsWith('>')) {
      const text = take((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join(' ');
      const panel = PANEL.exec(text)?.[1].toLowerCase();
      out.push(panel
        ? <aside key={key} className="note" data-kind={panel} aria-label={panel}><p>{panel !== 'note' && <strong>{panel === 'tip' ? 'Tip: ' : 'Warning: '}</strong>}{inline(text.replace(PANEL, ''), link)}</p></aside>
        : <blockquote key={key}><p>{inline(text, link)}</p></blockquote>);
    } else if (line.startsWith('|')) {
      out.push(table(take((l) => l.startsWith('|')), key)[0]);
    } else if (/^- \[[ x]\] /.test(line)) {
      out.push(
        <ul key={key} className="checks">
          {take((l) => /^- \[[ x]\] /.test(l)).map((l, n) => {
            const done = l[3] === 'x';
            return <li key={n} data-done={done}><span className="box" role="img" aria-label={done ? 'Done' : 'Not done'} /><span>{inline(l.slice(6), link)}</span></li>;
          })}
        </ul>,
      );
    } else if (line.startsWith('- ')) {
      out.push(<ul key={key}>{take((l) => l.startsWith('- ')).map((l, n) => <li key={n}>{inline(l.slice(2), link)}</li>)}</ul>);
    } else if (/^\d+\. /.test(line)) {
      out.push(<ol key={key}>{take((l) => /^\d+\. /.test(l)).map((l, n) => <li key={n}>{inline(l.replace(/^\d+\. /, ''), link)}</li>)}</ol>);
    } else if (/^:::chart\b/.test(line)) {
      i++;
      take((l) => !l.trim());
      const [shown, rows] = table(take((l) => l.startsWith('|')), 'table');
      const after = i;
      take((l) => !l.trim());
      // Without a closing line the chart ends with its table, so the rest of the page is kept.
      if (lines[i]?.trim() === ':::') i++; else i = after;
      out.push(<Boundary key={key} reset={`${line}${JSON.stringify(rows)}`} fallback={shown}><Chart heading={line.slice(8)} rows={rows} table={shown} /></Boundary>);
    } else if (line.startsWith(':::details')) {
      i++;
      const from = i;
      for (let depth = 1; i < lines.length; i++) {
        if (OPENS.test(lines[i])) depth++;
        else if (lines[i].trim() === ':::' && !--depth) break;
      }
      const inner = lines.slice(from, i++);
      out.push(<details key={key}><summary>{line.slice(10).trim() || 'More detail'}</summary><div>{level < 6 ? <Markdown body={inner.join('\n')} link={link} embed={embed} prefix={`${prefix ?? ''}${key}-`} level={level + 1} /> : <p>{inner.join(' ')}</p>}</div></details>);
    } else if (/^@\[(video|api)\]\(.+\)$/.test(line)) {
      const kind = line.startsWith('@[api]') ? 'api' : 'video';
      out.push(<div key={key}>{embed(kind, line.slice(kind.length + 4, -1))}</div>);
      i++;
    } else {
      out.push(<p key={key}>{inline(line, link)}</p>);
      i++;
    }
  }
  return <>{out}</>;
}
