import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApiLine, ApiText, TeamLine } from '../shared/answers';
import { MAX_SPEC, outline } from '../shared/openapi';
import type { Visibility } from '../shared/policy';
import { go } from './address';
import { ask } from './api';
import { Actions, Dialog, Level } from './dialogs';
import { MainButton } from './MainButton';
import { levels, useApp, writes } from './state';

export const plural = (n: number) => `${n} endpoint${n === 1 ? '' : 's'}`;

/** The APIs of one team site that this person can open. */
export function TeamApis({ team, apis, problem, again }: { team: TeamLine; apis?: ApiLine[]; problem?: string; again: () => void }) {
  const { person } = useApp(), [adding, setAdding] = useState(false);
  return (
    <section>
      <h2>APIs</h2>
      {!!apis?.length && <ul className="page-list api-list">{apis.map((api) => (
        <li key={api.id}><a href={`/a/${api.id}`}><i style={{ background: team.color }} /><strong>{api.title}</strong><Level level={api.visibility} mine={api.author === person?.id} /><small>{plural(api.size)}</small></a></li>
      ))}</ul>}
      {!apis?.length && <p className="hint" role="status">{problem ?? (!apis ? 'Loading' : writes(team.role) ? 'No API is here yet. Add an OpenAPI file, and people can look up its endpoints and link to them from pages.' : 'There is no API here that you can read.')}</p>}
      {problem && <button className="button" onClick={again}>Try again</button>}
      {writes(team.role) && <MainButton text="Add an API" onClick={() => setAdding(true)} />}
      {adding && <ApiFileDialog team={team} onClose={() => setAdding(false)} />}
    </section>
  );
}

/** Adds an API from a file or pasted text, or puts a newer file in the place of `replaces`. The server checks the file too. */
export function ApiFileDialog({ team, replaces, onDone, onClose }: { team: TeamLine; replaces?: ApiText; onDone?: () => void; onClose: () => void }) {
  const { notify } = useApp();
  const [level, setLevel] = useState<Visibility>('team');
  const [source, setSource] = useState(''), [pasted, setPasted] = useState(''), [error, setError] = useState('');
  /** The file being read. Closing the dialog, choosing another file or typing stops it. */
  const reading = useRef<File>(undefined), open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; reading.current = undefined; }; }, []);
  const read = async (file?: File) => {
    reading.current = file;
    setError(''); setSource(''); setPasted('');
    if (!file) return;
    if (file.size > MAX_SPEC) return setError('This file is over 1 MB. Split it into smaller specifications.');
    const text = await file.text().catch(() => undefined);
    if (reading.current !== file) return;
    if (text === undefined) setError('This file could not be read. Try again.'); else setSource(text);
  };
  const found = useMemo(() => { if (!source.trim()) return {}; try { return { file: outline(source) }; } catch (e) { return { fault: (e as Error).message }; } }, [source]);
  /** Links in pages name a method and a path. */
  const lost = useMemo(() => {
    if (!replaces || !found.file) return 0;
    const now = new Set(found.file.endpoints.map((x) => `${x.method} ${x.path}`));
    try { return outline(replaces.source).endpoints.filter((x) => !now.has(`${x.method} ${x.path}`)).length; } catch { return 0; }
  }, [replaces, found]);
  const run = async () => {
    const { id } = replaces ? await ask('PUT', `/apis/${replaces.id}`, { version: replaces.version, source }).then(() => replaces) : await ask<{ id: string }>('POST', '/apis', { team: team.id, visibility: level, source });
    // Someone who closed the dialog too late to stop it still hears that it is there.
    notify(replaces ? 'File replaced' : `${found.file!.title} added`, open.current ? undefined : { label: 'Open', run: () => go(`/a/${id}`) });
    onDone?.();
    if (!open.current) return;
    onClose();
    if (!replaces) go(`/a/${id}`);
  };
  return (
    <Dialog title={replaces ? `Replace the file of “${replaces.title}”` : `Add an API to ${team.name}`} onClose={onClose}>
      <label className="field">OpenAPI 3 file, in JSON<input type="file" accept=".json,application/json" onChange={(e) => void read(e.target.files?.[0])} /></label>
      <label className="field">Or paste it here<textarea rows={6} value={pasted} spellCheck={false} placeholder='{ "openapi": "3.1.0", … }' onChange={(e) => { reading.current = undefined; setPasted(e.target.value); setSource(e.target.value); setError(''); }} /></label>
      {!replaces && <label className="field">Who can read it<select value={level} onChange={(e) => setLevel(e.target.value as Visibility)}>{(Object.keys(levels) as Visibility[]).filter((l) => l !== 'public' || team.role === 'owner').map((l) => <option key={l} value={l}>{l === 'team' ? `Everyone in ${team.name}` : `${levels[l].label}: ${levels[l].about.toLowerCase()}`}</option>)}</select></label>}
      <p className="hint" role="status">{found.file ? `${found.file.title}, ${plural(found.file.endpoints.length)}.${lost ? ` ${plural(lost)} of the old file ${lost === 1 ? 'is' : 'are'} not in it. Links to ${lost === 1 ? 'it' : 'them'} stop working.` : ''}` : 'The file is kept as it is, so leave passwords and keys out of its examples. References to other files are ignored.'}</p>
      <Actions text={replaces ? 'Replace' : 'Add'} busyText={replaces ? 'Replacing' : 'Adding'} disabled={!found.file} onClose={onClose} run={run}>{(error || found.fault) && <p className="errors" role="alert">{error || found.fault}</p>}</Actions>
    </Dialog>
  );
}
