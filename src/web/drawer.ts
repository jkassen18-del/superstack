/**
 * Draws diagrams one at a time in a worker, so the page never waits for them (T43).
 * A drawing that keeps the worker busy for too long is stopped.
 */
type Reply = 'working' | { svg: string } | { fault: string };
export type Drawer = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
interface Job { key: string; source: string; dark: boolean; signal: AbortSignal; done: (svg: string) => void; fail: (e: Error) => void }

const SLOW = 'This diagram takes too long to draw. Make it smaller, or split it into several.';

/** `silence` is how long the worker may stay busy without a pause. `longest` includes loading the library on a slow connection. */
export function makeDrawer(start: () => Drawer, silence = 3000, longest = 30_000) {
  const waiting: Job[] = [];
  /** Diagrams that were stopped, so a page does not try them again. */
  const stopped = new Set<string>();
  let worker: Drawer | undefined, now: Job | undefined, quiet = 0, limit = 0;

  const finish = (act: (job: Job) => void) => {
    clearTimeout(quiet);
    clearTimeout(limit);
    const job = now;
    now = undefined;
    if (job) act(job);
    next();
  };
  const stop = (remember: boolean) => {
    worker?.terminate();
    worker = undefined;
    if (remember && now) stopped.add(now.key);
    finish((job) => job.fail(new Error(remember ? SLOW : 'The diagram could not be drawn. Reload the page to try again.')));
  };
  const listen = () => { clearTimeout(quiet); quiet = setTimeout(() => stop(true), silence) as unknown as number; };
  const next = () => {
    if (now) return;
    now = waiting.shift();
    if (!now) return;
    if (now.signal.aborted) return finish(() => undefined);
    if (stopped.has(now.key)) return finish((job) => job.fail(new Error(SLOW)));
    // The first signal can wait for the worker's own file, so only the longer limit runs until it arrives.
    limit = setTimeout(() => stop(true), longest) as unknown as number;
    if (worker) listen();
    else {
      worker = start();
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (!now) return;
        if (data === 'working') return listen();
        finish((job) => ('svg' in data ? job.done(data.svg) : job.fail(new Error(data.fault))));
      };
      worker.onerror = () => stop(false);
    }
    worker.postMessage({ source: now.source, dark: now.dark });
  };
  return (source: string, dark: boolean, signal: AbortSignal) => new Promise<string>((done, fail) => {
    waiting.push({ key: `${dark}${source}`, source, dark, signal, done, fail });
    next();
  });
}

export const draw = makeDrawer(() => new Worker(new URL('./diagram.worker.ts', import.meta.url), { type: 'module' }));
