import { describe, expect, test } from "bun:test";
import {
  REVIEW_EMOJI,
  computePrTally,
  decideThreadGate,
  parseReviewThreads,
  renderFindingBlock,
  renderReviewMarkdown,
  renderTallyTable,
  renderVerdictHead,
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
  category: "bug",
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

const RENDER_FINDINGS: MstarReviewFinding[] = [
  { mergeClass: "should-fix" as const, category: "bug", file_path: "src/a.ts", line_start: 12, title: "Off-by-one", body: "The loop skips the last element.", fix: "Start the loop at index 0." },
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
  test("renders Gate Card V1 verdict head, centered tally, inline narrative, and Why/Fix finding blocks", () => {
    const body = renderReviewMarkdown(SETTLED_REVIEW);
    expect(body.split("\n")[0]).toBe("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 86 / 100");
    expect(body).toContain("| \u{1F534} Must-fix | \u{1F7E0} Should-fix | \u{1F7E1} May-fix | \u26AA Nit |");
    expect(body).toContain("| :---: | :---: | :---: | :---: |");
    expect(body).toContain("| 0 | **1** | 0 | **1** |");
    expect(body).toContain(`${NARRATIVE}\n\n### Findings`);
    expect(body).not.toContain("## \u{1F4CB} Review");
    expect(body).toContain("#### \u{1F7E0} `src/a.ts:12` \u2014 Off-by-one\n\n- **Why**: The loop skips the last element. (`bug`)\n- **Fix**: Start the loop at index 0.");
    expect(body).toContain("#### \u26AA `src/b.ts` \u2014 Naming\n\n- **Why**: Rename the helper.");
    expect(body).not.toContain("- **Location**:");
    expect(body).not.toContain("- **Category**:");
    expect(body).not.toContain("- **Merge class**:");
    expect(body).not.toContain("| Findings | Count |");
    expect(body).not.toContain("Plan to fix");

    const mayFixBody = render([
      { mergeClass: "may-fix", file_path: "src/c.ts", title: "Missing test", body: "No coverage." },
      { mergeClass: "may-fix", file_path: "src/d.ts", title: "Stale docs", body: "Comment drift." },
    ], { summary_md: "Both are non-blocking." });
    expect(mayFixBody).toContain("| 0 | 0 | **2** | 0 |");
    expect(mayFixBody).not.toContain("| 0 | 0 | 0 | 0 |");
  });

  test("renders bare, incomplete, metadata, and legacy band-less shapes", () => {
    const bare = renderReviewMarkdown({ schema: "mstar.review/v1", verdict: "ship it", findings: [] });
    expect(bare.split("\n")[0]).toBe("## \u2705 Verdict: `ship it`");
    expect(bare).toContain("\n\n### Findings\n\nNo open findings \u2014 all prior items are resolved.");
    expect(bare.indexOf("Verdict:")).toBeLessThan(bare.indexOf("### Findings"));
    expect(bare).not.toContain("Must-fix");

    const incompleteNoTally = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "incomplete",
      findings: [],
      incomplete: { reason: "Seat timed out", unscanned: [] },
    });
    expect(incompleteNoTally.split("\n")[0]).toBe("## \u23F8\uFE0F Verdict: `incomplete`");
    expect(incompleteNoTally).toContain("\n\ncause: Seat timed out\nunscanned: none\n\n### Findings");
    expect(incompleteNoTally).toContain("No open findings \u2014 all prior items are resolved.");
    expect(incompleteNoTally.indexOf("cause:")).toBeLessThan(incompleteNoTally.indexOf("### Findings"));

    const partial = render(RENDER_FINDINGS, { incomplete: { reason: "Seat timed out", unscanned: ["src/c.ts"] } });
    expect(partial.split("\n")[0]).toBe("## \u23F8\uFE0F Verdict: `incomplete` \u00b7 86 / 100 (partial)");
    expect(partial).toContain("cause: Seat timed out\nunscanned: src/c.ts");
    expect(partial).not.toContain("## \u{1F4CB} Review");
    expect(partial.split("\n").filter((line) => line === "| 0 | **1** | 0 | **1** |")).toHaveLength(1);

    expect(renderReviewMarkdown(LEGACY_ENVELOPE).split("\n")[0]).toBe("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 86 / 100");

    const meta = renderReviewMarkdown(SETTLED_REVIEW, { round: 1, headSha: "a4f9c2e1234567890", gateFloor: 80 });
    expect(meta).toContain("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 86 / 100\n\nRound 1 \u00b7 `a4f9c2e` \u00b7 Gate 80\n\n| \u{1F534} Must-fix");
    expect(meta).not.toContain("Gate 80 passed");
    const failedFloor = renderReviewMarkdown(SETTLED_REVIEW, { round: 2, headSha: "abcdef123456", gateFloor: 90 });
    expect(failedFloor).toContain("Round 2 \u00b7 `abcdef1` \u00b7 Gate 90\n\n|");
    expect(failedFloor).not.toContain("Gate 90 passed");
    const roundOnly = renderReviewMarkdown(SETTLED_REVIEW, { round: 3 });
    expect(roundOnly).toContain("\n\nRound 3\n\n|");

    const customEmpty = renderReviewMarkdown(
      { schema: "mstar.review/v1", verdict: "ship it", findings: [] },
      { emptyFindingsText: "All clear this round." },
    );
    expect(customEmpty).toContain("### Findings\n\nAll clear this round.");
    const blankEmpty = renderReviewMarkdown(
      { schema: "mstar.review/v1", verdict: "ship it", findings: [] },
      { emptyFindingsText: "   " },
    );
    expect(blankEmpty).toContain("### Findings\n\nNo open findings \u2014 all prior items are resolved.");
  });

  test("renders locations, collapses newlines, degrades broken fields, and keeps envelope order", () => {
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
      "#### \u{1F7E0} `src/a.ts:3-9` \u2014 Range",
      "#### \u26AA `src/b.ts:7` \u2014 Single",
      "#### \u26AA `src/c.ts:4` \u2014 Degenerate",
      "#### \u26AA `src/d.ts` \u2014 Path only",
      "#### \u26AA repo-wide \u2014 Repo wide",
    ]) {
      expect(locations).toContain(expected);
    }

    const collapsed = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "needs\nfixes",
      findings: [{ mergeClass: "must\nfix", title: "Pipe | and\nbreak", category: "Docs\nsplit", body: "x" }],
    } as unknown as MstarReviewV1);
    expect(collapsed.split("\n")[0]).toBe("## \u2022 Verdict: `needs fixes`");
    expect(collapsed).toContain("#### \u2022 repo-wide \u2014 Pipe | and break");
    expect(collapsed).toContain("- **Why**: x (`Docs split`)");
    expect(collapsed.split("\n").filter((line) => line.startsWith("#### "))).toHaveLength(1);

    const badTypes = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "needs fixes",
      findings: [{ mergeClass: "nit", title: 42, body: { text: "x" }, category: 7, file_path: ["a.ts"], line_start: 3, fix: 9 }],
    } as unknown as MstarReviewV1);
    expect(badTypes).toContain("#### \u26AA repo-wide \u2014");
    expect(badTypes).toContain("- **Why**: none");
    expect(badTypes).not.toContain("- **Category**:");
    expect(badTypes).not.toContain("- **Fix**:");
    expect(badTypes).not.toContain("- **Location**:");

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
    expect(ordered).toContain("#### \u2022 repo-wide \u2014 Unknown class");
    expect(ordered.indexOf("#### \u2022 repo-wide \u2014 Unknown class")).toBeLessThan(ordered.indexOf("#### \u26AA repo-wide \u2014 Second"));

    const proto = renderReviewMarkdown({
      schema: "mstar.review/v1",
      verdict: "constructor",
      findings: [{ mergeClass: "toString", title: "Proto class", body: "x" }],
    } as unknown as MstarReviewV1);
    expect(proto.split("\n")[0]).toBe("## \u2022 Verdict: `constructor`");
    expect(proto).toContain("#### \u2022 repo-wide \u2014 Proto class");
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
      expect(rendered).not.toContain("Must-fix");
      expect(rendered).not.toContain("/ 100");
      expect(rendered).not.toContain("undefined");
    }
  });

  test("normalizes boundary newlines, indents fenced bodies in the bullet column, and omits blank fixes", () => {
    const noisy = renderReviewMarkdown({ ...SETTLED_REVIEW, summary_md: `\r\n${NARRATIVE}\n\n` });
    expect(noisy).not.toContain("\r");
    expect(noisy.split("\n")[0]).toBe("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 86 / 100");
    expect(noisy).toContain(`\n\n${NARRATIVE}\n\n### Findings`);
    expect(noisy).not.toMatch(/\n{3,}/);
    expect(noisy.endsWith("\n")).toBe(false);

    const lastNarrative = renderReviewMarkdown({ ...SETTLED_REVIEW, findings: [], summary_md: `${NARRATIVE}\n` });
    expect(lastNarrative).toContain(`\n\n${NARRATIVE}\n\n### Findings`);
    expect(lastNarrative).toContain("No open findings \u2014 all prior items are resolved.");
    expect(lastNarrative.indexOf(NARRATIVE)).toBeLessThan(lastNarrative.indexOf("### Findings"));
    expect(lastNarrative).not.toMatch(/\n{3,}/);
    expect(lastNarrative.endsWith("\n")).toBe(false);

    const trailingBody = render([{ ...RENDER_FINDINGS[1]!, body: "Rename the helper.\n" }]);
    expect(trailingBody).not.toMatch(/\n{3,}/);
    expect(trailingBody.endsWith("\n")).toBe(false);

    const fenced = render([{ mergeClass: "should-fix", title: "Fenced evidence", body: "```ts\nconst a = 1;\n```\n\nAfter the fence." }]);
    const expectedFence = "- **Why**:\n  ```ts\n  const a = 1;\n  ```\n\n  After the fence.";
    expect(fenced).toContain(expectedFence);
    expect(fenced).not.toContain(`${" ".repeat("- **Why**: ".length)}\`\`\`ts`);

    const lines = renderReviewMarkdown(SETTLED_REVIEW).split("\n");
    expect([...lines].reverse().find((line) => line.startsWith("- **"))).toBe("- **Why**: Rename the helper.");
  });
});

