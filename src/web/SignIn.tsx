import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { at } from './address';
import { MainButton } from './MainButton';
import { focusSoon, HEADING } from './state';

interface Me { person: { name: string; email: string | null; admin: boolean } | null; fresh?: boolean }
interface Account { passkeys: { id: string; name: string | null; created: string | null; backed_up: number }[]; codes: number }
type Step = 'sign-in' | 'join' | 'recover' | 'setup';

class Failed extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function ask<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, { method, ...(method !== 'GET' && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }) }).catch(() => { throw new Failed('There is no connection. Try again.', 0); });
  const answer = await res.json().catch(() => undefined) as (T & { error?: string }) | undefined;
  // A host that only serves files answers with a page.
  if (res.ok && !answer) throw new Failed('Something went wrong. Try again.', 404);
  if (!res.ok || !answer) throw new Failed(answer?.error ?? 'Something went wrong. Try again.', res.status);
  return answer;
}

/** The browser closes its passkey window with the same error for "cancelled" and "took too long". */
async function device<T>(use: () => Promise<T | null>): Promise<T> {
  try {
    const made = await use();
    if (made) return made;
  } catch (e) {
    if ((e as Error).name === 'InvalidStateError') throw new Failed('This device already has a passkey for this account.', 0);
    if ((e as Error).name !== 'NotAllowedError') throw e;
  }
  throw new Failed('No passkey was used. Try again.', 0);
}
async function register() {
  const options = await ask<PublicKeyCredentialCreationOptionsJSON>('GET', '/auth/passkey/generate-register-options');
  const made = await device(() => navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) })) as PublicKeyCredential;
  await ask('POST', '/auth/passkey/verify-registration', { response: made.toJSON() });
}
async function authenticate() {
  const options = await ask<PublicKeyCredentialRequestOptionsJSON>('GET', '/auth/passkey/generate-authenticate-options');
  const used = await device(() => navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) })) as PublicKeyCredential;
  await ask('POST', '/auth/passkey/verify-authentication', { response: used.toJSON() });
}

/** The secret of an invitation is after the `#`, which a browser does not send to a server or to another site. */
const start = (): { step: Step; token: string } => {
  const place = window.location.hash.slice(1), token = /^[0-9a-f]{64}$/.exec(place)?.[0] ?? '';
  return { step: token ? 'join' : place === 'recover' || place === 'setup' ? place : 'sign-in', token };
};

const Field = ({ label, hint, ...rest }: { label: string; hint?: string; name: string; type?: string; autoComplete?: string; required?: boolean }) => (
  <label><span>{label}</span><input {...rest} />{hint && <small>{hint}</small>}</label>
);

