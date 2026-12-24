# 0002 Markdown, not MDX

Status: proposed, 24 December 2026.

Pages are written by users and AI clients. MDX executes JavaScript, so content
would become code in readers' browsers. Use Markdown with allow-listed blocks.

Charts are drawn by our own code from a table in the page. Diagrams use Mermaid,
at a fixed version and in its strictest mode, because it covers many kinds of
diagram in text that other tools can also read. Its output is shown only as an
image, never added to the page, so it cannot run script or load outside content.
That holds only while it stays inside an image: an export or download must clean
the drawing first.

A small diagram can take minutes to draw. Drawing therefore runs in a worker, one
diagram at a time, and is stopped after 3 seconds of continuous work. Diagrams
are drawn only when the reader is near them. Only the kinds in the insert menu
are allowed, which helps but does not replace the time limit. The Content-Security-Policy must allow `data:` images and
workers from this site (`img-src 'self' data:; worker-src 'self'`).

## Two ways to write, one stored format

Most people cannot write Markdown, so the editor opens in a visual mode and
Markdown is a switch. Markdown remains the only stored format. The visual mode
reads the Markdown into a fixed set of blocks (`src/web/doc.ts`) and writes it
back.

- A block nobody touched is written back exactly as it was. Markdown the visual
  mode cannot show is kept as a plain text block.
- If marks cannot be written exactly, a mark may be dropped but a word may not.
- A backslash that is not needed may go when a block is changed. Tables over
  4,000 cells can only be changed in Markdown.
- Pasted HTML is read into the same fixed set of blocks. Styles, scripts, images,
  frames and unsafe links are left behind.
- The visual mode is a convenience, not a security boundary. The server checks
  the saved Markdown whichever way it was written.

It uses ProseMirror (MIT), loaded only when someone edits.
