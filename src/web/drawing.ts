import mermaid from 'mermaid';

export const MAX_DIAGRAM = 10_000;

/** The kinds in the insert menu. Mermaid has others, and some of them take far longer to draw. */
const KINDS = /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|timeline|mindmap|gitGraph|sankey|journey|quadrantChart|radar|treemap|kanban|architecture)(?![A-Za-z])/;
/** Settings and comments can come before the kind. */
const kindOf = (source: string) => source.replace(/^\s*---\n[\s\S]*?\n---(?=\n)/, '').replace(/%%\{[^%]*\}%%/g, '').split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('%%')) ?? '';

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
  if (!KINDS.test(kindOf(source))) throw new Error('Start with a kind of diagram, such as flowchart, sequenceDiagram or gantt. The insert menu lists them all.');
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'stricter', suppressErrorRendering: true,
    maxTextSize: MAX_DIAGRAM, maxEdges: 300, fontFamily: 'Arial, Helvetica, sans-serif', gantt: { useWidth: 680 },
    ...(dark ? { theme: 'base', themeVariables: night } : { theme: 'neutral' }),
  });
  return (await mermaid.render(`diagram-${++count}`, source)).svg;
}
