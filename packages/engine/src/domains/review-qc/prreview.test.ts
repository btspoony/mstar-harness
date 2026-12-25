import { describe, expect, test } from "bun:test";
import {
  computePrTally,
  decideThreadGate,
  parseReviewThreads,
  renderReviewMarkdown,
  synthesizeReview,
  threadGateDigest,
  validateMstarReviewV1,
} from "./prreview.js";
import type { MergeClass, MstarReviewFinding, MstarReviewTally, MstarReviewV1, ReviewThreadFacts } from "./prreview.js";

/**
 * Compile-level regression: `MstarReviewV1.tally` keeps `band` OPTIONAL, so a
 * band-less legacy envelope stays assignable (this file is compiled by the
 * engine build's tsc; an annotation error fails `bun run engine:build`).
 */
const LEGACY_ENVELOPE: MstarReviewV1 = {
  schema: "mstar.review/v1",
  verdict: "needs fixes",
  summary_md: "legacy envelope without a tally band",
  tally: {
    verdict: "needs fixes",
    scorePct: 86,
    tally: { mustFix: 0, shouldFix: 1, nit: 1 },
    chatHeader: "needs fixes \u00b7 86% (good)\nmust-fix=0 should-fix=1 may-fix=0 nit=1",
  },
  findings: [],
};

const COMPUTED_TALLY: MstarReviewTally = computePrTally({
  findings: [{ mergeClass: "should-fix" }, { mergeClass: "nit" }],
});

const BAND_ENVELOPE: MstarReviewV1 = {
  schema: "mstar.review/v1",
  verdict: COMPUTED_TALLY.verdict,
  summary_md: "envelope carrying a computed tally",
  tally: COMPUTED_TALLY,
  findings: [],
};

const KNOWN_FINDING: MstarReviewFinding = {
  mergeClass: "should-fix",
  category: "correctness",
  file_path: "src/foo.ts",
  line_start: 10,
  line_end: 12,
  title: "Unhandled null deref",
  body: "foo() can return null before the call site dereferences it.",
  fingerprint_hint: "abc123",
};

const INCOMPLETE_FACT = { reason: "budget spent", unscanned: ["src/auth.ts"] };
const INCOMPLETE_ENVELOPE: MstarReviewV1 = {
  schema: "mstar.review/v1",
  verdict: "incomplete",
  tally: computePrTally({ findings: [], incomplete: INCOMPLETE_FACT }),
  findings: [],
  incomplete: INCOMPLETE_FACT,
};

function render(findings: MstarReviewFinding[], overrides: Partial<MstarReviewV1> = {}): string {
  const tally = computePrTally({ findings, incomplete: overrides.incomplete });
  return renderReviewMarkdown({
    schema: "mstar.review/v1",
    verdict: tally.verdict,
    tally,
    findings,
    ...overrides,
  });
}

