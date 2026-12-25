import { useEffect, useRef, useState } from 'react';
import { Again, draw } from './drawer';

const isDark = () => {
  const set = document.documentElement.dataset.theme;
  return set ? set === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};
function useDark() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const look = () => setDark(isDark());
    look();
    const system = matchMedia('(prefers-color-scheme: dark)'), root = new MutationObserver(look);
    system.addEventListener('change', look);
    root.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { system.removeEventListener('change', look); root.disconnect(); };
  }, []);
  return dark;
}

/**
 * Draws a diagram from text. The result is shown as an image and never added to the page:
 * a browser runs no script, opens no link and loads no outside file inside an image (T17).
 */
export function Diagram({ source, title }: { source: string; title: string }) {
  const dark = useDark();
  const [state, setState] = useState<{ src?: string; width?: number; fault?: string; again?: boolean }>({});
  const [tries, setTries] = useState(0);
  /** Drawing starts when the reader is near, so a page with many diagrams does not draw them all at once. */
  const [near, setNear] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    // The page scrolls inside an element, and only a margin around that element lets drawing start early.
    let root = box.current!.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setNear(true); watch.disconnect(); } }, { root, rootMargin: '600px' });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return;
    const leave = new AbortController();
    // Waits for a pause in typing before drawing again.
    const wait = setTimeout(async () => {
      if (!source.trim()) return setState({ fault: 'Write the diagram between the two ``` lines.' });
      try {
        const svg = await draw(source, dark, leave.signal);
        const box = /viewBox="[-\d.e]+[ ,]+[-\d.e]+[ ,]+([\d.e]+)[ ,]+([\d.e]+)"/.exec(svg);
        const width = box ? Math.ceil(Number(box[1])) : undefined;
        const sized = box ? svg.replace(/<svg([^>]*)>/, (_, rest: string) => `<svg${rest.replace(/ (?:width|height)="[^"]*"/g, '')} width="${box[1]}" height="${box[2]}">`) : svg;
        if (!leave.signal.aborted) setState({ src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`, width });
      } catch (e) {
        if (!leave.signal.aborted) setState({ fault: (e as Error).message, again: e instanceof Again });
      }
    }, 250);
    return () => { leave.abort(); clearTimeout(wait); };
  }, [source, dark, near, tries]);
  // Paper cannot scroll or open anything, so a diagram that is not drawn yet prints as its text.
  const text = useRef<HTMLDetailsElement>(null);
  const drawn = !!state.src;
  useEffect(() => {
    if (drawn) return;
    let opened = false;
    const before = () => { if (text.current && !text.current.open) opened = text.current.open = true; };
    const after = () => { if (opened && text.current) text.current.open = false; opened = false; };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => { after(); window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after); };
  }, [drawn]);
  const name = title || 'Diagram';
  return (
    <figure className="diagram" ref={box}>
      {title && <figcaption>{title}</figcaption>}
      {state.fault
        ? <div className="chart-fault">{state.again
          ? <><p><strong>This diagram is not drawn yet.</strong> {state.fault}</p><button className="button" onClick={() => { setState({}); setTries(tries + 1); }}>Try again</button></>
          : <p><strong>This diagram needs a change.</strong> {state.fault}</p>}</div>
        : <div className="d-plot" tabIndex={0} role="region" aria-label={`${name}, scrolls sideways if it is wide`}>{state.src ? <img src={state.src} width={state.width} style={{ maxWidth: `max(100%, ${(state.width ?? 0) * 0.8}px)` }} alt={`${name}. The text below describes it.`} /> : <p className="hint">Drawing the diagram</p>}</div>}
      <details ref={text}><summary>Show the text</summary><div><pre tabIndex={0}><code>{source}</code></pre></div></details>
    </figure>
  );
}
