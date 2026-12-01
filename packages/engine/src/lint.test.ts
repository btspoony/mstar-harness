import { describe, expect, test } from "bun:test";
import { findCommentPointers, findUnclassifiedComments, lintIterationCompass } from "./lint.js";

describe("findCommentPointers", () => {
  test("returns path targets with the comment span", () => {
    expect(findCommentPointers("// see docs/lock.md and packages/engine/src/lint.ts\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/lock.md" },
      { line: 1, startLine: 1, endLine: 1, target: "packages/engine/src/lint.ts" },
    ]);
    expect(findCommentPointers("/*\n * see skills/mstar-coding-behavior/references/comments.md\n */\nconst a = 1;\n")).toEqual([
      { line: 2, startLine: 1, endLine: 3, target: "skills/mstar-coding-behavior/references/comments.md" },
    ]);
  });

  test("a two-line block reports the pointer on its own line", () => {
    expect(findCommentPointers("/*\n * see docs/lock.md */\nconst a = 1;\n")).toEqual([
      { line: 2, startLine: 1, endLine: 2, target: "docs/lock.md" },
    ]);
  });

  test("a trailing sentence mark is not part of the path", () => {
    expect(findCommentPointers("// see docs/lock.md.\n")).toEqual([{ line: 1, startLine: 1, endLine: 1, target: "docs/lock.md" }]);
  });

  test("reads comment text only, never a string literal", () => {
    expect(findCommentPointers('const s = "docs/lock.md";\n')).toEqual([]);
    expect(findCommentPointers("// see docs/lock.md\nconst s = 'packages/engine';\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/lock.md" },
    ]);
  });

  test("accepts one optional ./ prefix and normalizes it away", () => {
    expect(findCommentPointers("// see ./docs/adr/README.md\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/adr/README.md" },
    ]);
    expect(findUnclassifiedComments("// see ./docs/adr/README.md\n")).toEqual([]);
  });

  test("path matching is case-sensitive and starts at a root boundary", () => {
    expect(findCommentPointers("// Docs/lock.md\n")).toEqual([]);
    expect(findCommentPointers("// assets/docs/adr/README.md\n")).toEqual([]);
    expect(findUnclassifiedComments("// Docs/lock.md\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// assets/docs/adr/README.md\n")).toHaveLength(1);
  });

  test("an exported API doc block is exempt, like the unclassified finder", () => {
    expect(findCommentPointers("/** see docs/missing.md */\nexport function f() {}\n")).toEqual([]);
    expect(findCommentPointers("/** see docs/missing.md */\nconst x = 1;\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/missing.md" },
    ]);
  });

  test("leaves the pointer forms the linter cannot resolve out", () => {
    expect(findCommentPointers("// see https://example.com/docs/wire-format\n")).toEqual([]);
    expect(findCommentPointers("// see https://example.com/ADR-0007 for context\n")).toEqual([]);
    expect(findCommentPointers("// ADR-0007 owns this ordering\n")).toEqual([]);
    expect(findCommentPointers("// tracked in #123\n")).toEqual([]);
    expect(findCommentPointers("// issue 123 records the tradeoff\n")).toEqual([]);
    expect(findCommentPointers("// contract \u00a74.2\n")).toEqual([]);
  });

  test("a hash-dialect comment carries its pointer", () => {
    expect(findCommentPointers("# see scripts/comment-gate-select.sh\n", "hash")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "scripts/comment-gate-select.sh" },
    ]);
  });
});

const COMPASS_HEAD = `# Iteration compass

## Plans

| plan_id | Name | Status | Notes |
|---------|------|--------|-------|
| p1-store | Store authority | Done | |
| p2-board | Planboard | InProgress | depends on p1 |
`;

const COMPASS_STACK_HEAD = `
## PR stack

| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |
|---|---|---|---|---|---|---|
`;

const COMPASS_BUILD_HEAD = `
## PR stack

| # | Accountable plan | Repo / PR | Build |
|---|---|---|---|
`;

describe("lintIterationCompass build column", () => {
  test("a stack table with no Build column reports no build finding", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}| s1 | p1-store | o/r #6 | layer <- main | a -> b | ready | pending |\n`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a real-PR row with an empty Build cell is reported, naming the plan", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | o/r #6 | |\n`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-build"]);
    expect(result.violations[0]?.severity).toBe("medium");
    expect(result.violations[0]?.message).toContain('"p1-store"');
    expect(result.violations[0]?.fix).toContain("pass (<command>)");
  });

  test("pass (cargo check) proves the build", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | o/r #6 | pass (cargo check) |\n`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a fail verdict leaves the build unproven", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | o/r #6 | fail (cargo check) |\n`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-build"]);
  });

  test("an em-dash PR row needs no Build cell", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | \u2014 | |\n`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a row whose Accountable plan is outside the window is ignored", () => {
    const result = lintIterationCompass(
      `${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | o/r #6 | pass |\n| s2 | p-unrelated | o/r #9 | |\n`,
    );
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("only the PASS verdict token is read, in any case", () => {
    for (const cell of ["Pass", "PASS", "pass", "pass (cargo check)", "PASS (bun run typecheck)"]) {
      const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | o/r #6 | ${cell} |\n`);
      expect(result).toEqual({ ok: true, violations: [] });
    }
    for (const cell of ["passing", "not pass", "passed (cargo check)"]) {
      const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | o/r #6 | ${cell} |\n`);
      expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-build"]);
    }
  });
});