export function SignIn() {
  const [me, setMe] = useState<Me>();
  const [off, setOff] = useState<string>();
  const [account, setAccount] = useState<Account>();
  const [{ step, token }, setStep] = useState(start);
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  /** A claim was given: the form is done, and only the passkey is missing. */
  const [claimed, setClaimed] = useState(false);

  async function load() {
    try {
      const now = await ask<Me>('GET', '/session'), more = now.person ? await ask<Account>('GET', '/account') : undefined;
      if (alive.current) { setMe(now); setAccount(more); setOff(undefined); }
    } catch (e) {
      if (alive.current) setOff(e instanceof Failed && e.status !== 404 ? e.message : 'Sign-in is not set up on this site. Everything here is sample content.');
    }
  }
  useEffect(() => {
    alive.current = true;
    // The secret of an invitation must not stay in the address bar or the history.
    if (token || step !== 'sign-in') window.history.replaceState(null, '', window.location.pathname);
    void load();
    return () => { alive.current = false; };
  }, []);

  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); } catch (e) {
      if (!(e instanceof Failed)) console.error(e);
      if (alive.current) setError(e instanceof Failed ? e.message : 'This browser could not use a passkey.');
    } finally { if (alive.current) setBusy(false); }
  }
  const go = (next: Step) => { setStep({ step: next, token: '' }); setClaimed(false); setError(''); focusSoon(HEADING, true); };
  const enter = async () => { await register(); setClaimed(false); setStep({ step: 'sign-in', token: '' }); await load(); focusSoon(HEADING, true); };
  /** A change to how someone signs in needs a recent sign-in, so an older session asks for the passkey first. */
  const confirmed = async (work: () => Promise<unknown>) => { if (!me?.fresh) await authenticate(); await work(); await load(); };

  const submit = (path: string, extra: Record<string, string> = {}) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const given = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]).filter(([, v]) => v));
    void run(async () => { await ask('POST', path, { ...given, ...extra }); setClaimed(true); await enter(); });
  };
  const frame = (title: string, children: ReactNode) => (
    <div className="blank sign-in"><h1>{title}</h1>{children}<p role="alert" className="errors">{error}</p></div>
  );
  const make = (text: string) => <MainButton text={busy ? 'Waiting for your device' : text} disabled={busy} />;

  if (off) return frame('Sign in', <><p>{off}</p><a className="button" href={at('/home')}>Go to home</a></>);
  if (!me) return frame('Sign in', <p role="status">Loading</p>);
  if (claimed) return frame('Create your passkey', <><p>Your device asks for your PIN, fingerprint or face. This works for ten minutes.</p><MainButton text="Create passkey" disabled={busy} onClick={() => void run(enter)} /></>);

  if (me.person && !token) return frame('Your account', <>
    <p>Signed in as {me.person.name} ({me.person.email}).</p>
    <section><h2>Passkeys</h2>{(account?.passkeys.length ?? 0) > 1 && <p>Removing one signs you out everywhere else.</p>}
      <ul>{account?.passkeys.map((key, i) => <li key={key.id}><span>{key.name ?? `Passkey ${i + 1}`}<small>{key.created ? `Added ${new Date(key.created).toLocaleDateString()}. ` : ''}{key.backed_up ? 'Synced between your devices' : 'On one device only'}</small></span>
        {account.passkeys.length > 1 && <button className="text-button" disabled={busy} aria-label={`Remove ${key.name ?? `passkey ${i + 1}`}`} onClick={() => void run(() => confirmed(() => ask('DELETE', `/account/passkeys/${key.id}`)))}>Remove</button>}</li>)}</ul>
      <button className="button" disabled={busy} onClick={() => void run(() => confirmed(register))}>Add a passkey</button>
    </section>
    <section><h2>Recovery codes</h2>
      {codes ? <><p>Keep these somewhere safe. They are shown only now. Each one works once.</p><ul className="codes">{codes.map((x) => <li key={x}><code>{x}</code></li>)}</ul></>
        : <p>{account?.codes ? `You have ${account.codes} left. New codes replace them.` : 'You have none. Make new ones now: without them, only an admin can help when you lose your passkeys.'}</p>}
      <button className="button" disabled={busy} onClick={() => void run(() => confirmed(async () => setCodes((await ask<{ codes: string[] }>('POST', '/account/codes')).codes)))}>Make new codes</button>
    </section>
    <section><h2>Sessions</h2>
      <button className="button" disabled={busy} onClick={() => void run(async () => { await ask('POST', '/account/sessions/end-others'); })}>Sign out everywhere else</button>{' '}
      <button className="button" disabled={busy} onClick={() => void run(async () => { await ask('POST', '/auth/sign-out'); setCodes(undefined); setStep({ step: 'sign-in', token: '' }); await load(); focusSoon(HEADING, true); })}>Sign out</button>
    </section>
  </>);

  if (step === 'join') return frame('Join', <>
    <p>Enter the address that the invitation was sent to. Then your device makes a passkey, so there is no password.</p>
    <form onSubmit={submit('/join', { token })}>
      <Field label="Email" name="email" type="email" autoComplete="email" required /><Field label="Name" name="name" autoComplete="name" hint="Leave empty if you already have an account." />{make('Continue')}
    </form></>);
  if (step === 'recover') return frame('Use a recovery code', <>
    <p>You then make a new passkey. Your old passkeys and your other codes stop working, and every session ends.</p>
    <form onSubmit={submit('/recover')}>
      <Field label="Email" name="email" type="email" autoComplete="email" required /><Field label="Recovery code" name="code" autoComplete="off" required />{make('Continue')}
    </form><button className="text-button" onClick={() => go('sign-in')}>Back to sign in</button></>);
  if (step === 'setup') return frame('Set up Super Stack', <>
    <p>This makes the first admin. It works once, with the setup secret of this site.</p>
    <form onSubmit={submit('/setup')}>
      <Field label="Setup secret" name="secret" type="password" autoComplete="off" required /><Field label="Name" name="name" autoComplete="name" required /><Field label="Email" name="email" type="email" autoComplete="email" required />{make('Continue')}
    </form></>);
  return frame('Sign in', <>
    <p>Use the passkey on this device, your phone or a security key.</p>
    <MainButton text={busy ? 'Waiting for your device' : 'Sign in with a passkey'} disabled={busy} onClick={() => void run(async () => { await authenticate(); await load(); focusSoon(HEADING, true); })} />
    <button className="text-button" onClick={() => go('recover')}>Use a recovery code</button>
    <p>New here? Ask an admin for an invitation.</p></>);
}
