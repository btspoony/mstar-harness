---
module: packages/engine/src/kernel/path.ts, packages/engine/src/domains/lint/markdown-links.ts / markdown-wrap.ts, packages/commands/src/families/validation.impl.ts
date: 2026-12-10
problem_type: best_practice
category: best-practices
severity: medium
applies_when:
  - "A resolution feeds both a result and a refusal that names the facts it tested"
  - "A second pass over the same corpus reopens files the first pass already parsed"
  - "Writing a counterfactual for a read-once change"
tags:
  - single-read
  - resolution-fact
  - lint-io
  - counterfactual
  - side-effects
---

# Single-read seams: hand the fact and the parsed text to every later consumer

## Context

A lint command resolved a corpus directory and then reported a refusal built from a
separately computed candidate list, so the refusal could name candidates the resolver
never used and every success opened the config twice. Separately, the Markdown link scan
parsed every source, and the optional paragraph-wrap pass reopened the same files.
Both defects are one shape: a second consumer recomputes or re-reads what the first
consumer already had.

## Guidance

1. **Return the fact the resolution used.** A read-only resolution that also feeds a
   refusal returns `{declared, candidates}` (or the equivalent) from the same read; the
   refusal renders from that value instead of calling the candidate enumerator again.
   The resolver accepts the fact as an optional input so existing callers still work.

2. **Hand parsed text to the second pass, as an optional input.** Keep the second pass
   callable without it for other consumers, and let it fall back to reading only when no
   text was supplied. Populate the text only for sources the first pass accepted, so a
   path that failed the first pass is never opened twice.

3. **Preserve each caller's side effects when centralizing.** One shared seam can carry
   different old semantics per key: a declared specs dir created on a default call, a
   declared knowledge/ADR dir returned untouched. Read the pre-change behavior per
   caller and encode it in the seam, rather than letting the most convenient branch win.

4. **Make the counterfactual distinguish the two reads.** A test that leaves the same
   bytes on disk passes under both single-read and re-read implementations. Change the
   input between the passes (rewrite the disk copy, or hand a joined form of the accepted
   text) and assert the outcome only the single-read path can produce. For the resolution
   fact, assert the resolver uses the supplied fact instead of the fixture `.mstarc`.

## Why This Matters

A double read is not only wasted I/O: it lets the two consumers disagree. A config
saved between the reads makes a refusal describe a world the resolver never chose; a
file changed between the scan and the wrap pass makes the wrap judge different text than
the link scan validated. And a weak counterfactual leaves the regression invisible: the
bug returns, the suite stays green, and the next reader trusts a green that certifies
nothing.

## When to Apply

- A function produces both a value and a refusal/summary of the facts it tested.
- Two passes walk the same tracked corpus and the second only needs what the first read.
- A performance fix claims "read once" and needs a regression test.

## Examples

The counterfactual shape, independent of the implementation:

```ts
// The disk copy stays wrapped, so a reopening implementation reports a violation.
checkParagraphAnchoring(root, ["index.md"]).violations; // [{ file: "index.md", startLine: 3, endLine: 4 }]

// The accepted source is handed as joined text; only a consumer of the map reports none.
const handed = new Map(sourceText);
handed.set("index.md", joined);
checkParagraphAnchoring(root, ["index.md"], handed).violations; // []
```