/** A `Repo / PR` cell and the violation codes its single-row table must
 * report. An empty range is a row without a PR; a pending row is not a record
 * yet, so it publishes nothing.
 * see skills/mstar-iteration/references/pr-stack.md \u00a7 Records */
const CELL_CASES: ReadonlyArray<{ pr: string; build: string; codes: string[] }> = [
  { pr: "N/A", build: "", codes: [] },
  { pr: "n/a", build: "", codes: [] },
  { pr: "None", build: "", codes: [] },
  { pr: "\u2014", build: "", codes: [] },
  { pr: "-", build: "", codes: [] },
  { pr: "", build: "pass (cargo check)", codes: ["lint.iteration.pr-stack-missing-row"] },
  { pr: "pending", build: "pass (cargo check)", codes: ["lint.iteration.pr-stack-missing-row"] },
  { pr: " Pending ", build: "", codes: ["lint.iteration.pr-stack-missing-row"] },
  { pr: "TBD", build: "", codes: ["lint.iteration.pr-stack-missing-row"] },
  { pr: "todo", build: "", codes: ["lint.iteration.pr-stack-missing-row"] },
  { pr: "o/r #6", build: "pass (cargo check)", codes: [] },
  { pr: "o/r #6", build: "Pass", codes: [] },
  { pr: "o/r #6", build: "PASS (bun run typecheck)", codes: [] },
  { pr: "o/r #6", build: "", codes: ["lint.iteration.pr-stack-missing-build"] },
  { pr: "o/r #6", build: "fail (cargo check)", codes: ["lint.iteration.pr-stack-missing-build"] },
];

describe("PR stack row cells that record no publication", () => {
  for (const { pr, build, codes } of CELL_CASES) {
    test(`Repo / PR ${JSON.stringify(pr)} with Build ${JSON.stringify(build)} reports ${JSON.stringify(codes)}`, () => {
      const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_BUILD_HEAD}| s1 | p1-store | ${pr} | ${build} |\n`);
      expect(result.violations.map((violation) => violation.code)).toEqual(codes);
    });
  }

  test("a table with no Repo / PR column keeps today's row obligation and its build silence", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}
## PR stack

| # | Accountable plan | Build |
|---|---|---|
| s1 | p1-store | |
`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a superseded row is history, so it does not satisfy the plan's obligation", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}
## PR stack

| # | Accountable plan | Repo / PR | Superseded by |
|---|---|---|---|
| s1 | p1-store | o/r #6 | o/r #7 |
`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(result.violations[0]?.message).toContain('"p1-store"');
  });

  test("the absorbing row that names the plan satisfies it", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}
## PR stack

| # | Accountable plan | Repo / PR | Superseded by |
|---|---|---|---|
| s1 | p1-store | o/r #6 | o/r #7 |
| s2 | p1-store | o/r #7 | |
`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a pending row records no publication, so the plan still owes its row", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}
## PR stack

| # | Accountable plan | Repo / PR | Build |
|---|---|---|---|
| s1 | p1-store | pending | pass (cargo check) |
`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
  });

  test("a store-derived Done window still judges a lagging Status cell's build", () => {
    const compass = `# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p1-store | Store | InProgress |

## PR stack

| # | Accountable plan | Repo / PR | Build |
|---|---|---|---|
| s1 | p1-store | o/r #6 | |
`;
    expect(lintIterationCompass(compass).violations).toEqual([]);
    const stored = lintIterationCompass(compass, { storedDonePlanIds: ["p1-store"] });
    expect(stored.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-build"]);
  });

  // A plan Done in the store owes a publication row even while its `Status`
  // cell still lags, so the row obligation reads the store window too: the
  // build check alone would let an unrecorded or unpublished row through.
  // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
  const LAGGING_PLANS = `## Plans

| plan_id | Name | Status |
|---|---|---|
| p1-store | Store | InProgress |
`;

  test("a store-Done plan with a lagging Status cell and no row owes its row", () => {
    const compass = `# Iteration compass

${LAGGING_PLANS}
## PR stack

| # | Accountable plan | Repo / PR | Build |
|---|---|---|---|
| s1 | p-unrelated | o/r #9 | pass (cargo check) |
`;
    expect(lintIterationCompass(compass).violations).toEqual([]);
    const stored = lintIterationCompass(compass, { storedDonePlanIds: ["p1-store"] });
    expect(stored.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(stored.violations[0]?.message).toContain('"p1-store"');
  });

  test("a store-Done plan whose lagging-Status row is pending still owes its row", () => {
    const compass = `# Iteration compass

${LAGGING_PLANS}
## PR stack

| # | Accountable plan | Repo / PR | Build |
|---|---|---|---|
| s1 | p1-store | pending | pass (cargo check) |
`;
    expect(lintIterationCompass(compass).violations).toEqual([]);
    const stored = lintIterationCompass(compass, { storedDonePlanIds: ["p1-store"] });
    expect(stored.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
  });

  test("a store-Done plan whose lagging-Status row is superseded still owes its row", () => {
    const compass = `# Iteration compass

${LAGGING_PLANS}
## PR stack

| # | Accountable plan | Repo / PR | Superseded by |
|---|---|---|---|
| s1 | p1-store | o/r #6 | o/r #7 |
`;
    expect(lintIterationCompass(compass).violations).toEqual([]);
    const stored = lintIterationCompass(compass, { storedDonePlanIds: ["p1-store"] });
    expect(stored.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
  });
});

describe("lintIterationCompass", () => {
  test("a Done plan with no PR stack row is reported, naming the plan", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}| s1 | p2-board | o/r #7 | layer <- main | a -> b | reviewing | pending |\n`);
    expect(result.ok).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.code).toBe("lint.iteration.pr-stack-missing-row");
    expect(result.violations[0]?.message).toContain("p1-store");
  });

  test("every Done plan carrying a row passes", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}| s1 | p1-store | o/r #6 | layer <- main | a -> b | ready | pending |\n| s2 | p2-board | o/r #7 | layer <- s1 | b -> c | reviewing | pending |\n`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("an em-dash PR cell still counts as a row", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}| s1 | p1-store | \u2014 | layer <- main | a -> b | landed | empty range |\n`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a compass without a PR stack section is reported once", () => {
    const result = lintIterationCompass(COMPASS_HEAD);
    expect(result.ok).toBe(false);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-section"]);
  });

  test("a later table under the PR stack heading is not a row of the stack", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}
