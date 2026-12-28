import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/shared/app';
import worker from '../src/worker';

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

it('makes no backup while a restored site is closed (T28)', async () => {
  const prepare = vi.fn(() => { throw new Error('asked the database'); }), env = { DB: { prepare, batch: vi.fn() }, BACKUPS: {}, BACKUP_KEY: Buffer.alloc(32, 7).toString('base64') } as unknown as Parameters<typeof worker.scheduled>[1];
  await worker.scheduled(undefined, { ...env, CLOSED: 'yes' });
  expect(prepare).not.toHaveBeenCalled();
  await expect(worker.scheduled(undefined, env)).rejects.toThrow('asked the database');
});
