/** The three arms a paged read settles into. `model` is the page the read produced. */
export type ReadOutcome<T> =
  | { kind: "loading" }
  | { kind: "ready"; model: T }
  | { kind: "failed"; message: string };

/**
 * The next outcome, keeping the last settled page on screen while the next one is in
 * flight — the one hold rule every paged read in the dashboard shares.
 *
 * A destination that renders nothing while loading blanks the page it is on, losing the
 * controls it owns. A failure is *not* held back: stale rows under an error notice would
 * claim the data is current.
 */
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
