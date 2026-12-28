import { useState } from 'react';
import type { FileKind } from '../shared/files';
import { fileIn } from '../shared/parse';
import { Icon } from './icons';

const WORDS = { image: 'image', video: 'video', file: 'file' };

/** An image, video or file in a page. The server gives it only to people who can read the page. */
export function Embedded({ kind, value }: { kind: FileKind; value: string }) {
  const { id, words } = fileIn(value), [lost, setLost] = useState<string>();
  if (!id || lost === id) return <p className="missing-file"><Icon name={kind} size={18} /><span>{words && <strong>{words} </strong>}This {WORDS[kind]} is not available.</span></p>;
  const src = `/api/files/${id}`, fail = () => setLost(id);
  if (kind === 'image') return <img className="picture" src={src} alt={words} loading="lazy" onError={fail} />;
  if (kind === 'video') return <figure className="film"><video src={src} controls preload="metadata" playsInline aria-label={words || 'Video'} onError={fail} />{words && <figcaption>{words}</figcaption>}</figure>;
  return <a className="file" href={src} download><Icon name="file" size={18} /><strong>{words || 'File'}</strong><small>Download</small></a>;
}
