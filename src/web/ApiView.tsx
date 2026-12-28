import { useMemo, useRef, useState } from 'react';
import type { ApiLine, ApiText } from '../shared/answers';
import { go } from './address';
import { ApiFileDialog, plural } from './ApiFile';
import { ask } from './api';
import { ConfirmDialog, Level, ShareDialog } from './dialogs';
import { Method } from './endpoints';
import { Icon } from './icons';
import { MainButton } from './MainButton';
import { buildRequest, parseSpec, problems, snippets, type Api, type Field, type Operation, type Param, type Reply } from './openapi';
import { useAnswer, useApp, when } from './state';

const keyOf = (q: Param) => `${q.in} ${q.name}`;
interface Sent { values: Record<string, string>; body: string; reply: Reply; url: string; op: Operation }

/** The reference of one API. `endpoint` is the one that is open. */
export function ApiView({ api, endpoint, again }: { api: ApiText; endpoint?: string; /** Reads the API again after a change. */ again: () => void }) {
  const team = useApp().team(api.team), siblings = useAnswer<{ apis: ApiLine[] }>(`/apis?team=${api.team}`).value?.apis ?? [];
  const [filter, setFilter] = useState(''), [sent, setSent] = useState<Sent[]>([]), [server, setServer] = useState<string>();
  /** The server refuses a file that it cannot read, so a fault here comes from a newer version of this app. */
  const read = useMemo((): Api | undefined => { try { return parseSpec(api.source); } catch { return undefined; } }, [api.source]);
  const q = filter.trim().toLowerCase();
  const groups = useMemo(() => {
    const by = new Map<string, Operation[]>();
    for (const o of read?.operations ?? []) if (`${o.method} ${o.path} ${o.summary}`.toLowerCase().includes(q)) by.set(o.tag, [...(by.get(o.tag) ?? []), o]);
    return [...by];
  }, [read, q]);
  if (!read) return <div className="blank"><h1>This API cannot be shown</h1><p>Its file cannot be read any more. Reload the page, or ask an editor of {team.name} to add it again.</p><a className="button" href={`/d/${team.id}/apis`}>All APIs of {team.name}</a></div>;
  const home = `/a/${api.id}`, operation = read.operations.find((o) => o.id === endpoint), chosen = server && read.servers.includes(server) ? server : read.servers[0];
  return (
    <div className="api" data-open={!!endpoint}>
      <aside aria-label="Endpoints">
        <a className="up" href={`/d/${api.team}/apis`}><Icon name="chevron" />{team.name} APIs</a>
        {siblings.length > 1 ? <select aria-label="API" value={api.id} onChange={(e) => go(`/a/${e.target.value}`)}>{siblings.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</select> : <a className="api-name" href={home}>{api.title}</a>}
        <input type="search" aria-label="Filter endpoints" placeholder="Filter endpoints" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <nav aria-label="Endpoints">
          {groups.map(([tag, ops]) => <section key={tag}><h2>{tag}</h2><ul>{ops.map((o) => <li key={o.id}><a href={`${home}/${o.id}`} aria-current={o === operation ? 'page' : undefined}><Method name={o.method} /><span>{o.summary}</span></a></li>)}</ul></section>)}
          {!groups.length && <p className="hint">No endpoint matches “{filter}”.</p>}
        </nav>
      </aside>
      {operation ? <OperationView key={operation.id} op={operation} home={home} link={`@[api](${operation.method} ${operation.path} in ${api.id})`} server={chosen} sent={sent} onSend={(s) => setSent((all) => [s, ...all].slice(0, 6))} onServer={setServer} servers={read.servers} />
        : endpoint ? <div className="api-doc overview"><h1>This endpoint is not in the API</h1><p className="intro">A newer file may have left it out.</p><a className="button" href={home}>All endpoints of {api.title}</a></div>
          : <Overview api={api} read={read} again={again} />}
    </div>
  );
}

function Overview({ api, read, again }: { api: ApiText; read: Api; again: () => void }) {
  const app = useApp(), team = app.team(api.team), close = () => setOpen(undefined);
  const [open, setOpen] = useState<'share' | 'file' | 'trash'>();
  return (
    <div className="api-doc overview">
      <h1>{api.title}</h1>
      <div className="api-meta">
        <Level level={api.visibility} team={team.name} mine={api.author === app.person?.id} />{api.release && <small>Version {api.release}</small>}<small>{plural(api.size)}</small><small>Updated <time dateTime={api.updated}>{when(api.updated)}</time></small>
      </div>
      {!!api.allowed.length && <div className="api-meta">
        {api.allowed.includes('shareMember') && <button className="button" onClick={() => setOpen('share')}><Icon name="share" />Share</button>}
        {api.allowed.includes('change') && <button className="button" onClick={() => setOpen('file')}><Icon name="file" />Replace the file</button>}
        {api.allowed.includes('trash') && <button className="button" onClick={() => setOpen('trash')}><Icon name="trash" />Move to trash</button>}
      </div>}
      {read.about && <p className="intro">{read.about}</p>}
      <table className="endpoints"><thead><tr><th scope="col">Endpoint</th><th scope="col">What it does</th></tr></thead>
        <tbody>{read.operations.map((o) => <tr key={o.id}><td><a href={`/a/${api.id}/${o.id}`}><Method name={o.method} /><code>{o.path}</code></a></td><td>{o.summary}</td></tr>)}</tbody></table>
      {open === 'share' && <ShareDialog what={{ ...api, at: `/apis/${api.id}`, version: api.version! }} team={team} onChanged={again} onClose={close} />}
      {open === 'file' && <ApiFileDialog team={team} replaces={api} onClose={close} onDone={again} />}
      {open === 'trash' && <ConfirmDialog title={`Move “${api.title}” to the trash?`} about={`Nobody can read it there, and links to its endpoints stop working. You can bring it back from the trash of ${team.name}, but without the people it was shared with.`} action="Move to trash" onClose={close}
        run={async () => { await ask('POST', `/apis/${api.id}/trash`); app.notify('Moved to the trash'); go(`/d/${team.id}/apis`); }} />}
    </div>
  );
}

const Fields = ({ rows }: { rows: Field[] }) => (
  <dl className="facts">{rows.map((f) => <div key={f.name}><dt><code>{f.name}</code>{f.required && <em>required</em>}</dt><dd><small>{f.type}</small>{f.about && <p>{f.about}</p>}</dd></div>)}</dl>
);

function OperationView({ op, home, link, server, servers, sent, onSend, onServer }: { op: Operation; home: string; /** Markdown that shows this endpoint in a page of any team. */ link: string; server: string; servers: string[]; sent: Sent[]; onSend: (s: Sent) => void; onServer: (s: string) => void }) {
  const { notify } = useApp();
  const last = sent.find((s) => s.op.id === op.id);
  const [values, setValues] = useState<Record<string, string>>(() => last?.values ?? Object.fromEntries(op.params.map((q) => [keyOf(q), q.example])));
  const [body, setBody] = useState(last?.body ?? op.body?.example ?? '');
  const [status, setStatus] = useState(op.replies[0]?.status ?? '');
  const [reply, setReply] = useState<Reply>();
  const [tab, setTab] = useState<'try' | 'code'>('try');
  const [language, setLanguage] = useState<keyof typeof snippets>('curl');
  const [errors, setErrors] = useState<string[]>([]);
  const result = useRef<HTMLDivElement>(null);
  const request = buildRequest(op, server, values, body);
  const code = snippets[language](request);
  const chosen = op.replies.find((r) => r.status === status);
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); notify('Copied'); } catch { notify('Your browser blocked copying'); } };
  const send = () => {
    const found = problems(op, values, body);
    setErrors(found);
    if (found.length || !chosen) return;
    setReply(chosen);
    onSend({ values, body, reply: chosen, url: request.url, op });
    requestAnimationFrame(() => result.current?.scrollIntoView({ block: 'nearest' }));
  };
  return (
    <>
      <div className="api-doc">
        <a className="back" href={home}>All endpoints</a>
        <h1>{op.summary}</h1>
        <p className="address"><Method name={op.method} /><code>{op.path}</code><button className="text-button" onClick={() => void copy(link)}>Copy for a page</button></p>
        {op.about && <p className="intro">{op.about}</p>}
        <p className="hint">{op.secured ? 'Needs a token or another way to sign in.' : 'Works without signing in.'}</p>
        {!!op.params.length && <section><h2>Parameters</h2><Fields rows={op.params.map((q) => ({ name: q.name, type: `${q.type}, in ${q.in}`, required: q.required, about: q.about }))} /></section>}
        {!!op.body?.fields.length && <section><h2>Request body</h2><Fields rows={op.body.fields} /></section>}
        <section><h2>Responses</h2>{op.replies.map((r) => <details key={r.status}><summary><Status code={r.status} />{r.about}</summary><div>{r.fields.length ? <Fields rows={r.fields} /> : <p className="hint">No body is described.</p>}</div></details>)}</section>
      </div>
      <section className="console" aria-label="Request console">
        <div className="site-bar"><div role="group" aria-label="Console view"><button aria-pressed={tab === 'try'} onClick={() => setTab('try')}>Try it</button><button aria-pressed={tab === 'code'} onClick={() => setTab('code')}>Code</button></div></div>
        {tab === 'try' ? (
          <form noValidate onSubmit={(e) => { e.preventDefault(); send(); }}>
            <label className="line"><span>Server</span><select value={server} onChange={(e) => onServer(e.target.value)}>{servers.map((s) => <option key={s}>{s}</option>)}</select></label>
            {op.params.map((q) => <label className="line" key={keyOf(q)}><span>{q.name}{q.required && <em> required</em>}</span><input value={values[keyOf(q)] ?? ''} aria-required={q.required} autoComplete="off" spellCheck={false} onChange={(e) => setValues({ ...values, [keyOf(q)]: e.target.value })} /></label>)}
            {op.body && <label className="line stack"><span>Body</span><textarea rows={Math.min(12, body.split('\n').length + 1)} value={body} spellCheck={false} onChange={(e) => setBody(e.target.value)} /></label>}
            <label className="line"><span>Show example</span><select value={status} onChange={(e) => setStatus(e.target.value)}>{op.replies.map((r) => <option key={r.status} value={r.status}>{r.status} {r.about.slice(0, 48)}</option>)}</select></label>
            {!!errors.length && <ul className="errors" role="alert">{errors.map((x) => <li key={x}>{x}</li>)}</ul>}
            <MainButton text="Get example response" disabled={!chosen} />
            <p className="hint">Nothing leaves this page. The answer is the example in the file. To send the request yourself, copy the code.</p>
          </form>
        ) : (
          <div className="code">
            <div className="site-bar"><div role="group" aria-label="Language">{(Object.keys(snippets) as (keyof typeof snippets)[]).map((l) => <button key={l} aria-pressed={language === l} onClick={() => setLanguage(l)}>{l}</button>)}</div><button className="button" onClick={() => void copy(code)}>Copy</button></div>
            <pre tabIndex={0} aria-label={`${language} code`}><code>{code}</code></pre>
          </div>
        )}
        {reply && tab === 'try' && (
          <div className="reply" ref={result} role="region" aria-label="Example response">
            <header><Status code={reply.status} /><span>Example response</span>{reply.example !== undefined && <button className="text-button" onClick={() => void copy(JSON.stringify(reply.example, null, 2))}>Copy</button>}</header>
            {reply.example !== undefined ? <pre tabIndex={0}><code>{typeof reply.example === 'string' ? reply.example : JSON.stringify(reply.example, null, 2)}</code></pre> : <p className="hint">This response has no body.</p>}
          </div>
        )}
        {!!sent.length && <div className="recent"><h2>Recent</h2><ul>{sent.map((s, i) => <li key={i}><button onClick={() => { if (s.op.id === op.id) { setValues(s.values); setBody(s.body); setStatus(s.reply.status); setReply(s.reply); setTab('try'); } else go(`${home}/${s.op.id}`); }}><Method name={s.op.method} /><span>{s.url}</span><Status code={s.reply.status} /></button></li>)}</ul></div>}
      </section>
    </>
  );
}

const Status = ({ code }: { code: string }) => <span className="status" data-color={{ 2: 'green', 3: 'blue', 4: 'amber', 5: 'red' }[code[0]] ?? 'grey'}>{code}</span>;
