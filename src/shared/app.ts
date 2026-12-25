import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';

export const app = new Hono().basePath('/api');

app.use(secureHeaders({
  contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  strictTransportSecurity: 'max-age=31536000',
}));
app.get('/health', (c) => c.json({ status: 'ok' }));
