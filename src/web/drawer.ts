/**
 * Draws diagrams one at a time in a worker, so the page never waits for them (T43).
 * A drawing that keeps the worker busy for too long is stopped.
 */
type Reply = 'working' | { svg: string } | { fault: string };
export type Drawer = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
interface Job { key: string; source: string; dark: boolean; signal: AbortSignal; done: (svg: string) => void; fail: (e: Error) => void }

/** A drawing nobody waits for any more gets this long to finish before its worker is ended. */
const GRACE = 300;
const SLOW = 'This diagram takes too long to draw. Make it smaller, or split it into several.';

/** A fault that has nothing to do with the diagram, so drawing it again can work. */
export class Again extends Error {}

/** `silence` is how long the worker may stay busy without a pause. `longest` includes loading the library on a slow connection. */
export function makeDrawer(start: () => Drawer, silence = 3000, longest = 30_000) {
  const waiting: Job[] = [];
  /** Diagrams that were stopped, so a page does not try them again. */
  const stopped = new Set<string>();
  let worker: Drawer | undefined, now: Job | undefined, quiet = 0, limit = 0;
  /** The worker has loaded and given its first signal. */
  let begun = false;

  const finish = (act: (job: Job) => void) => {
    clearTimeout(quiet);
    clearTimeout(limit);
    const job = now;
    now = undefined;
    if (job) act(job);
    next();
  };
  const stop = (slow: boolean) => {
    // Nothing was drawn yet when the worker never began, so the diagram is not to blame.
    const remember = slow && begun;
    worker?.terminate();
    worker = undefined;
    if (remember && now) stopped.add(now.key);
    finish((job) => job.fail(remember ? new Error(SLOW) : new Again(slow ? 'The drawing tool took too long to load.' : 'The diagram could not be drawn.')));
  };
  const listen = () => { clearTimeout(quiet); quiet = setTimeout(() => stop(true), silence) as unknown as number; };
  const hurry = () => { clearTimeout(limit); limit = setTimeout(() => stop(false), GRACE) as unknown as number; };
  const next = () => {
    while (!now && waiting.length) {
      const job = waiting.shift()!;
      if (job.signal.aborted) continue;
      if (stopped.has(job.key)) job.fail(new Error(SLOW));
      else run(job);
    }
  };
  const run = (job: Job) => {
    now = job;
    // The first signal can wait for the worker's own file, so only the longer limit runs until it arrives.
    limit = setTimeout(() => stop(true), longest) as unknown as number;
    if (worker) listen();
    else {
      begun = false;
      const mine = worker = start();
      mine.onmessage = ({ data }: MessageEvent<Reply>) => {
        // A worker that was stopped must not answer for the next diagram.
        if (!now || worker !== mine) return;
        if (!begun) { begun = true; if (now.signal.aborted) hurry(); }
        if (data === 'working') return listen();
        finish((done) => ('svg' in data ? done.done(data.svg) : done.fail(new Error(data.fault))));
      };
      mine.onerror = () => { if (worker === mine) stop(false); };
    }
    // Ending a worker that is still loading would start the download again, for each pause in typing.
    job.signal.addEventListener('abort', () => { if (now === job && begun) hurry(); });
    worker.postMessage({ source: job.source, dark: job.dark });
  };
  return (source: string, dark: boolean, signal: AbortSignal) => new Promise<string>((done, fail) => {
    waiting.push({ key: `${dark}${source}`, source, dark, signal, done, fail });
    next();
  });
}

export const draw = makeDrawer(() => new Worker(new URL('./diagram.worker.ts', import.meta.url), { type: 'module' }));
