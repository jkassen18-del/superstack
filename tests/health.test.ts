import { describe, expect, it } from 'vitest';
import { createApp } from '../src/shared/app';

const app = createApp();

describe('api', () => {
  it('reports health with security headers', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
  });

  it('returns 404 for unknown routes', async () => {
    expect((await app.request('/api/nope')).status).toBe(404);
  });
});
