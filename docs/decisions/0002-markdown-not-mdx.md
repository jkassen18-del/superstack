# 0002 Markdown, not MDX

Status: proposed, 24 December 2026.

Pages are written by users and AI clients. MDX executes JavaScript, so content
would become code in readers' browsers. Use Markdown with allow-listed blocks.

Charts are drawn by our own code from a table in the page. Diagrams use Mermaid,
at a fixed version and in its strict mode, because it covers many kinds of
diagram in text that other tools can also read. Its output is shown only as an
image, never added to the page, so it cannot run script or load outside content.
The page's Content-Security-Policy must allow `data:` images for this.