Prose between the real table and an example table.

| name | Accountable plan |
|---|---|
| example | p1-store |
`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(result.violations[0]?.message).toContain("p1-store");
  });

  test("plan ids compare exactly, so p1 does not account for p_1", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p_1 | Underscored | Done |
| p1 | Plain | Done |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | p1 | o/r #1 |
`);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.code).toBe("lint.iteration.pr-stack-missing-row");
    expect(result.violations[0]?.message).toContain('"p_1"');
  });

  test("prose before the Plans table does not hide its rows", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

This section tracks every plan layer of the iteration.

| plan_id | Name | Status |
|---|---|---|
| p1-store | Store authority | Done |

${COMPASS_STACK_HEAD}| s1 | p2-board | o/r #7 | layer <- main | a -> b | reviewing | pending |
`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(result.violations[0]?.message).toContain("p1-store");
  });

  test("_p1_ is a literal id, distinct from p1", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| \`_p1_\` | Underscored | Done |
| p1 | Plain | Done |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | p1 | o/r #1 |
`);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.code).toBe("lint.iteration.pr-stack-missing-row");
    expect(result.violations[0]?.message).toContain('"_p1_"');
  });

  test("bold wrapping a cell is formatting, not part of the id", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}| s1 | **p1-store** | \u2014 | layer <- main | a -> b | landed | empty range |
