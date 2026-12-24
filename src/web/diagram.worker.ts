import { drawing } from './drawing';

// A steady signal shows the page that this worker is loading, not stuck.
setInterval(() => postMessage('working'), 500);
onmessage = async ({ data }: MessageEvent<{ source: string; dark: boolean }>) => {
  // Sent before the work starts, because a slow drawing leaves no moment for the steady signal.
  postMessage('working');
  try {
    postMessage({ svg: await drawing(data.source, data.dark) });
  } catch (e) {
    postMessage({ fault: (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 200) });
  }
};
