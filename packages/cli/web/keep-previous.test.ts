/** see packages/cli/web/keep-previous.ts - the rule, and the failure arm that is deliberately not held back. */
import { describe, expect, test } from "bun:test";

import { keepPreviousOnLoad, startRead, type ReadOutcome } from "./keep-previous";

/** A page stand-in: the rule is generic over whatever the read produced. */
type Page = { rows: readonly string[] };

const ready: ReadOutcome<Page> = { kind: "ready", model: { rows: ["a"] } };
const failed: ReadOutcome<Page> = { kind: "failed", message: "refused" };

describe("a paged read keeps the page in hand while the next one is in flight", () => {
  test("the settled page survives the next request's start", () => {
    // The graph blanked on every Next/Previous because the request's start reported
    // `loading`; the list's own search box unmounted between keystrokes the same way.
    expect(startRead(ready)).toEqual(ready);
    // Two steps in a row: still painted, so the rendered subtree never remounts.
    expect(startRead(startRead(ready))).toEqual(ready);
    expect(keepPreviousOnLoad(ready, { kind: "loading" })).toEqual(ready);
  });

  test("the first read is still a load: there is nothing to paint yet", () => {
    expect(startRead({ kind: "loading" })).toEqual({ kind: "loading" });
    expect(keepPreviousOnLoad(null, { kind: "loading" })).toEqual({ kind: "loading" });
  });

  test("a failure replaces the page rather than hiding behind it", () => {
    // Held-back rows under an error notice would claim the data is current, so a failed
    // read takes the page; the next attempt starts empty, with nothing to hold.
    expect(keepPreviousOnLoad(ready, { kind: "failed", message: "refused" })).toEqual(failed);
    expect(startRead(failed)).toEqual({ kind: "loading" });
  });

  test("the next settled page replaces the one in hand", () => {
    const next: ReadOutcome<Page> = { kind: "ready", model: { rows: ["b"] } };
    expect(keepPreviousOnLoad(ready, next)).toEqual(next);
  });
});
