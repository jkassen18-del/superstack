import { useEffect, useState } from 'react';

/** Long diagrams can freeze a page while they are laid out. */
export const MAX_DIAGRAM = 10_000;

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

/** The neutral greys of the dark interface. */
const night = {
  darkMode: true, background: '#000000', primaryColor: '#1f1f1f', primaryTextColor: '#ededed', primaryBorderColor: '#7a7a7a',
  secondaryColor: '#2b2b2b', tertiaryColor: '#141414', lineColor: '#a1a1a1', textColor: '#ededed',
  // Diagrams with many parts, such as mind maps, take a deep shade of each chart colour under light text.
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => {
    const shade = ['#1f4a80', '#6e3a17', '#0f5546', '#634a10', '#6b2c4c', '#17581f', '#443a85', '#6e3030'][i % 8];
    return [[`cScale${i}`, shade], [`cScaleLabel${i}`, '#ffffff'], [`cScalePeer${i}`, '#7a7a7a'], [`git${i}`, shade], [`gitBranchLabel${i}`, '#ffffff']];
  }).flat()),
};

let count = 0;
/** Drawing shares one set of options, so diagrams take turns. */
let turn: Promise<unknown> = Promise.resolve();

export function draw(source: string, dark: boolean): Promise<string> {
  const mine = turn.then(async () => {
    const { default: mermaid } = await import('mermaid');
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      maxTextSize: MAX_DIAGRAM, maxEdges: 300, fontFamily: 'Arial, Helvetica, sans-serif', gantt: { useWidth: 680 },
      ...(dark ? { theme: 'base', themeVariables: night } : { theme: 'neutral' }),
    });
    return (await mermaid.render(`diagram-${++count}`, source)).svg;
  });
  turn = mine.catch(() => undefined);
  return mine;
}

/**
 * Draws a diagram from text. The result is shown as an image and never added to the page:
 * a browser runs no script, opens no link and loads no outside file inside an image (T17).
 */
export function Diagram({ source, title }: { source: string; title: string }) {
  const dark = useDark();
  const [state, setState] = useState<{ src?: string; width?: number; fault?: string }>({});
  useEffect(() => {
    let live = true;
    // Waits for a pause in typing before drawing again.
    const wait = setTimeout(async () => {
      if (!source.trim()) return setState({ fault: 'Write the diagram between the two ``` lines.' });
      if (source.length > MAX_DIAGRAM) return setState({ fault: `Use ${MAX_DIAGRAM.toLocaleString('en-GB')} characters or fewer, or split it into smaller diagrams.` });
      try {
        const svg = await draw(source, dark);
        const box = /viewBox="[-\d.e]+[ ,]+[-\d.e]+[ ,]+([\d.e]+)[ ,]+([\d.e]+)"/.exec(svg);
        const width = box ? Math.ceil(Number(box[1])) : undefined;
        const sized = box ? svg.replace(/<svg([^>]*)>/, (_, rest: string) => `<svg${rest.replace(/ (?:width|height)="[^"]*"/g, '')} width="${box[1]}" height="${box[2]}">`) : svg;
        if (live) setState({ src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`, width });
      } catch (e) {
        if (live) setState({ fault: (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200) });
      }
    }, 250);
    return () => { live = false; clearTimeout(wait); };
  }, [source, dark]);
  const name = title || 'Diagram';
  return (
    <figure className="diagram">
      {title && <figcaption>{title}</figcaption>}
      {state.fault
        ? <div className="chart-fault"><p><strong>This diagram needs a change.</strong> {state.fault}</p></div>
        : <div className="d-plot" tabIndex={0} role="region" aria-label={`${name}, scrolls sideways if it is wide`}>{state.src ? <img src={state.src} width={state.width} style={{ maxWidth: `max(100%, ${(state.width ?? 0) * 0.8}px)` }} alt={`${name}. The text below describes it.`} /> : <p className="hint">Drawing the diagram</p>}</div>}
      <details><summary>Show the text</summary><div><pre tabIndex={0}><code>{source}</code></pre></div></details>
    </figure>
  );
}
