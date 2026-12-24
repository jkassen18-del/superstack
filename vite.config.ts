import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, type Plugin } from 'vite';

const safe = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Writes one HTML file for each address, so links have a title and a description, and an unknown address is a real 404. */
function addresses(site = process.env.SITE_URL?.replace(/\/$/, '')): Plugin {
  return {
    name: 'addresses',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      const page = bundle['index.html'];
      if (page?.type !== 'asset') return;
      const { files } = (await runnerImport<typeof import('./src/web/files')>('./src/web/files.ts')).module;
      const shell = String(page.source), all = files(), open = all.filter((f) => f.index);
      const links = open.map((f) => `<li><a href="${f.path}">${safe(f.title)}</a></li>`).join('');
      const write = (f: { path: string; title: string; about: string; index: boolean }) => shell
        .replace(/<title>.*<\/title>/, () => [
          `<title>${safe(f.title)}</title>`, `<meta name="description" content="${safe(f.about)}" />`,
          `<meta property="og:title" content="${safe(f.title)}" />`, `<meta property="og:description" content="${safe(f.about)}" />`, '<meta property="og:type" content="website" />',
          ...(f.index ? site ? [`<link rel="canonical" href="${site}${f.path}" />`, `<meta property="og:url" content="${site}${f.path}" />`] : [] : ['<meta name="robots" content="noindex" />']),
        ].join('\n    '))
        .replace('<div id="root"></div>', () => `<div id="root"></div>\n    <noscript><h1>${safe(f.title)}</h1><p>${safe(f.about)}</p><p>This website needs JavaScript.</p><ul>${links}</ul></noscript>`);
      for (const f of all) {
        if (f.path === '/') page.source = write(f);
        else this.emitFile({ type: 'asset', fileName: `${f.path.slice(1)}.html`, source: write(f) });
      }
      this.emitFile({ type: 'asset', fileName: '404.html', source: write({ path: '/404', title: 'Page not found | Super Stack', about: 'This page may have moved, or you may not have access.', index: false }) });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: `User-agent: *\nAllow: /\n${site ? `Sitemap: ${site}/sitemap.xml\n` : ''}` });
      if (site) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${open.map((f) => `<url><loc>${site}${f.path}</loc></url>`).join('')}</urlset>\n` });
    },
  };
}

export default defineConfig({ plugins: [react(), addresses()], worker: { format: 'es' } });