describe("summary_md optional seat narrative", () => {
  test("absent summary_md validates; blank or non-string summary_md is refused and throws TypeError in synthesizeReview", () => {
    const absent = synthesizeReview({ findings: [] });
    expect("summary_md" in absent).toBe(false);
    expect(validateMstarReviewV1(absent).ok).toBe(true);
    const absentBody = renderReviewMarkdown(absent);
    expect(absentBody).toContain("No open findings \u2014 all prior items are resolved.");
    expect(absentBody.indexOf("Verdict:")).toBeLessThan(absentBody.indexOf("### Findings"));
    expect(absentBody.endsWith("No open findings \u2014 all prior items are resolved.")).toBe(true);
    expect(absentBody).not.toContain("## \u{1F4CB} Review");

    for (const bad of ["   ", 42]) {
      const gate = validateMstarReviewV1({ ...SETTLED_REVIEW, summary_md: bad } as unknown as MstarReviewV1);
      expect(gate.ok).toBe(false);
      expect(gate.violations.map((v) => v.code)).toContain("review.blank-summary");
      expect(() => synthesizeReview({ findings: [], summary_md: bad } as unknown as Parameters<typeof synthesizeReview>[0])).toThrow(TypeError);
    }
    const ignored = renderReviewMarkdown({ ...SETTLED_REVIEW, summary_md: 42 } as unknown as MstarReviewV1);
    expect(ignored).not.toContain("## \u{1F4CB} Review");
    expect(ignored).not.toContain("42");
  });
});