describe("MstarReviewV1 envelope tally and closed-key shape", () => {
  test("accepts band-less legacy tally, computed band-carrying tally, four-key counts, full finding/target/incomplete shapes", () => {
    expect(COMPUTED_TALLY.band).toBe("good");
    expect(validateMstarReviewV1(LEGACY_ENVELOPE).ok).toBe(true);
    expect(validateMstarReviewV1(BAND_ENVELOPE)).toMatchObject({ ok: true, violations: [] });
    expect(validateMstarReviewV1({
      ...BAND_ENVELOPE,
      tally: { ...COMPUTED_TALLY, tally: { mustFix: 0, shouldFix: 1, mayFix: 0, nit: 1 } },
    }).ok).toBe(true);
    expect(validateMstarReviewV1({ ...BAND_ENVELOPE, findings: [KNOWN_FINDING] }).ok).toBe(true);
    expect(validateMstarReviewV1({
      ...BAND_ENVELOPE,
      target: { owner: "example", repo: "repo", pr: 134, head_sha: "abc123" },
    }).ok).toBe(true);
    expect(validateMstarReviewV1(INCOMPLETE_ENVELOPE).ok).toBe(true);
    expect(validateMstarReviewV1(Object.assign(Object.create({ ghost: 1 }), BAND_ENVELOPE)).ok).toBe(true);
  });

  test.each([
    ["top-level", { ...BAND_ENVELOPE, declaredScopes: ["docs"] }, "declaredScopes"],
    ["tally", { ...BAND_ENVELOPE, tally: { ...COMPUTED_TALLY, declaredScopes: ["docs"] } }, "tally.declaredScopes"],
    ["tally.tally", { ...BAND_ENVELOPE, tally: { ...COMPUTED_TALLY, tally: { ...COMPUTED_TALLY.tally, mayfix: 0 } } }, 'review.tally-malformed: unknown key "tally.tally.mayfix"'],
    ["finding", { ...BAND_ENVELOPE, findings: [{ ...KNOWN_FINDING, impact: "high" }] }, 'review.unknown-key: unknown key "findings[0].impact"'],
    ["target", { ...BAND_ENVELOPE, target: { owner: "example", repo: "repo", pr: 134, head_sha: "abc123", base_sha: "def456" } }, 'review.unknown-key: unknown key "target.base_sha"'],
    ["incomplete", { ...INCOMPLETE_ENVELOPE, incomplete: { ...INCOMPLETE_FACT, skipped: ["tests"] } }, 'review.incomplete-malformed: unknown key "incomplete.skipped"'],
  ])("refuses unknown %s key", (_label, doc, expected) => {
    const gate = validateMstarReviewV1(doc);
    expect(gate.ok).toBe(false);
    expect(gate.violations.map((v) => `${v.code}: ${v.message}`).join("\n")).toContain(expected);
  });

  test("names multiple unknown own keys in one refusal and rejects unknown keys in tally.incomplete", () => {
    const multi = validateMstarReviewV1({ ...BAND_ENVELOPE, declaredScopes: ["docs"], severity: "critical" });
    expect(multi.violations).toHaveLength(2);
    const text = multi.violations.map((v) => v.message).join("\n");
    expect(text).toContain("declaredScopes");
    expect(text).toContain("severity");

    const echoed = {
      ...INCOMPLETE_ENVELOPE,
      tally: { ...INCOMPLETE_ENVELOPE.tally, incomplete: { ...INCOMPLETE_FACT, skipped: ["tests"] } },
    };
    expect(validateMstarReviewV1(echoed).violations.map((v) => v.code)).toContain("review.incomplete-malformed");
  });
});

const RENDER_FINDINGS = [
  { mergeClass: "should-fix" as const, category: "Correctness", file_path: "src/a.ts", line_start: 12, title: "Off-by-one", body: "The loop skips the last element." },
  { mergeClass: "nit" as const, file_path: "src/b.ts", title: "Naming", body: "Rename the helper." },
];
const NARRATIVE = "Two issues found; both are local to the renderer.";
const SETTLED_REVIEW: MstarReviewV1 = {
  schema: "mstar.review/v1",
  verdict: "needs fixes",
  summary_md: NARRATIVE,
  tally: computePrTally({ findings: RENDER_FINDINGS }),
  findings: RENDER_FINDINGS,
};

