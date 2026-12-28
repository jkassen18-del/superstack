import { draw } from './drawer';
import type { Drawings, Picture } from './office';
import { blobOf, canvasFor } from './upload';

/** Asks every diagram on the page to draw itself now. */
export const SHOW_ALL = 'show-all';
/** A drawing as an image address, with the size that its text names. */
export function sized(svg: string): { src: string; width?: number } {
  const box = /viewBox="[-\d.e]+[ ,]+[-\d.e]+[ ,]+([\d.e]+)[ ,]+([\d.e]+)"/.exec(svg);
  const text = box ? svg.replace(/<svg([^>]*)>/, (_, rest: string) => `<svg${rest.replace(/ (?:width|height)="[^"]*"/g, '')} width="${box[1]}" height="${box[2]}">`) : svg;
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`, width: box ? Math.ceil(Number(box[1])) : undefined };
}

export function save(file: Blob, name: string) {
  const link = document.createElement('a'), address = URL.createObjectURL(file);
  link.href = address;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
/** Images and diagrams for a Word file. One that cannot be read or drawn is left to its words. */
export const drawings: Drawings = {
  address: (id) => new URL(`/api/files/${id}`, location.href).href,
  async image(id) {
    try {
      const res = await fetch(`/api/files/${id}`);
      if (!res.ok) return undefined;
      const blob = await res.blob(), image = await createImageBitmap(blob);
      try {
        const { width, height } = image, type = (['png', 'jpeg', 'gif'] as const).find((t) => blob.type === `image/${t}`);
        // Older versions of Word cannot show the newer kinds.
        return { width, height, type: type ?? 'png', bytes: await bytesOf(type ? blob : await blobOf(canvasFor(image), 'image/png')) };
      } finally { image.close(); }
    } catch { return undefined; }
  },
  async diagram(source): Promise<Picture | undefined> {
    try {
      const image = new Image();
      image.src = sized(await draw(source, false, new AbortController().signal)).src;
      await image.decode();
      // Twice the size, up to what a browser can draw, so it stays sharp on paper.
      const { width, height } = image, scale = Math.min(2, 8000 / Math.max(width, height)), canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const pen = canvas.getContext('2d')!;
      pen.fillStyle = '#fff';
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(image, 0, 0, canvas.width, canvas.height);
      return { width, height, type: 'png', bytes: await bytesOf(await blobOf(canvas, 'image/png')) };
    } catch { return undefined; }
  },
};

/** Paper shows what is open, so every expandable block opens and closes again after. Charts and diagrams keep their text closed. */
export function openForPrint(): () => void {
  const closed = [...document.querySelectorAll<HTMLDetailsElement>('.doc details:not([open])')].filter((d) => !d.closest('figure'));
  for (const d of closed) d.open = true;
  return () => { for (const d of closed) d.open = false; };
}

/** Prints the page on white, after every image and diagram is there. A browser can save it as PDF. */
export async function printPage() {
  const root = document.documentElement, theme = root.dataset.theme, wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  root.dataset.theme = 'light';
  const close = openForPrint();
  try {
    window.dispatchEvent(new Event(SHOW_ALL));
    const images = [...document.querySelectorAll<HTMLImageElement>('.doc img.picture')];
    for (const image of images) image.loading = 'eager';
    await Promise.race([Promise.all(images.map((x) => x.decode().catch(() => {}))), wait(15_000)]);
    // A diagram draws a moment after the colours change.
    await wait(400);
    for (let i = 0; i < 100 && document.querySelector('.d-plot > .hint'); i++) await wait(100);
    await wait(100);
    window.print();
  } finally {
    close();
    if (theme) root.dataset.theme = theme; else delete root.dataset.theme;
  }
}
