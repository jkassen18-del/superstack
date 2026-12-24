import type { ReactNode } from 'react';

/**
 * Preview renderer. It builds React elements from a short list of blocks and never
 * injects HTML, so markup in a page is shown as text (decision 0002).
 */
export type LinkRenderer = (title: string, label: string, key: string) => ReactNode;
/** Draws `@[video](title)` and `@[api](GET /path)`. */
export type EmbedRenderer = (kind: 'video' | 'api', value: string) => ReactNode;

const STATUS = /^\{status:([^|}]+)(?:\|(grey|blue|green|amber|red))?\}$/;
const PANEL = /^\[!(NOTE|TIP|WARNING)\]\s*/;

const INLINE = /(\{status:[^}]+\}|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;

export const safeHref = (href: string) => (/^(https:\/\/|mailto:|#)/i.test(href) ? href : undefined);
export const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const headings = (body: string) =>
  body.replace(/```[\s\S]*?```/g, '').split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3).trim());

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

const cells = (row: string) => row.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function Markdown({ body, link, embed }: { body: string; link: LinkRenderer; embed: EmbedRenderer }) {
  const lines = body.split('\n');
  const out: ReactNode[] = [];
  const take = (test: (line: string) => boolean) => {
    const found: string[] = [];
    while (i < lines.length && test(lines[i])) found.push(lines[i++]);
    return found;
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i], key = `b${i}`;
    if (!line.trim()) { i++; continue; }
    if (line.startsWith('```')) {
      i++;
      const code = take((l) => !l.startsWith('```'));
      i++;
      out.push(<pre key={key} tabIndex={0}><code>{code.join('\n')}</code></pre>);
    } else if (/^#{2,3} /.test(line)) {
      const text = line.replace(/^#+ /, '').trim();
      out.push(line.startsWith('###') ? <h3 key={key}>{inline(text, link)}</h3> : <h2 key={key} id={`h-${slug(text)}`} tabIndex={-1}>{inline(text, link)}</h2>);
      i++;
    } else if (line.startsWith('>')) {
      const text = take((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join(' ');
      const panel = PANEL.exec(text)?.[1].toLowerCase();
      out.push(panel
        ? <aside key={key} className="note" data-kind={panel} aria-label={panel}><p>{panel !== 'note' && <strong>{panel === 'tip' ? 'Tip: ' : 'Warning: '}</strong>}{inline(text.replace(PANEL, ''), link)}</p></aside>
        : <blockquote key={key}><p>{inline(text, link)}</p></blockquote>);
    } else if (line.startsWith('|')) {
      const rows = take((l) => l.startsWith('|')).filter((l) => !/^\|[\s|:-]+\|$/.test(l)).map(cells);
      const [head, ...rest] = rows;
      out.push(
        <div key={key} className="table" tabIndex={0} role="region" aria-label="Table">
          <table>
            <thead><tr>{head.map((c, n) => <th key={n} scope="col">{inline(c, link)}</th>)}</tr></thead>
            <tbody>{rest.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{inline(c, link)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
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
    } else if (line.startsWith(':::details')) {
      i++;
      const inner = take((l) => l.trim() !== ':::');
      i++;
      out.push(<details key={key}><summary>{line.slice(10).trim() || 'More detail'}</summary><div><Markdown body={inner.filter((l) => !l.startsWith(':::')).join('\n')} link={link} embed={embed} /></div></details>);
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