describe("renderReviewMarkdown", () => {
  test("renders settled tally table, narrative, findings, and non-zero may-fix row", () => {
    const body = renderReviewMarkdown(SETTLED_REVIEW);
    expect(body).toContain("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 Score 86% (good)");
    expect(body).toContain("| \u{1F534} must-fix | 0 |");
    expect(body).toContain("| \u{1F7E0} should-fix | 1 |");
    expect(body).toContain("| \u{1F7E1} may-fix | 0 |");
    expect(body).toContain("| \u{1F535} nit | 1 |");
    expect(body).toContain("## \u{1F4CB} Review\n\n" + NARRATIVE + "\n\n### Findings");
    expect(body).toContain("#### \u{1F7E0} Off-by-one\n\n- **Evidence**: The loop skips the last element.\n- **Location**: `src/a.ts:12`\n- **Category**: Correctness\n- **Merge class**: should-fix");
    expect(body).toContain("#### \u{1F535} Naming\n\n- **Evidence**: Rename the helper.\n- **Location**: `src/b.ts`\n- **Merge class**: nit");

    const mayFixBody = render([
      { mergeClass: "may-fix", file_path: "src/c.ts", title: "Missing test", body: "No coverage." },
      { mergeClass: "may-fix", file_path: "src/d.ts", title: "Stale docs", body: "Comment drift." },
    ], { summary_md: "Both are non-blocking." });
    expect(mayFixBody).toContain("| \u{1F7E1} may-fix | 2 |");
    expect(mayFixBody).not.toContain("| \u{1F7E1} may-fix | 0 |");
  });

  test("renders bare, incomplete, and legacy band-less shapes", () => {
    const bare = renderReviewMarkdown({ schema: "mstar.review/v1", verdict: "ship it", findings: [] });
    expect(bare).toBe("## \u2705 Verdict: `ship it`\n\n## \u{1F4CB} Review");
    expect(bare).not.toContain("###");

    const incompleteNoTally = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "incomplete",
      findings: [],
      incomplete: { reason: "Seat timed out", unscanned: [] },
    });
    expect(incompleteNoTally).toBe("## \u23F8\uFE0F Verdict: `incomplete`\n\ncause: Seat timed out\nunscanned: none\n\n## \u{1F4CB} Review");

    const partial = render(RENDER_FINDINGS, { incomplete: { reason: "Seat timed out", unscanned: ["src/c.ts"] } });
    expect(partial.split("\n")[0]).toBe("## \u23F8\uFE0F Verdict: `incomplete` \u00b7 Score 86% (good, partial)");
    expect(partial).toContain("cause: Seat timed out\nunscanned: src/c.ts");
    expect(partial.split("\n").filter((line) => line === "## \u{1F4CB} Review")).toHaveLength(1);
    expect(partial.split("## \u{1F4CB} Review")[1]!.trimStart().startsWith("### Findings")).toBe(true);

    expect(renderReviewMarkdown(LEGACY_ENVELOPE).split("\n")[0]).toBe("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 Score 86% (good)");
  });

  test("renders locations, collapses newlines/pipes, degrades non-string/broken fields, and keeps narrative/order", () => {
    const locations = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "needs fixes",
      findings: [
        { mergeClass: "should-fix", file_path: "src/a.ts", line_start: 3, line_end: 9, title: "Range", body: "x" },
        { mergeClass: "nit", file_path: "src/b.ts", line_start: 7, title: "Single", body: "x" },
        { mergeClass: "nit", file_path: "src/c.ts", line_start: 4, line_end: 4, title: "Degenerate", body: "x" },
        { mergeClass: "nit", file_path: "src/d.ts", title: "Path only", body: "x" },
        { mergeClass: "nit", title: "Repo wide", body: "x" },
      ],
    });
    for (const expected of [
      "- **Location**: `src/a.ts:3-9`",
      "- **Location**: `src/b.ts:7`",
      "- **Location**: `src/c.ts:4`",
      "- **Location**: `src/d.ts`",
      "- **Location**: repo-wide",
    ]) {
      expect(locations).toContain(expected);
    }

    const collapsed = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "needs\nfixes",
      findings: [{ mergeClass: "must\nfix", title: "Pipe | and\nbreak", category: "Docs\nsplit", body: "x" }],
    } as unknown as MstarReviewV1);
    expect(collapsed.split("\n")[0]).toBe("## \u2022 Verdict: `needs fixes`");
    expect(collapsed).toContain("- **Merge class**: must fix");
    expect(collapsed).toContain("#### \u2022 Pipe | and break");
    expect(collapsed).toContain("- **Category**: Docs split");
    expect(collapsed.split("\n").filter((line) => line.startsWith("## "))).toHaveLength(2);
    expect(collapsed.split("\n").filter((line) => line.startsWith("#### "))).toHaveLength(1);

    const badTypes = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "needs fixes",
      findings: [{ mergeClass: "nit", title: 42, body: { text: "x" }, category: 7, file_path: ["a.ts"], line_start: 3 }],
    } as unknown as MstarReviewV1);
    expect(badTypes).toContain("#### \u{1F535}");
    expect(badTypes).toContain("- **Evidence**: none");
    expect(badTypes).toContain("- **Location**: repo-wide");
    expect(badTypes).not.toContain("- **Category**:");

    const narrative = "## Verdict: needs fixes\n\nSeat prose kept as written.";
    const ordered = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "needs fixes",
      summary_md: narrative,
      findings: [
        { mergeClass: "blocker" as unknown as MergeClass, title: "Unknown class", body: "still published" },
        { mergeClass: "nit", title: "Second", body: "b" },
      ],
    });
    expect(ordered).toContain(narrative);
    expect(ordered).toContain("#### \u2022 Unknown class");
    expect(ordered.indexOf("#### \u2022 Unknown class")).toBeLessThan(ordered.indexOf("#### \u{1F535} Second"));

    const proto = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "constructor",
      findings: [{ mergeClass: "toString", title: "Proto class", body: "x" }],
    } as unknown as MstarReviewV1);
    expect(proto.split("\n")[0]).toBe("## \u2022 Verdict: `constructor`");
    expect(proto).toContain("#### \u2022 Proto class");
    expect(proto).not.toContain("function");

    const incompleteNewlines = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "incomplete",
      findings: [],
      incomplete: { reason: "Seat\ntimed out", unscanned: ["src/a.ts\n", "src/b.ts"] },
    });
    expect(incompleteNewlines).toContain("cause: Seat timed out\nunscanned: src/a.ts, src/b.ts");

    for (const brokenTally of ["86%", null, { tally: { mustFix: 0 } }, { scorePct: 86 }]) {
      const rendered = renderReviewMarkdown({ schema: "mstar.review/v1", verdict: "needs fixes", tally: brokenTally, findings: [] } as unknown as MstarReviewV1);
      expect(rendered).not.toContain("| Findings | Count |");
      expect(rendered).not.toContain("Score ");
      expect(rendered).not.toContain("undefined");
    }
  });

  test("normalizes boundary newlines, indents fenced bodies in the bullet column, and ends findings with Merge class", () => {
    const noisy = renderReviewMarkdown({ ...SETTLED_REVIEW, summary_md: `\r\n${NARRATIVE}\n\n` });
    expect(noisy).toBe(renderReviewMarkdown(SETTLED_REVIEW));
    expect(noisy).not.toMatch(/\n{3,}/);
    expect(noisy.endsWith("\n")).toBe(false);

    const lastNarrative = renderReviewMarkdown({ ...SETTLED_REVIEW, findings: [], summary_md: `${NARRATIVE}\n` });
    expect(lastNarrative.endsWith(NARRATIVE)).toBe(true);
    expect(lastNarrative).not.toMatch(/\n{3,}/);

    const trailingBody = render([{ ...RENDER_FINDINGS[1]!, body: "Rename the helper.\n" }]);
    expect(trailingBody).not.toMatch(/\n{3,}/);
    expect(trailingBody.endsWith("\n")).toBe(false);

    const fenced = render([{ mergeClass: "should-fix", title: "Fenced evidence", body: "```ts\nconst a = 1;\n```\n\nAfter the fence." }]);
    const expectedFence = "- **Evidence**:\n  ```ts\n  const a = 1;\n  ```\n\n  After the fence.";
    expect(fenced).toContain(`${expectedFence}\n- **Location**: repo-wide\n- **Merge class**: should-fix`);
    expect(fenced).not.toContain(`${" ".repeat("- **Evidence**: ".length)}\`\`\`ts`);

    const lines = renderReviewMarkdown(SETTLED_REVIEW).split("\n");
    expect([...lines].reverse().find((line) => line.startsWith("- **"))).toBe("- **Merge class**: nit");
  });
});

