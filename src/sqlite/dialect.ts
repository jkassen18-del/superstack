import type { Dialect } from '../shared/ports';

/** Letters and digits only, so nothing that someone types has a meaning in the search language (T10). */
const wordsIn = (typed: string) => (typed.normalize('NFC').match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).slice(0, 8);

/** SQL that only SQLite and D1 understand. In a search, `t` is `texts`. */
export const sqlite: Dialect = {
  list: (values) => ({ sql: 'SELECT value FROM json_each(?)', params: [JSON.stringify(values)] }),
  rows: (values, width) => ({ sql: `SELECT ${Array.from({ length: width }, (_, n) => `json_extract(value, '$[${n}]') AS c${n}`).join(', ')} FROM json_each(?)`, params: [JSON.stringify(values)] }),
  search(typed) {
    const words = wordsIn(typed);
    if (!words.length) return undefined;
    return {
      join: 'found f ON f.rowid = t.n',
      where: 'found MATCH ?',
      params: [words.map((w) => `"${w}"*`).join(' ')],
      // A word in the title counts for more. A lower number is better.
      rank: 'bm25(found, 10.0, 1.0)',
      part: `snippet(found, 1, char(2), char(3), '…', 18)`,
    };
  },
};
