import { Suspense, useState } from 'react';
import { at } from './address';
import { Boundary } from './Boundary';
import { GraphView } from './GraphView';
import { MainButton } from './MainButton';
import { focusSoon, useApp } from './state';
import { lead, useDoc, VisualEditor } from './views';
import { SITE } from './website';

/** The front page of the website: a real page that a visitor can change on the spot. */
export function Welcome() {
  const { published, teams, team, changePage } = useApp();
  const pages = published.filter((x) => x.team === SITE), page = pages.find((x) => x.id === 'about'), rest = pages.filter((x) => x.id !== 'about');
  const doc = useDoc(SITE);
  const [editing, setEditing] = useState(false);
  const turn = (on: boolean) => { setEditing(on); if (!on) focusSoon('#edit-sheet', true); };
  /** The editor loads when it is first needed, so moving to it waits until it is there. */
  const ready = (text: HTMLElement) => { document.getElementById('sheet')?.scrollIntoView({ block: 'start' }); text.focus({ preventScroll: true }); };
  return (
    <div className="welcome">
      <section className="welcome-top">
        <div>
          <h1>One place for what your teams know</h1>
          <p>Super Stack gives every team its own site, links their pages together and shows who can read each one. This website is made with it.</p>
          <div className="welcome-do">{page && <MainButton text="Edit this website" onClick={() => turn(true)} />}<a className="button" href={at('/home')}>Look around a sample organisation</a></div>
        </div>
        <GraphView pages={pages} teams={teams} label="Pages of this website and the links between them" />
      </section>
      {page && (
        <section className="live-page" id="sheet" aria-label={page.title}>
          <header><strong>{page.title}</strong><span className="hint" role="status">{editing ? 'You are editing. Changes stay in this tab.' : ''}</span>
            {editing ? <button className="button" onClick={() => turn(false)}>Done</button> : <button className="button" id="edit-sheet" onClick={() => turn(true)}>Edit</button>}</header>
          {editing ? (
            <Boundary reset="" fallback={<p className="hint wide">This page cannot be shown in the editor.</p>}>
              <Suspense fallback={<p className="hint wide" role="status">Opening the editor</p>}><VisualEditor onReady={ready} body={page.body} onChange={(body) => changePage(page.id, { body })} preview={doc} titles={published.map((x) => x.title)} /></Suspense>
            </Boundary>
          ) : <div className="doc">{doc(page.body)}</div>}
        </section>
      )}
      <section>
        <h2>Read more</h2>
        <ul className="guides">{rest.map((x) => <li key={x.id}><a href={at(`/p/${x.id}`)}><strong>{x.title}</strong><p>{lead(x)}</p></a></li>)}</ul>
      </section>
      <footer className="hint"><span>{team(SITE).name}</span><a href="https://github.com/jkassen18-del/superstack">Source code on GitHub</a><a href={at('/p/security')}>Security</a></footer>
    </div>
  );
}
