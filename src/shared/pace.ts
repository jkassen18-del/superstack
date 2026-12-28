import type { Pace } from './ports';

/** What one key may use in a minute. A request costs more when fewer of its kind are allowed. */
export const BUDGET = 6000;
/** Requests in one minute. `visitor` and `network` count for a network address; `assistant` for one connected assistant; the others for a person. A visitor's search counts for the network. */
export const MOST = { visitor: 300, network: 3000, person: 600, change: 300, search: 120, assistant: 120 } as const;

/** Counts in memory. This is exact for one process. Several processes each count for themselves. */
export function memory(now: () => number = Date.now, most = 10_000): Pace {
  const used = new Map<string, { sum: number; ends: number }>();
  return {
    async take(key, cost) {
      const at = now();
      if (used.size >= most && !used.has(key)) for (const [name, { ends }] of used) if (ends <= at) used.delete(name);
      // Someone with very many addresses must not fill the memory.
      if (used.size >= most && !used.has(key)) used.clear();
      const old = used.get(key), entry = old && old.ends > at ? old : { sum: 0, ends: at + 60_000 };
      entry.sum += cost;
      used.set(key, entry);
      return entry.sum <= BUDGET;
    },
  };
}
