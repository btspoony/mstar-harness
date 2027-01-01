// see skills/mstar-iteration/references/pr-stack.md
// see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
import { describe, expect, test } from "bun:test";
import { findCommentPointers, findUnclassifiedComments, lintIterationCompass, type CommentPointer } from "./lint.js";

describe("findCommentPointers", () => {
  test("returns path targets with comment spans and ignores non-comment/unresolvable forms", () => {
    expect(findCommentPointers("// see docs/lock.md and packages/engine/src/lint.ts\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/lock.md" },
      { line: 1, startLine: 1, endLine: 1, target: "packages/engine/src/lint.ts" },
    ]);
    expect(findCommentPointers("/*\n * see skills/mstar-coding-behavior/references/comments.md\n */\nconst a = 1;\n")).toEqual([
      { line: 2, startLine: 1, endLine: 3, target: "skills/mstar-coding-behavior/references/comments.md" },
    ]);
    expect(findCommentPointers("/*\n * see docs/lock.md */\nconst a = 1;\n")).toEqual([
      { line: 2, startLine: 1, endLine: 2, target: "docs/lock.md" },
    ]);
    expect(findCommentPointers("// see docs/lock.md.\n")).toEqual([{ line: 1, startLine: 1, endLine: 1, target: "docs/lock.md" }]);
    expect(findCommentPointers('const s = "docs/lock.md";\n')).toEqual([]);
    expect(findCommentPointers("// see docs/lock.md\nconst s = 'packages/engine';\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/lock.md" },
    ]);
    expect(findCommentPointers("// see ./docs/adr/README.md\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/adr/README.md" },
    ]);
    expect(findUnclassifiedComments("// see ./docs/adr/README.md\n")).toEqual([]);
    expect(findCommentPointers("// Docs/lock.md\n")).toEqual([]);
    expect(findCommentPointers("// assets/docs/adr/README.md\n")).toEqual([]);
    expect(findUnclassifiedComments("// Docs/lock.md\n")).toHaveLength(1);
    expect(findUnclassifiedComments("// assets/docs/adr/README.md\n")).toHaveLength(1);
    expect(findCommentPointers("/** see docs/missing.md */\nexport function f() {}\n")).toEqual([]);
    expect(findCommentPointers("/** see docs/missing.md */\nconst x = 1;\n")).toEqual([
      { line: 1, startLine: 1, endLine: 1, target: "docs/missing.md" },
    ]);
    for (const text of [
      "// see https://example.com/docs/wire-format\n",
      "// see https://example.com/ADR-0007 for context\n",
      "// ADR-0007 owns this ordering\n",
      "// tracked in #123\n",
      "// issue 123 records the tradeoff\n",
      "// contract \u00a74.2\n",
    ]) {
      expect(findCommentPointers(text)).toEqual([]);
    }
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
const STACK_HEAD = "\n## PR stack\n\n| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |\n|---|---|---|---|---|---|---|\n";
const BUILD_HEAD = "\n## PR stack\n\n| # | Accountable plan | Repo / PR | Build |\n|---|---|---|---|\n";
const LAGGING_PLANS = "## Plans\n\n| plan_id | Name | Status |\n|---|---|---|\n| p1-store | Store | InProgress |\n";
const compassDoc = (plans: string, stack = "") => `# Iteration compass\n\n## Plans\n\n${plans}\n${stack}`;
const codesOf = (r: { violations: { code: string }[] }) => r.violations.map((v) => v.code);

describe("lintIterationCompass build column and row cells", () => {
  test("Build column rules: absent column ok, empty/fail reported, pass tokens ok, out-of-window ignored", () => {
    expect(lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}| s1 | p1-store | o/r #6 | layer <- main | a -> b | ready | pending |\n`)).toEqual({ ok: true, violations: [] });
    const empty = lintIterationCompass(`${COMPASS_HEAD}${BUILD_HEAD}| s1 | p1-store | o/r #6 | |\n`);
    expect(codesOf(empty)).toEqual(["lint.iteration.pr-stack-missing-build"]);
    expect(empty.violations[0]?.severity).toBe("medium");
    expect(empty.violations[0]?.message).toContain('"p1-store"');
    expect(empty.violations[0]?.fix).toContain("pass (<command>)");
    expect(lintIterationCompass(`${COMPASS_HEAD}${BUILD_HEAD}| s1 | p1-store | o/r #6 | pass |\n| s2 | p-unrelated | o/r #9 | |\n`)).toEqual({ ok: true, violations: [] });
    for (const cell of ["Pass", "PASS", "pass", "pass (cargo check)", "PASS (bun run typecheck)"]) {
      expect(lintIterationCompass(`${COMPASS_HEAD}${BUILD_HEAD}| s1 | p1-store | o/r #6 | ${cell} |\n`)).toEqual({ ok: true, violations: [] });
    }
    for (const cell of ["fail (cargo check)", "passing", "not pass", "passed (cargo check)"]) {
      expect(codesOf(lintIterationCompass(`${COMPASS_HEAD}${BUILD_HEAD}| s1 | p1-store | o/r #6 | ${cell} |\n`))).toEqual(["lint.iteration.pr-stack-missing-build"]);
    }
  });

  test.each([
    ["N/A", "", []],
    ["n/a", "", []],
    ["None", "", []],
    ["\u2014", "", []],
    ["-", "", []],
    ["", "pass (cargo check)", ["lint.iteration.pr-stack-missing-row"]],
    ["pending", "pass (cargo check)", ["lint.iteration.pr-stack-missing-row"]],
    [" Pending ", "", ["lint.iteration.pr-stack-missing-row"]],
    ["TBD", "", ["lint.iteration.pr-stack-missing-row"]],
    ["todo", "", ["lint.iteration.pr-stack-missing-row"]],
    ["o/r #6", "pass (cargo check)", []],
    ["o/r #6", "Pass", []],
    ["o/r #6", "PASS (bun run typecheck)", []],
    ["o/r #6", "", ["lint.iteration.pr-stack-missing-build"]],
    ["o/r #6", "fail (cargo check)", ["lint.iteration.pr-stack-missing-build"]],
  ] as ReadonlyArray<[string, string, string[]]>)("Repo / PR %j with Build %j -> %j", (pr, build, codes) => {
    expect(codesOf(lintIterationCompass(`${COMPASS_HEAD}${BUILD_HEAD}| s1 | p1-store | ${pr} | ${build} |\n`))).toEqual(codes);
  });

  test("table without Repo / PR keeps build silence; superseded rows require absorbing row", () => {
    expect(lintIterationCompass(`${COMPASS_HEAD}\n## PR stack\n\n| # | Accountable plan | Build |\n|---|---|---|\n| s1 | p1-store | |\n`)).toEqual({ ok: true, violations: [] });
    const superseded = lintIterationCompass(`${COMPASS_HEAD}\n## PR stack\n\n| # | Accountable plan | Repo / PR | Superseded by |\n|---|---|---|---|\n| s1 | p1-store | o/r #6 | o/r #7 |\n`);
    expect(codesOf(superseded)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(superseded.violations[0]?.message).toContain('"p1-store"');
    expect(lintIterationCompass(`${COMPASS_HEAD}\n## PR stack\n\n| # | Accountable plan | Repo / PR | Superseded by |\n|---|---|---|---|\n| s1 | p1-store | o/r #6 | o/r #7 |\n| s2 | p1-store | o/r #7 | |\n`)).toEqual({ ok: true, violations: [] });
  });

  test.each([
    ["empty build", "| # | Accountable plan | Repo / PR | Build |\n|---|---|---|---|\n| s1 | p1-store | o/r #6 | |\n", "lint.iteration.pr-stack-missing-build"],
    ["no row", "| # | Accountable plan | Repo / PR | Build |\n|---|---|---|---|\n| s1 | p-unrelated | o/r #9 | pass (cargo check) |\n", "lint.iteration.pr-stack-missing-row"],
    ["pending row", "| # | Accountable plan | Repo / PR | Build |\n|---|---|---|---|\n| s1 | p1-store | pending | pass (cargo check) |\n", "lint.iteration.pr-stack-missing-row"],
    ["superseded row", "| # | Accountable plan | Repo / PR | Superseded by |\n|---|---|---|---|\n| s1 | p1-store | o/r #6 | o/r #7 |\n", "lint.iteration.pr-stack-missing-row"],
  ])("store-Done window judges lagging Status cell (%s)", (_label, stack, code) => {
    const compass = `# Iteration compass\n\n${LAGGING_PLANS}\n## PR stack\n\n${stack}`;
    expect(lintIterationCompass(compass).violations).toEqual([]);
    const stored = lintIterationCompass(compass, { storedDonePlanIds: ["p1-store"] });
    expect(codesOf(stored)).toEqual([code]);
    expect(stored.violations[0]?.message).toContain('"p1-store"');
  });
});

describe("lintIterationCompass structure, formatting, and windows", () => {
  test("missing row, complete rows, em-dash PR, empty/non-Done Plans, and missing section", () => {
    const missing = lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}| s1 | p2-board | o/r #7 | layer <- main | a -> b | reviewing | pending |\n`);
    expect(missing.ok).toBe(false);
    expect(codesOf(missing)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(missing.violations[0]?.message).toContain("p1-store");

    expect(lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}| s1 | p1-store | o/r #6 | layer <- main | a -> b | ready | pending |\n| s2 | p2-board | o/r #7 | layer <- s1 | b -> c | reviewing | pending |\n`)).toEqual({ ok: true, violations: [] });
    expect(lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}| s1 | p1-store | \u2014 | layer <- main | a -> b | landed | empty range |\n`)).toEqual({ ok: true, violations: [] });
    expect(codesOf(lintIterationCompass(COMPASS_HEAD))).toEqual(["lint.iteration.pr-stack-missing-section"]);
    expect(lintIterationCompass(compassDoc("| plan_id | Name | Status |\n|---|---|---|", STACK_HEAD))).toEqual({ ok: true, violations: [] });
    expect(lintIterationCompass(compassDoc("| plan_id | Name | Status |\n|---|---|---|\n| p2-board | Planboard | InProgress |", STACK_HEAD))).toEqual({ ok: true, violations: [] });
    expect(lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}| s1 | **p1-store** | \u2014 | layer <- main | a -> b | landed | empty range |\n`)).toEqual({ ok: true, violations: [] });
  });

  test("ignores secondary tables and fenced tables, handles prose before Plans and escaped pipes", () => {
    expect(codesOf(lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}\nProse.\n\n| name | Accountable plan |\n|---|---|\n| example | p1-store |\n`))).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(codesOf(lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}\n~~~\n| s1 | p1-store | o/r #6 | layer <- main | a -> b | landed | merged |\n~~~\n`))).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(codesOf(lintIterationCompass(compassDoc("Prose.\n\n| plan_id | Name | Status |\n|---|---|---|\n| p1-store | Store | Done |", `${STACK_HEAD}| s1 | p2-board | o/r #7 | layer <- main | a -> b | reviewing | pending |\n`)))).toEqual(["lint.iteration.pr-stack-missing-row"]);
    const escaped = lintIterationCompass(compassDoc("| plan_id | Name | Status | Notes |\n|---|---|---|---|\n| p-first | Import A \\| B | Done | |", "\n## PR stack\n\n| # | Accountable plan | Repo / PR |\n|---|---|---|\n| s1 | p-later | o/r #7 |\n"));
    expect(codesOf(escaped)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(escaped.violations[0]?.message).toContain('"p-first"');
    const unclosed = lintIterationCompass(compassDoc("| plan_id | Name | Status |\n|---|---|---|\n| p1-store | Store | Done |", "\n```\n## PR stack\n\n| # | Accountable plan | Repo / PR |\n|---|---|---|\n| s1 | p1-store | o/r #6 |\n"));
    expect(codesOf(unclosed)).toEqual(["lint.iteration.pr-stack-missing-section"]);
    expect(unclosed.violations[0]?.message).toContain('"p1-store"');
  });

  test("id matching is exact across underscores, code spans, bold markers, and padding", () => {
    const stack = (id: string) => `\n## PR stack\n\n| # | Accountable plan | Repo / PR |\n|---|---|---|\n| s1 | ${id} | o/r #1 |\n`;
    const cases: ReadonlyArray<[string, string, string | null]> = [
      ["| p_1 | U | Done |\n| p1 | P | Done |", "p1", '"p_1"'],
      ["| `_p1_` | U | Done |\n| p1 | P | Done |", "p1", '"_p1_"'],
      ["| p1 | P | Done |", "`**p1**`", '"p1"'],
      ["| `**p1**` | M | Done |", "p1", '"**p1**"'],
      ["| p1 | P | Done |", "`p1`", null],
      ["| ` p1 ` | P | Done |", "p1", 'plan " p1 "'],
    ];
    for (const [rows, stackId, expectedMissing] of cases) {
      const res = lintIterationCompass(compassDoc(`| plan_id | Name | Status |\n|---|---|---|\n${rows}`, stack(stackId)));
      if (expectedMissing === null) expect(res).toEqual({ ok: true, violations: [] });
      else {
        expect(codesOf(res)).toEqual(["lint.iteration.pr-stack-missing-row"]);
        expect(res.violations[0]?.message).toContain(expectedMissing);
      }
    }
    const paddedStack = lintIterationCompass(`${COMPASS_HEAD}${STACK_HEAD}| s1 | \` p1-store \` | o/r #6 | layer <- main | a -> b | ready | pending |\n`);
    expect(codesOf(paddedStack)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(paddedStack.violations[0]?.message).toContain('plan "p1-store"');
  });

  test("missing headers and untilPlanId windows report exact diagnostics", () => {
    const noAccountable = lintIterationCompass(compassDoc("| plan_id | Name | Status |\n|---|---|---|\n| p-first | Import A | Done |", "\n## PR stack\n\n| Layer | Notes |\n|---|---|\n| s1 | p-first |\n"));
    expect(codesOf(noAccountable)).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(noAccountable.violations[0]?.message).toContain('"Accountable plan" column');
    expect(noAccountable.violations[0]?.fix).toContain("Accountable plan");

    for (const [header, missing] of [
      ["| plan_id | Name | State |", "Status"],
      ["| id | Name | Status |", "plan_id"],
    ] as const) {
      const res = lintIterationCompass(compassDoc(`${header}\n|---|---|---|\n| p1-store | Store | Done |`, "\n## PR stack\n\n| # | Accountable plan | Repo / PR |\n|---|---|---|\n| s1 | p1-store | o/r #6 |\n"));
      expect(codesOf(res)).toEqual(["lint.iteration.plans-header-missing"]);
      expect(res.violations[0]?.message).toContain(`"${missing}"`);
      expect(res.violations[0]?.fix).toContain(missing);
    }

    const twoPlans = compassDoc("| plan_id | Name | Status |\n|---|---|---|\n| p1-store | Store | Done |\n| p2-board | Board | Done |", STACK_HEAD);
    expect(codesOf(lintIterationCompass(twoPlans, { untilPlanId: "p2-board" }))).toEqual(["lint.iteration.pr-stack-missing-row"]);
    expect(lintIterationCompass(twoPlans, { untilPlanId: "p1-store" })).toEqual({ ok: true, violations: [] });
    expect(lintIterationCompass(twoPlans, { untilPlanId: "p9-absent" }).violations).toHaveLength(2);

    const noSection = compassDoc("| plan_id | Name | Status |\n|---|---|---|\n| p1-store | Store | Done |\n| p2-board | Board | Done |");
    const all = lintIterationCompass(noSection);
    expect(codesOf(all)).toEqual(["lint.iteration.pr-stack-missing-section"]);
    expect(all.violations[0]?.message).toContain('"p1-store"');
    expect(all.violations[0]?.message).toContain('"p2-board"');
    const earlier = lintIterationCompass(noSection, { untilPlanId: "p2-board" });
    expect(earlier.violations[0]?.message).toContain('"p1-store"');
    expect(earlier.violations[0]?.message).not.toContain('"p2-board"');
  });
});

