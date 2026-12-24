import { app } from './shared/app';

/** Cloudflare calls this for `/api/*`. Every other address is a file from `dist/`. */
export default app;
