import { memory } from '../shared/pace';
import type { Pace } from '../shared/ports';

/** The part of Cloudflare's rate limit binding that is used here. */
export interface RateLimit { limit(options: { key: string; delta: number }): Promise<{ success: boolean }> }

/** Counts for each Cloudflare location, without a database write. Give the binding a limit of `BUDGET` in 60 seconds. */
export function pace(binding: RateLimit): Pace {
  const spare = memory();
  return {
    async take(key, cost) {
      try { return (await binding.limit({ key, delta: cost })).success; } catch (e) { console.error(e); return spare.take(key, cost); }
    },
  };
}
