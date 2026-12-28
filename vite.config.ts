import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  worker: { format: 'es' },
  // What runs in Node holds everything it needs, so a server needs no `node_modules`. It serves `public/` from `dist/`.
  ssr: { noExternal: true },
  ...(isSsrBuild && { publicDir: false as const }),
  // The address people open must be the ORIGIN of the API, because passkeys belong to it. `npm run api` answers behind it.
  server: { port: 8787, strictPort: true, proxy: { '/api': 'http://localhost:8788', '/.well-known': 'http://localhost:8788' } },
}));