describe("summary_md optional seat narrative", () => {
  test("absent summary_md validates; blank or non-string summary_md is refused and throws TypeError in synthesizeReview", () => {
    const absent = synthesizeReview({ findings: [] });
    expect("summary_md" in absent).toBe(false);
    expect(validateMstarReviewV1(absent).ok).toBe(true);
    expect(renderReviewMarkdown(absent).endsWith("\n\n## \u{1F4CB} Review")).toBe(true);

    for (const bad of ["   ", 42]) {
      const gate = validateMstarReviewV1({ ...SETTLED_REVIEW, summary_md: bad } as unknown as MstarReviewV1);
      expect(gate.ok).toBe(false);
      expect(gate.violations.map((v) => v.code)).toContain("review.blank-summary");
      expect(() => synthesizeReview({ findings: [], summary_md: bad } as unknown as Parameters<typeof synthesizeReview>[0])).toThrow(TypeError);
    }
    expect(renderReviewMarkdown({ ...SETTLED_REVIEW, summary_md: 42 } as unknown as MstarReviewV1).split("\n").filter((l) => l === "## \u{1F4CB} Review")).toHaveLength(1);
  });
});

describe("thread gate (§5.3a)", () => {
  const page = (nodes: unknown[], pageInfo: Record<string, unknown> = { hasNextPage: false, endCursor: null }, headRefOid: string | null = "abcdef0123456") => ({
    data: { repository: { pullRequest: { headRefOid, reviewThreads: { pageInfo, nodes } } } },
  });
  const thread = (id: string, isResolved = false, body?: string): ReviewThreadFacts => ({ id, isResolved, isOutdated: false, ...(body === undefined ? {} : { body }) });
  const head = "abc1234";

  test("parses pages, skips id-less nodes, marks missing connections unreadable", () => {
    const parsed = parseReviewThreads(page([
      { id: "T1", isResolved: false, isOutdated: true, path: "src/a.ts", line: 42, comments: { nodes: [{ author: { login: "greptile" }, body: "should-fix here" }] } },
      { isResolved: false },
    ], { hasNextPage: true, endCursor: "cursor-2" }));
    expect(parsed).toMatchObject({
      threads: [{ id: "T1", isResolved: false, isOutdated: true, path: "src/a.ts", line: 42, author: "greptile", body: "should-fix here" }],
      hasNextPage: true,
      endCursor: "cursor-2",
      readable: true,
      headRefOid: "abcdef0123456",
    });

    expect(parseReviewThreads({ data: { repository: { pullRequest: { headRefOid: "abcdef0123456" } } } })).toMatchObject({ readable: false, threads: [] });
    expect(parseReviewThreads({ data: { repository: { pullRequest: { headRefOid: "abcdef0123456", reviewThreads: {} } } } })).toMatchObject({ readable: false, threads: [] });
    expect(parseReviewThreads(page([]))).toMatchObject({ readable: true, threads: [] });
  });

  test("digest is order-independent and sensitive to membership and body edits", () => {
    const a = thread("T1", false, "first");
    const b = thread("T2", false, "second");
    expect(threadGateDigest([a, b])).toBe(threadGateDigest([b, a]));
    expect(threadGateDigest([a, b])).not.toBe(threadGateDigest([a]));
  });

  test("enforces unresolved refusal and two-confirmation head/set/digest binding", () => {
    expect(decideThreadGate({ head, threads: [thread("T1"), thread("T2", true)] })).toEqual({
      ok: false,
      code: "pr.merge-gate.unresolved",
      head,
      unresolved: [thread("T1")],
      problems: [],
    });
    expect(decideThreadGate({ head, threads: [thread("T1", true)] })).toEqual({ ok: true, head, unresolved: [] });

    const threads = [thread("T1", false, "should-fix"), thread("T2"), thread("T3", true)];
    const digest = threadGateDigest(threads.filter((entry) => !entry.isResolved));
    expect(decideThreadGate({ head, threads, confirmation: { head, confirmations: 2, threads: ["T2", "T1"], digest } }).ok).toBe(true);

    const problemsOf = (confirmation: { head: string; confirmations: number; threads: string[]; digest?: string }) => {
      const decision = decideThreadGate({ head, threads, confirmation });
      return decision.ok ? [] : decision.problems;
    };
    expect(problemsOf({ head: "def5678", confirmations: 2, threads: ["T1", "T2"], digest })).toContain("confirmation head def5678 is not the current head abc1234");
    expect(problemsOf({ head, confirmations: 1, threads: ["T1", "T2"], digest })).toContain("confirmation records 1 confirmation(s); 2 are required");
    expect(problemsOf({ head, confirmations: 2, threads: ["T1"], digest })).toContain("thread T2 is unresolved but not named in the confirmation");
    expect(problemsOf({ head, confirmations: 2, threads: ["T1", "T2", "T3"], digest })).toContain("thread T3 is named in the confirmation but is resolved or absent");
    expect(problemsOf({ head, confirmations: 2, threads: ["T1", "T2"] })).toContain("confirmation digest does not match the unresolved threads on abc1234; re-enumerate and confirm again");

    const edited = [thread("T1", false, "now a behaviour bug"), thread("T2"), thread("T3", true)];
    expect(decideThreadGate({ head, threads: edited, confirmation: { head, confirmations: 2, threads: ["T1", "T2"], digest } }).ok).toBe(false);
  });
});
