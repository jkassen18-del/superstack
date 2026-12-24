import { useMemo, useRef, useState } from 'react';
import { Dialog } from './dialogs';
import { Icon } from './icons';
import { buildRequest, MAX_SPEC, problems, snippets, type Api, type Field, type Operation, type Param, type Reply } from './openapi';
import { go, useApp } from './state';

const Method = ({ name }: { name: string }) => <span className="method" data-method={name}>{name}</span>;
const keyOf = (q: Param) => `${q.in} ${q.name}`;
interface Sent { values: Record<string, string>; body: string; reply: Reply; url: string; op: Operation }

/** An endpoint shown inside a page, linked to its reference. */
export function Endpoint({ value }: { value: string }) {
  const { apis } = useApp();
  const [method, path] = value.trim().split(/\s+/);
  const op = apis.flatMap((a) => a.operations).find((o) => o.method === method?.toUpperCase() && o.path === path);
  if (!op) return <p className="endpoint missing"><code>{value}</code><small>This endpoint is not in the API reference.</small></p>;
  return <a className="endpoint" href={`#a-${op.id}`}><Method name={op.method} /><code>{op.path}</code><small>{op.summary}</small><Icon name="chevron" /></a>;
}

export function ApiView({ operation }: { operation?: Operation }) {
  const { apis } = useApp();
  const [picked, setPicked] = useState(apis[0].id);
  const [filter, setFilter] = useState('');
  const [importing, setImporting] = useState(false);
  const [sent, setSent] = useState<Sent[]>([]);
  const api = apis.find((a) => (operation ? a.operations.includes(operation) : a.id === picked)) ?? apis[0];
  const [server, setServer] = useState<Record<string, string>>({});
  const base = server[api.id] ?? api.servers[0];
  const q = filter.trim().toLowerCase();
  const groups = useMemo(() => {
    const by = new Map<string, Operation[]>();
    for (const o of api.operations) if (`${o.method} ${o.path} ${o.summary}`.toLowerCase().includes(q)) by.set(o.tag, [...(by.get(o.tag) ?? []), o]);
    return [...by];
  }, [api, q]);
  return (
    <div className="api" data-open={!!operation}>
      <aside aria-label="Endpoints">
        {apis.length > 1 ? <select aria-label="API" value={api.id} onChange={(e) => { setPicked(e.target.value); go('#api'); }}>{apis.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</select> : <a className="api-name" href="#api">{api.title}</a>}
        <input type="search" aria-label="Filter endpoints" placeholder="Filter endpoints" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <nav aria-label="Endpoints">
          {groups.map(([tag, ops]) => <section key={tag}><h2>{tag}</h2><ul>{ops.map((o) => <li key={o.id}><a href={`#a-${o.id}`} aria-current={o === operation ? 'page' : undefined}><Method name={o.method} /><span>{o.summary}</span></a></li>)}</ul></section>)}
          {!groups.length && <p className="hint">No endpoint matches “{filter}”.</p>}
        </nav>
        <button className="button" onClick={() => setImporting(true)}><Icon name="plus" />Import OpenAPI</button>
      </aside>
      {operation ? <OperationView key={operation.id} op={operation} server={base} sent={sent} onSend={(s) => setSent((all) => [s, ...all].slice(0, 6))} onServer={(s) => setServer({ ...server, [api.id]: s })} servers={api.servers} /> : <Overview api={api} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={(a) => { setPicked(a.id); setFilter(''); }} />}
    </div>
  );
}

function Overview({ api }: { api: Api }) {
  return (
    <div className="api-doc overview">
      <h1>{api.title}</h1>
      {api.version && <p className="hint">Version: {api.version}</p>}
      <p className="intro">{api.about}</p>
      <table className="endpoints"><thead><tr><th scope="col">Endpoint</th><th scope="col">What it does</th></tr></thead>
        <tbody>{api.operations.map((o) => <tr key={o.id}><td><a href={`#a-${o.id}`}><Method name={o.method} /><code>{o.path}</code></a></td><td>{o.summary}</td></tr>)}</tbody></table>
    </div>
  );
}

const Fields = ({ rows }: { rows: Field[] }) => (
  <dl className="fields">{rows.map((f) => <div key={f.name}><dt><code>{f.name}</code>{f.required && <em>required</em>}</dt><dd><small>{f.type}</small>{f.about && <p>{f.about}</p>}</dd></div>)}</dl>
);

function OperationView({ op, server, servers, sent, onSend, onServer }: { op: Operation; server: string; servers: string[]; sent: Sent[]; onSend: (s: Sent) => void; onServer: (s: string) => void }) {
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
        <a className="back" href="#api">All endpoints</a>
        <h1>{op.summary}</h1>
        <p className="address"><Method name={op.method} /><code>{op.path}</code></p>
        {op.about && <p className="intro">{op.about}</p>}
        <p className="hint">{op.secured ? 'Needs a token. It acts as the person who created it.' : 'Works without signing in.'}</p>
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
            <button className="button primary" disabled={!chosen}>Get example response</button>
            <p className="hint">Nothing leaves this page. Live requests are not connected yet.</p>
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
        {!!sent.length && <div className="recent"><h2>Recent</h2><ul>{sent.map((s, i) => <li key={i}><button onClick={() => { if (s.op.id === op.id) { setValues(s.values); setBody(s.body); setStatus(s.reply.status); setReply(s.reply); setTab('try'); } else go(`#a-${s.op.id}`); }}><Method name={s.op.method} /><span>{s.url}</span><Status code={s.reply.status} /></button></li>)}</ul></div>}
      </section>
    </>
  );
}

const Status = ({ code }: { code: string }) => <span className="status" data-color={{ 2: 'green', 3: 'blue', 4: 'amber', 5: 'red' }[code[0]] ?? 'grey'}>{code}</span>;

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (api: Api) => void }) {
  const { addApi, notify } = useApp();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const load = (source: string) => {
    try { const api = addApi(source); onDone(api); notify(`Imported ${api.operations.length} endpoint${api.operations.length === 1 ? '' : 's'}`); onClose(); go('#api'); } catch (e) { setError(e instanceof RangeError ? 'This specification is nested too deeply to show.' : (e as Error).message); }
  };
  return (
    <Dialog title="Import an OpenAPI specification" onClose={onClose}>
      <label className="field">Choose a .json file<input type="file" accept=".json,application/json" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > MAX_SPEC) return setError('This file is over 1 MB. Split it into smaller specifications.'); load(await f.text()); }} /></label>
      <label className="field">Or paste it here<textarea rows={8} value={text} spellCheck={false} placeholder='{ "openapi": "3.1.0", … }' onChange={(e) => { setText(e.target.value); setError(''); }} /></label>
      {error && <p className="errors" role="alert">{error}</p>}
      <p className="hint">Read in your browser and kept until you reload. References to other files are ignored.</p>
      <footer><button className="button" onClick={onClose}>Cancel</button><button className="button primary" disabled={!text.trim()} onClick={() => load(text)}>Import</button></footer>
    </Dialog>
  );
}
