import mermaid from 'mermaid';

export const MAX_DIAGRAM = 10_000;

/** The kinds in the insert menu, by Mermaid's own names. It has others, and some of them take far longer to draw. */
const KINDS = ['flowchart-v2', 'sequence', 'classDiagram', 'stateDiagram', 'er', 'gantt', 'timeline', 'mindmap', 'gitGraph', 'sankey', 'journey', 'quadrantChart', 'radar', 'treemap', 'kanban', 'architecture'];
const kindOf = (source: string) => { try { return mermaid.detectType(source); } catch { return ''; } };
/** Mermaid can hold a diagram of any kind inside these two. Elsewhere `mermaid` is an ordinary name. */
const HOLDERS = ['flowchart-v2', 'stateDiagram'];
const INSIDE = /\bmermaid\s[^\n]*\{\s*$/m;
/** Everything that may come before the kind: front matter, settings, comments and blank lines. */
const HEAD = /^\s*(?:---\n[\s\S]*?\n---\s*\n)?(?:\s*%%(?:\{[\s\S]*?\}%%|[^{\n][^\n]*|(?=\n)))*/;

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

/** Turns text into a drawing. It can take very long, so the page only calls it through a worker (drawer.ts). */
export async function drawing(source: string, dark: boolean): Promise<string> {
  if (source.length > MAX_DIAGRAM) throw new Error(`Use ${MAX_DIAGRAM.toLocaleString('en-GB')} characters or fewer, or split it into smaller diagrams.`);
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'stricter',
    // A page cannot change these. A different layout can take far longer to draw.
    secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'layout'],
    suppressErrorRendering: true,
    maxTextSize: MAX_DIAGRAM, maxEdges: 300, fontFamily: 'Arial, Helvetica, sans-serif', gantt: { useWidth: 680 },
    ...(dark ? { theme: 'base', themeVariables: night } : { theme: 'neutral' }),
  });
  // Mermaid can name a kind only after it is set up.
  const kind = kindOf(source);
  if (!KINDS.includes(kind)) throw new Error('Start with a kind of diagram, such as flowchart, sequenceDiagram or gantt. The insert menu lists them all.');
  if (source.replace(HEAD, '').includes('%%{')) throw new Error('Put settings, between %%{ and }%%, before the kind of diagram.');
  if (HOLDERS.includes(kind) && INSIDE.test(source)) throw new Error('Put each diagram in its own block. One diagram cannot hold another here.');
  return (await mermaid.render(`diagram-${++count}`, source)).svg;
}
