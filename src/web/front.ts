import type { Words } from './state';

/** Reads a Markdown file. The title comes from `title:` at the top, or the first heading, or the name of the file. */
export function readFile(source: string, name: string): Words {
  let body = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), title = '';
  const top = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(body);
  if (top) {
    body = body.slice(top[0].length);
    title = /^title:[ \t]*(.+)$/m.exec(top[1])?.[1].trim().replace(/^(['"])(.*)\1$/, '$2') ?? '';
  }
  body = body.trim();
  const heading = /^# +(.+)(?:\n|$)/.exec(body);
  if (heading && (!title || title === heading[1].trim())) { title = heading[1].trim(); body = body.slice(heading[0].length).trim(); }
  if (!title) { const words = name.replace(/\.[^.]*$/, '').replace(/[-_]+/g, ' ').trim(); title = words.charAt(0).toUpperCase() + words.slice(1); }
  return { title: title || 'Untitled', body };
}