describe("declaration doc-comment exemption parity", () => {
  const findPointers = findCommentPointers as unknown as (
    fileText: string,
    dialect: "c" | "hash",
    filePath?: string,
  ) => CommentPointer[];

  test("exempts Rust and TypeScript declaration docs from both comment finders", () => {
    const rust = "/** See docs/commands.md for the contract. */\n#[derive(Debug)]\npub struct Demo;\n";
    expect(findUnclassifiedComments(rust, "c", "src/lib.rs")).toEqual([]);
    expect(findPointers(rust, "c", "src/lib.rs")).toEqual([]);

    const ts = "/** See docs/commands.md for the contract. */\nexport interface Demo {\n  /** See docs/commands.md for the member contract. */\n  value: string;\n}\n";
    expect(findUnclassifiedComments(ts, "c", "src/demo.ts")).toEqual([]);
    expect(findPointers(ts, "c", "src/demo.ts")).toEqual([]);
  });

  test("keeps non-exempt local doc blocks reportable by both finders", () => {
    const rustLocal = "pub fn demo() -> u8 {\n  /** See docs/commands.md for the local note. */\n  const VALUE: u8 = 1;\n  VALUE\n}\n";
    expect(findPointers(rustLocal, "c", "src/lib.rs").map((pointer) => pointer.target)).toEqual(["docs/commands.md"]);

    const tsLocal = "export function demo(): number {\n  /** See docs/commands.md for the local note. */\n  return 1;\n}\n";
    expect(findPointers(tsLocal, "c", "src/demo.ts").map((pointer) => pointer.target)).toEqual(["docs/commands.md"]);

    const rustLocalPlain = "pub fn demo() -> u8 {\n  /** Local function note. */\n  const VALUE: u8 = 1;\n  VALUE\n}\n";
    expect(findUnclassifiedComments(rustLocalPlain, "c", "src/lib.rs")).toHaveLength(1);
    expect(findPointers(rustLocalPlain, "c", "src/lib.rs")).toEqual([]);

    const tsLocalPlain = "export function demo(): number {\n  /** Local function note. */\n  return 1;\n}\n";
    expect(findUnclassifiedComments(tsLocalPlain, "c", "src/demo.ts")).toHaveLength(1);
    expect(findPointers(tsLocalPlain, "c", "src/demo.ts")).toEqual([]);
  });
});