`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a code span keeps its contents literal", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p1 | Plain | Done |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | \`**p1**\` | o/r #1 |
`);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.code).toBe("lint.iteration.pr-stack-missing-row");
    expect(result.violations[0]?.message).toContain('"p1"');
  });

  test("a code-formatted id keeps its literal marks in the diagnostic", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| \`**p1**\` | Marked | Done |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | p1 | o/r #1 |
`);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.message).toContain('"**p1**"');
  });

  test("an exactly code-formatted id matches its plan", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p1 | Plain | Done |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | \`p1\` | o/r #1 |
`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a code span keeps leading and trailing spaces, so a padded id is another id", () => {
    const paddedStack = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}| s1 | \` p1-store \` | o/r #6 | layer <- main | a -> b | ready | pending |\n`);
    expect(paddedStack.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(paddedStack.violations[0]?.message).toContain('plan "p1-store"');

    const paddedPlan = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| \` p1 \` | Padded | Done |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | p1 | o/r #1 |
`);
    expect(paddedPlan.violations).toHaveLength(1);
    expect(paddedPlan.violations[0]?.code).toBe("lint.iteration.pr-stack-missing-row");
    expect(paddedPlan.violations[0]?.message).toContain('plan " p1 "');
  });

  test("an empty Plans table reports nothing", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
${COMPASS_STACK_HEAD}`);
    expect(result).toEqual({ ok: true, violations: [] });
  });

  test("a plan that is not Done needs no PR stack row", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p2-board | Planboard | InProgress |
${COMPASS_STACK_HEAD}`);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("a fenced example table is not a row of the stack", () => {
    const result = lintIterationCompass(`${COMPASS_HEAD}${COMPASS_STACK_HEAD}
~~~
| s1 | p1-store | o/r #6 | layer <- main | a -> b | landed | merged |
~~~
`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(result.violations[0]?.message).toContain("p1-store");
  });

  test("an escaped pipe in a Name cell stays cell content, so the Status cell still decides", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status | Notes |
|---|---|---|---|
| p-first | Import A \\| B | Done | |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | p-later | o/r #7 |
`);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.code).toBe("lint.iteration.pr-stack-missing-row");
    expect(result.violations[0]?.message).toContain('"p-first"');
  });

  test("a PR stack table with no Accountable plan column accounts for nothing", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p-first | Import A | Done |

## PR stack

| Layer | Notes |
|---|---|
| s1 | p-first |
`);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.code).toBe("lint.iteration.pr-stack-missing-row");
    expect(result.violations[0]?.message).toContain('"p-first"');
    // The repair is the header, never a cell under a different column name.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    expect(result.violations[0]?.message).toContain('"Accountable plan" column');
    expect(result.violations[0]?.fix).toContain("Accountable plan");
  });

  test("an unclosed fence hides the tail without throwing, and the hidden section reports", () => {
    const result = lintIterationCompass(`# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p1-store | Store | Done |

\`\`\`
## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | p1-store | o/r #6 |
`);
    expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-section"]);
    expect(result.violations[0]?.message).toContain('"p1-store"');
  });

  test("untilPlanId judges only the rows above it, and an id the table lacks leaves the lint's scan unfiltered", () => {
    const compass = `# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p1-store | Store | Done |
| p2-board | Board | Done |
${COMPASS_STACK_HEAD}`;
    const earlier = lintIterationCompass(compass, { untilPlanId: "p2-board" });
    expect(earlier.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(earlier.violations[0]?.message).toContain("p1-store");
    expect(lintIterationCompass(compass, { untilPlanId: "p1-store" })).toEqual({ ok: true, violations: [] });
    // The LINT has no anchor to find, so it scans the whole table. That is the
    // unfiltered rule, not a safe completion window: `plan complete` must not
    // read this as "everything precedes me" (see execution-workflow.test.ts).
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    expect(lintIterationCompass(compass, { untilPlanId: "p9-absent" }).violations).toHaveLength(2);
  });

  test("an absent PR stack section leaves every Done plan unrecorded, and the window still bounds it", () => {
    const compass = `# Iteration compass

## Plans

| plan_id | Name | Status |
|---|---|---|
| p1-store | Store | Done |
| p2-board | Board | Done |
`;
    const all = lintIterationCompass(compass);
    expect(all.violations.map((violation) => violation.code)).toEqual(["lint.iteration.pr-stack-missing-section"]);
    expect(all.violations[0]?.message).toContain('"p1-store"');
    expect(all.violations[0]?.message).toContain('"p2-board"');
    // The earlier-plan window is not widened by the absent table: only the
    // plan above the completing one is named.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const earlier = lintIterationCompass(compass, { untilPlanId: "p2-board" });
    expect(earlier.violations[0]?.message).toContain('"p1-store"');
    expect(earlier.violations[0]?.message).not.toContain('"p2-board"');
  });

  test("a Plans table missing a consumed header is a named violation, never an empty obligation", () => {
    for (const [header, missing] of [
      ["| plan_id | Name | State |", "Status"],
      ["| id | Name | Status |", "plan_id"],
    ] as const) {
      const result = lintIterationCompass(`# Iteration compass

## Plans

${header}
|---|---|---|
| p1-store | Store | Done |

## PR stack

| # | Accountable plan | Repo / PR |
|---|---|---|
| s1 | p1-store | o/r #6 |
`);
      expect(result.ok).toBe(false);
      expect(result.violations.map((violation) => violation.code)).toEqual(["lint.iteration.plans-header-missing"]);
      expect(result.violations[0]?.message).toContain(`"${missing}"`);
      expect(result.violations[0]?.fix).toContain(missing);
      // The unreadable column would otherwise read as "no Done plan", so it
      // must never be reported as a satisfied obligation.
      // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
      expect(result.violations[0]?.code).not.toBe("lint.iteration.pr-stack-missing-row");
    }
  });
});