describe("Gate Card V1 helpers and fix field", () => {
  test("exports verdict head, tally table, and finding block helpers", () => {
    expect(REVIEW_EMOJI.nit).toBe("\u26AA");
    expect(renderVerdictHead(SETTLED_REVIEW)).toBe("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 86 / 100");
    const headed = renderVerdictHead(SETTLED_REVIEW, { round: 1, headSha: "a4f9c2e1234567890", gateFloor: 80 });
    expect(headed.split("\n")[0]).toBe("## \u26A0\uFE0F Verdict: `needs fixes` \u00b7 86 / 100");
    expect(headed).toContain("\n\nRound 1 \u00b7 `a4f9c2e` \u00b7 Gate 80");
    expect(headed).not.toContain("passed");
    expect(headed.split("\n\n")).toHaveLength(2);
    const failedHead = renderVerdictHead(SETTLED_REVIEW, { headSha: "abcdef123456", gateFloor: 90 });
    expect(failedHead).toContain("`abcdef1` \u00b7 Gate 90");
    expect(failedHead).not.toContain("passed");

    const tableLines = renderTallyTable(COMPUTED_TALLY).split("\n");
    expect(tableLines).toHaveLength(3);
    expect(tableLines[0]).toBe("| \u{1F534} Must-fix | \u{1F7E0} Should-fix | \u{1F7E1} May-fix | \u26AA Nit |");
    expect(tableLines[1]).toBe("| :---: | :---: | :---: | :---: |");
    expect(tableLines[2]).toBe("| 0 | **1** | 0 | **1** |");
    expect(renderTallyTable(null)).toBe("");
    expect(renderTallyTable(undefined)).toBe("");
    expect(renderTallyTable({} as unknown as MstarReviewTally)).toBe("");

    const block = renderFindingBlock({
      mergeClass: "must-fix",
      category: "security",
      file_path: "src/a.ts",
      line_start: 4,
      line_end: 9,
      title: "Timing leak",
      body: "Digest comparison leaks timing.",
      fix: "Compare buffers with timingSafeEqual.",
    });
    const blockLines = block.split("\n");
    expect(blockLines).toHaveLength(4);
    expect(blockLines[0]).toBe("#### \u{1F534} `src/a.ts:4-9` \u2014 Timing leak");
    expect(blockLines[1]).toBe("");
    expect(blockLines[2]).toBe("- **Why**: Digest comparison leaks timing. (`security`)");
    expect(blockLines[3]).toBe("- **Fix**: Compare buffers with timingSafeEqual.");

    const multi = renderFindingBlock({ mergeClass: "nit", title: "Multi", body: "line one\nline two", fix: "first\nsecond" });
    expect(multi).toContain("- **Why**:\n  line one\n  line two");
    expect(multi).toContain("- **Fix**:\n  first\n  second");
  });

  test("keeps a closing code fence intact and puts multi-line body categories outside the code block", () => {
    const block = renderFindingBlock({
      mergeClass: "should-fix",
      category: "bug",
      file_path: "src/a.ts",
      title: "Fenced body",
      body: "Intro.\n\n```ts\nconst a = 1;\n```",
    });
    const lines = block.split("\n");
    const openingFence = lines.findIndex((line) => line === "  ```ts");
    const closingFence = lines.findIndex((line) => line === "  ```");
    expect(openingFence).toBeGreaterThan(-1);
    expect(closingFence).toBeGreaterThan(openingFence);
    expect(lines[closingFence]).toBe("  ```");
    expect(lines[closingFence + 1]).toBe("  (`bug`)");
    for (const line of lines.slice(openingFence, closingFence + 1)) {
      expect(line).not.toContain("(`bug`)");
    }
    expect(lines.some((line) => line.endsWith("``` (`bug`)"))).toBe(false);
    expect(block).not.toContain("- **Category**:");
    expect(block).not.toContain("- **Location**:");
    expect(block).not.toContain("- **Merge class**:");
  });

  test("accepts string fix, refuses non-string fix, carries fix through synthesizeReview, and omits blank fixes", () => {
    const withFix = {
      ...BAND_ENVELOPE,
      findings: [{ ...KNOWN_FINDING, fix: "Guard null before dereference." }],
    };
    expect(validateMstarReviewV1(withFix)).toMatchObject({ ok: true, violations: [] });
    expect(validateMstarReviewV1({ ...withFix, findings: [{ ...KNOWN_FINDING, fix: 42 }] }).violations.map((v) => v.code)).toContain("review.invalid-fix");
    expect(validateMstarReviewV1({ ...withFix, findings: [{ ...KNOWN_FINDING, fix: null }] }).violations.map((v) => v.code)).toContain("review.invalid-fix");

    const synthesized = synthesizeReview({ findings: [{ mergeClass: "should-fix", title: "T", body: "B", fix: "Do this." }] });
    expect(synthesized.findings[0]?.fix).toBe("Do this.");
    expect(validateMstarReviewV1(synthesized).ok).toBe(true);

    for (const fix of ["", "   ", "\n"]) {
      const block = renderFindingBlock({ mergeClass: "nit", title: "T", body: "B", fix });
      expect(block).not.toContain("- **Fix**:");
    }
  });

  test("Gate Card V1 output stays English GFM without legacy headings, jargon, or forbidden HTML", () => {
    const body = renderReviewMarkdown(SETTLED_REVIEW, { round: 1, headSha: "a4f9c2e1234567890", gateFloor: 80 });
    for (const forbidden of [
      "## \u{1F4CB} Review",
      "| Findings | Count |",
      "Plan to fix",
      "Location",
      "Merge class",
      "style=",
      "<style",
      "<script",
      "<svg",
      "invalid-output",
      "recheckable",
      "over cap",
      "context coverage",
      "Bot-PR",
      "RP",
    ]) {
      expect(body).not.toContain(forbidden);
    }
    expect(body).not.toContain("https://");
  });

  test("enforces Override Invariant and optional gatePassed in renderVerdictHead", () => {
    const shipPass = synthesizeReview({
      findings: [{ mergeClass: "may-fix", title: "T", body: "B" }],
    });
    const shipPassHead = renderVerdictHead(shipPass, {
      round: 1,
      headSha: "a4f9c2e1234567890",
      gateFloor: 80,
    });
    expect(shipPassHead).toContain("Round 1 \u00b7 `a4f9c2e` \u00b7 Gate 80 passed");

    const shipBelowFloor = synthesizeReview({
      findings: Array.from({ length: 6 }, () => ({ mergeClass: "may-fix" as const, title: "T", body: "B" })),
    });
    expect(shipBelowFloor.verdict).toBe("ship it");
    expect(shipBelowFloor.tally?.scorePct).toBe(85);
    const shipBelowHead = renderVerdictHead(shipBelowFloor, {
      round: 1,
      headSha: "a4f9c2e1234567890",
      gateFloor: 90,
    });
    expect(shipBelowHead).toContain("Gate 90");
    expect(shipBelowHead).not.toContain("passed");

    const shipIncomplete = { ...shipPass, incomplete: INCOMPLETE_FACT };
    expect(
      renderVerdictHead(shipIncomplete, { headSha: "a4f9c2e", gateFloor: 80 }),
    ).not.toContain("passed");
    expect(
      renderVerdictHead(shipIncomplete, { headSha: "a4f9c2e", gateFloor: 80, gatePassed: true }),
    ).not.toContain("passed");

    for (const verdict of ["needs fixes", "blocked", "incomplete", "custom"] as const) {
      const blocking = {
        ...SETTLED_REVIEW,
        verdict,
      } as unknown as MstarReviewV1;
      expect(
        renderVerdictHead(blocking, { headSha: "a4f9c2e", gateFloor: 80 }),
      ).not.toContain("passed");
      expect(
        renderVerdictHead(blocking, { headSha: "a4f9c2e", gateFloor: 80, gatePassed: true }),
      ).not.toContain("passed");
    }

    const shipGateFalse = renderVerdictHead(shipPass, {
      round: 1,
      headSha: "a4f9c2e",
      gateFloor: 80,
      gatePassed: false,
    });
    expect(shipGateFalse).toContain("Gate 80");
    expect(shipGateFalse).not.toContain("passed");

    expect(
      renderVerdictHead(shipPass, { round: 1, headSha: "a4f9c2e", gateFloor: 80, gatePassed: true }),
    ).toContain("Gate 80 passed");
    expect(
      renderVerdictHead(shipBelowFloor, { round: 1, headSha: "a4f9c2e", gateFloor: 90, gatePassed: true }),
    ).toContain("Gate 90 passed");
    expect(
      renderVerdictHead(
        { schema: "mstar.review/v1", verdict: "ship it", findings: [] },
        { round: 1, headSha: "a4f9c2e", gateFloor: 80, gatePassed: true },
      ),
    ).toContain("Gate 80 passed");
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
