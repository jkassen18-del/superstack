import { useState } from 'react';
import type { Asking } from '../shared/answers';
import { leaveFor } from './address';
import { ask, confirm, Failed } from './api';
import { MainButton } from './MainButton';
import { useAnswer, useApp } from './state';

/** Where a person decides whether an assistant may act for them. Nothing here is ever decided for them (T36). */
export function ConnectScreen() {
  const { person } = useApp(), search = window.location.search;
  const { value, problem } = useAnswer<Asking | { to: string; name: string }>(person ? `/connect${search}` : undefined);
  const [drafts, setDrafts] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');

  async function answer(allow: boolean) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (allow) await confirm();
      leaveFor((await ask<{ to: string }>('POST', '/connect', { ask: Object.fromEntries(new URLSearchParams(search)), allow, drafts })).to);
    } catch (e) {
      if (!(e instanceof Failed)) console.error(e);
      setError(e instanceof Failed ? e.message : 'This browser could not use a passkey.');
      setBusy(false);
    }
  }

  if (!person) return <div className="blank sign-in"><h1>Connect an assistant</h1><p>An assistant asks to work with your pages. Sign in first, and then you can decide.</p><MainButton text="Sign in" href="/sign-in" /></div>;
  if (!value && problem === undefined) return <p className="blank wait" role="status">Loading</p>;
  if (!value) return <div className="blank sign-in"><h1>This assistant cannot connect</h1><p>{problem}</p><a className="button" href="/">Go to home</a></div>;
  if ('to' in value) return <div className="blank sign-in"><h1>{value.name} cannot connect</h1><p>It asked in a way that this site does not accept. Go back to it and try again.</p><button className="button" onClick={() => leaveFor(value.to)}>Go back to {value.name}</button></div>;
  return (
    <div className="blank sign-in"><h1>Connect {value.name}?</h1>
      <p>It is from <strong>{value.host}</strong>, and it will act for you, {person.name}. What it reads is sent there.</p>
      <section><h2>What it can always do</h2><p>Search and read every page that you can read, including your private published pages.</p></section>
      {value.drafts && <section><h2>What you can add</h2><label className="choice"><input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} /><span>Work with private drafts<small>It can write new drafts, and read and change the ones that only you have ever been able to open.</small></span></label></section>}
      <section><h2>What it can never do</h2><p>Publish, share or delete a page, or change who can see one.</p></section>
      {value.local
        ? <p className="caution"><strong>This one runs on your computer.</strong> Any program on it could ask like this. Continue only if you started it yourself just now.</p>
        : <p>Your answer goes to {value.back}.</p>}
      <p role="alert" className="errors">{error}</p>
      <div className="answers"><MainButton text={busy ? 'Waiting' : `Connect ${value.name}`} disabled={busy} onClick={() => void answer(true)} /><button className="button" disabled={busy} onClick={() => void answer(false)}>Do not connect</button></div>
    </div>
  );
}
