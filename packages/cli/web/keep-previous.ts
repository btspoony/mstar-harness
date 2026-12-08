/**
 * The one rule every paged read in the dashboard shares: the last settled page stays
 * painted while the next one is in flight.
 *
 * A destination that renders nothing while loading blanks the page it is on — the issues
 * list lost its own search box between keystrokes that way, and the Runtime graph dropped
 * every panel on each page step. A failure is *not* held back: stale rows under an error
 * notice would claim the data is current.
 */

/** The three arms a paged read settles into. `model` is the page the read produced. */
export type ReadOutcome<T> =
  | { kind: "loading" }
  | { kind: "ready"; model: T }
  | { kind: "failed"; message: string };

/** The next outcome, except that a load keeps a settled page on screen. */
export function keepPreviousOnLoad<T>(previous: ReadOutcome<T> | null, next: ReadOutcome<T>): ReadOutcome<T> {
  if (next.kind === "loading" && previous !== null && previous.kind === "ready") return previous;
  return next;
}

/**
 * The state a *starting* read paints.
 *
 * Applying the rule when the request begins, not only when it answers, is what keeps the
 * rendered subtree mounted: a page that reports `loading` at request start unmounts the
 * controls it owns, and the reader loses focus mid-typing.
 */
export function startRead<T>(previous: ReadOutcome<T>): ReadOutcome<T> {
  return keepPreviousOnLoad(previous, { kind: "loading" });
}
