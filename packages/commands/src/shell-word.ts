/**
 * Shell-safe rendering of a command argument, as a leaf module: the envelope and
 * the recovery renderer both need it, and neither may pull a command family or a
 * whole engine domain into the module graph just to quote a word.
 * see packages/commands/src/envelope.ts (refusalSuffix)
 */

/** Quote only when the word is not shell-safe as written. */
export function shellWord(word: string): string {
  return /^[A-Za-z0-9_@%+,./:=-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

/** Always quote, for a word whose boundaries the caller must make explicit. */
export function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}
