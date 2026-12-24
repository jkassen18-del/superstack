import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';

export const app = new Hono().basePath('/api');

app.use(secureHeaders());
app.get('/health', (c) => c.json({ status: 'ok' }));
