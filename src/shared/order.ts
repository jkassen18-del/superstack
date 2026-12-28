/** Places in a list, as text that sorts by its bytes. A new place fits between any two, so moving one page changes one row. */
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';

/** A place after `a` and before `b`. Without `b`, it is somewhere after `a`. Neither may end in `0`. */
export function between(a: string, b?: string): string {
  if (b !== undefined) {
    let same = 0;
    while (same < b.length && (a[same] ?? '0') === b[same]) same++;
    if (same) return b.slice(0, same) + between(a.slice(same), b.slice(same));
  }
  const low = a ? DIGITS.indexOf(a[0]) : 0, high = b === undefined ? DIGITS.length : DIGITS.indexOf(b[0]);
  if (high - low > 1) return DIGITS[Math.round((low + high) / 2)];
  // The two first digits are next to each other.
  return b !== undefined && b.length > 1 ? b[0] : DIGITS[low] + between(a.slice(1));
}

/** A place after every page that was made or moved to the end before. The time has 8 digits until the year 2059. */
export const atEnd = (time: number) => `${time.toString(36)}i`;
