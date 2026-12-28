import type { FileKind } from '../shared/files';
import { Failed, sendFile } from './api';

/** Kinds that the server accepts, for the window that chooses files. */
export const ACCEPTS: Record<FileKind, string> = {
  image: 'image/png,image/jpeg,image/gif,image/webp,image/avif,image/heic',
  video: 'video/mp4,video/webm',
  file: '.pdf,.docx,.xlsx,.pptx,.csv,.txt,.md,.json',
};
/** Longest side of an image in a page. It is sharp on a large screen. */
const LONGEST = 2400;

/** Opens the window of the system to choose files. Answers with none when someone closes it. */
export const pickFiles = (accept: string) => new Promise<File[]>((done) => {
  const input = document.createElement('input');
  Object.assign(input, { type: 'file', multiple: true, accept, hidden: true });
  const end = () => { input.remove(); done([...input.files ?? []]); };
  input.addEventListener('change', end);
  input.addEventListener('cancel', end);
  document.body.append(input);
  input.click();
});

export const canvasFor = (image: ImageBitmap, longest = Infinity) => {
  const scale = Math.min(1, longest / Math.max(image.width, image.height)), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
};
export const blobOf = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob>((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error('no image'))), type, 0.86));

/**
 * Draws a photo again, smaller. A photo from a phone says where it was taken, and drawing it leaves that behind.
 * A GIF stays as it is, because drawing it would stop it from moving.
 */
async function lighter(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  let image: ImageBitmap;
  try { image = await createImageBitmap(file); } catch { throw new Failed(`${file.name} cannot be read as an image. Save it as PNG or JPEG and try again.`, 0); }
  try { return await blobOf(canvasFor(image, LONGEST), file.type === 'image/png' ? 'image/png' : 'image/jpeg'); } finally { image.close(); }
}

/** Uploads a file for a page. Answers with the line that shows it in the text. */
export async function upload(page: string, file: File): Promise<string> {
  const { id, kind, name } = await sendFile<{ id: string; kind: FileKind; name: string }>(`/pages/${page}/files?name=${encodeURIComponent(file.name)}`, await lighter(file));
  // A name such as "IMG_2041" describes nothing, so the writer is asked for words. A document keeps its name.
  const words = kind === 'file' ? name : kind === 'video' ? name.replace(/\.\w+$/, '') : '';
  return `@[${kind}](${id}${words && ` ${words}`})`;
}
