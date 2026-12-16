/**
 * CLI `mstar dispatch validate <assignment-file>` — thin engine-backed
 * wrapper over `readAssignmentSource` + `validateAssignmentFields` +
 * `assertDefaultBranchProtected` (mstar-dispatch-gates Assignment field
 * contract; mstar-branch-worktree branch-form + default-protected-branch
 * gates).
 *
 * Exit codes: 0 = OK, 1 = violations / file errors, 2 = usage (missing
 * <assignment-file> arg, slice-2 in-handler convention). The default-branch
 * gate branch is DERIVED FROM THE ASSIGNMENT (create-form name / Working
 * branch / Branch policy branch — qc2 W-1 ); `--branch` and
 * `$MSTAR_WORKING_BRANCH` are context fallbacks for assignments without a
 * branch form. Read-only roles (scout/explore) skip both branch gates.
 * A well-formed `branch_policy: direct on <branch> — <reason>` exception is
 * honored only when its branch matches the checked branch.
 *
 * Fields live ONLY in the assignment's `---`-fenced YAML front matter
 * (snake_case keys, compass D15); the retired `**Label**` body-line format
 * refuses `dispatch.assignment.legacy-format` (D16). The file's own content
 * may instead be a single `Assignment file: <abs>` pointer, resolved under an
 * accepted assignment home (compass D14).
 *
 * Each case runs the real CLI as a subprocess against a temp assignment
 * fixture and asserts the exit code + reported violation codes.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type RunResult } from "./harness";
import { expectUsageDiagnostic } from "./support/cli-assertions";

function expectEnvelope(result: RunResult, status: string, code?: string): Record<string, unknown> {
  const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
  expect(envelope.status).toBe(status);
  expect(envelope.exitCode).toBe(result.exitCode);
  if (code !== undefined) expect(envelope.code).toBe(code);
  if (status === "ok") {
    const data = envelope.data as {
      ok?: unknown;
      violations?: unknown;
      runLimits?: { id: string; owner: string; purpose: string; measurementSource: string; recovery: string; declaration: { field: string } }[];
    };
    expect([data.ok, data.violations]).toEqual([true, []]);
    expect(Array.isArray(data.runLimits)).toBe(true);
    for (const limit of data.runLimits ?? []) {
      expect([limit.id, limit.owner, limit.purpose, limit.measurementSource, limit.recovery, limit.declaration.field]
        .every((fact) => typeof fact === "string" && fact.trim() !== "")).toBe(true);
    }
  }
  return envelope;
}

function violationCodes(result: RunResult): string[] {
  const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
  expect(envelope.status).toBe(result.exitCode === 0 ? "ok" : "refused");
  const resultData = (envelope.details ?? envelope.data) as { violations?: { code: string }[] } | undefined;
  return resultData?.violations?.map(({ code }) => code) ?? [];
}


/** Write an assignment fixture and return its path. */
function withAssignment(assignmentText: string, fn: (file: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "mstar-dispatch-cli-"));
  const file = join(dir, "assignment.md");
  writeFileSync(file, assignmentText);
  try {
    fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Minimal well-formed writable assignment (same shape as the engine fixture). */
const VALID_ASSIGNMENT = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
task_budget: S — one implementer round closing the declared Files and gates
---

## Assignment
`;

/** One front matter override value: a scalar, a block list, or `undefined`
 * to DROP the key (missing-field probes rely on the drop).
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
type FixtureValue = string | string[] | undefined;

function assignment(overrides: Record<string, FixtureValue> = {}): string {
  const base: Record<string, FixtureValue> = {
    execute_as: "fullstack-dev",
    delegation: "forbidden",
    task_category: "logic",
    working_branch: "feature/foo",
    // Implement/ops rounds must carry the Task budget capacity field
    // (capacity contract spec § A1) — every fixture built here is a
    // non-review/non-audit round.
    task_budget: "S — one focused implementer round",
  };
  const merged: Record<string, FixtureValue> = { ...base, ...overrides };
  const lines = ["---"];
  for (const [field, value] of Object.entries(merged)) {
    if (value === undefined) continue;
    // `control_write_paths` is the one list-typed key: its caller spelling is
    // comma-separated, and the front matter type is a YAML block list.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const items = Array.isArray(value)
      ? value
      : field === "control_write_paths"
        ? value.split(",").map((item) => item.trim()).filter(Boolean)
        : value;
    if (Array.isArray(items)) {
      if (items.length === 0) lines.push(`${field}: []`);
      else {
        lines.push(`${field}:`);
        for (const item of items) lines.push(`- ${item}`);
      }
    } else {
      lines.push(`${field}: ${items}`);
    }
  }
  lines.push("---", "", "## Assignment", "");
  return lines.join("\n");
}

/** Control-checkout fixture shared by the control-write and pointer suites:
 * a git repo (the control checkout, main branch) plus one linked worktree,
 * so the harness root the CLI resolves is `<control>/.mstar`.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
function fixture(fn: (control: string, linked: string, file: string) => void, canonical = false): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-control-dispatch-")));
  const control = join(root, "control");
  const linked = join(root, "linked");
  mkdirSync(control);
  const git = (...args: string[]) => execFileSync("git", ["-C", control, ...args], {
    stdio: "pipe",
    env: { ...process.env, GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.test", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.test" },
  });
  try {
    git("init", "-b", "main");
    mkdirSync(join(control, ".mstar", "specs"), { recursive: true });
    writeFileSync(join(control, ".gitignore"), canonical
      ? ".mstar/**\n!.mstar/AGENTS.md\n!.mstar/knowledge/\n!.mstar/knowledge/**\n!.mstar/specs/\n!.mstar/specs/**\n!.mstar/adr/\n!.mstar/adr/**\n"
      : ".mstar/plans/\n");
    if (canonical) writeFileSync(join(control, ".mstar", "specs", "spec.md"), "fixture\n");
    git("add", ".");
    git("commit", "-m", "fixture");
    git("worktree", "add", "-b", "feature/fixture", linked);
    const file = join(control, "assignment.md");
    fn(control, linked, file);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("mstar dispatch validate — Assignment field + default-branch gate", () => {
  test("the shared runner spawns MSTAR_CLI_ENTRY when set, else the source entry", () => {
    // A built-entry path that cannot execute: the spawn reaches the selector
    // and fails on the named entry, so the child's own argv is never the
    // source entry a hardcoded runner would have launched.
    const prior = process.env.MSTAR_CLI_ENTRY;
    process.env.MSTAR_CLI_ENTRY = join(tmpdir(), "no-such-built-entry.js");
    try {
      withAssignment(VALID_ASSIGNMENT, (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).not.toBe(0);
        expect(`${result.stdout}${result.stderr}`).toContain("no-such-built-entry.js");
      });
    } finally {
      if (prior === undefined) delete process.env.MSTAR_CLI_ENTRY;
      else process.env.MSTAR_CLI_ENTRY = prior;
    }
  });

  test("valid front matter assignment → OK, exit 0", () => {
    withAssignment(VALID_ASSIGNMENT, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(result.stderr).toBe("");
    });
  });

  test("otherwise-valid implement assignment without task_budget → assignment.field.task-budget-missing, exit 1", () => {
    withAssignment(assignment({ task_budget: undefined }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.task-budget-missing");
    });
  });

  test("missing execute_as → assignment.field.execute-as, exit 1", () => {
    withAssignment(assignment({ execute_as: undefined }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.execute-as");
    });
  });

  test("missing working_branch → assignment.field.branch-missing, exit 1", () => {
    withAssignment(assignment({ working_branch: undefined }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.branch-missing");
    });
  });

  test("create-form working_branch without <base> → assignment.field.branch-missing-base, exit 1", () => {
    withAssignment(assignment({ working_branch: "create feature/new" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.branch-missing-base");
    });
  });

  test("dangling create form 'create feature/x from' → assignment.field.branch-missing-base, exit 1", () => {
    withAssignment(assignment({ working_branch: "create feature/x from" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.branch-missing-base");
    });
  });

  test("a body-label document refuses dispatch.assignment.legacy-format (D16) with the front matter recovery, exit 1", () => {
    const bodyLabel = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/foo
**Task budget (implement / ops rounds)**: S — one implementer round
`;
    withAssignment(bodyLabel, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      const envelope = expectEnvelope(result, "refused", "dispatch.assignment.legacy-format");
      expect(violationCodes(result)).toContain("dispatch.assignment.legacy-format");
      // The recovery names the supported front matter form, not a generic block.
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      expect(`${envelope.message} ${envelope.recovery}`).toContain("front matter");
    });
  });

  test("plain body labels without the heading refuse dispatch.assignment.legacy-format, exit 1", () => {
    // The previously accepted body-label grammar: no `## Assignment` heading,
    // no bolding — plain `Label:` lines still shape a legacy Assignment.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const plain = `Execute as: fullstack-dev
Delegation: forbidden
Task category: logic
Working branch: feature/foo
Task budget (implement / ops rounds): S — one implementer round
`;
    withAssignment(plain, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expectEnvelope(result, "refused", "dispatch.assignment.legacy-format");
      expect(violationCodes(result)).toContain("dispatch.assignment.legacy-format");
    });
  });

  test("list-prefixed bold body labels without the heading refuse dispatch.assignment.legacy-format, exit 1", () => {
    const listPrefixed = `- **Execute as**: fullstack-dev
- **Delegation**: forbidden
- **Task category**: logic
- **Working branch**: feature/foo
`;
    withAssignment(listPrefixed, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expectEnvelope(result, "refused", "dispatch.assignment.legacy-format");
      expect(violationCodes(result)).toContain("dispatch.assignment.legacy-format");
    });
  });

  test("ordinary prose with one bold field line is NOT an Assignment → the schema row stands, exit 1", () => {
    // One bolded label in ordinary prose never shapes the document: the
    // generic front-matter row is the whole verdict, not the D16 refusal.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const prose = `Some notes on the upcoming work.

**Working branch**: feature/foo might be a good name for it.
`;
    withAssignment(prose, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("document.frontmatter.absent");
      expect(violationCodes(result)).not.toContain("dispatch.assignment.legacy-format");
    });
  });

  // --- gate-branch derivation : the checked branch comes
  // from the Assignment's own branch forms ---

  test("working_branch: main (no exception) → dispatch.default-branch.protected, exit 1 — derived from the Assignment", () => {
    withAssignment(assignment({ working_branch: "main" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("dispatch.default-branch.protected");
    });
  });

  test("create form 'create feature/x from main' (no --branch) → exit 0 — checked branch is feature/x, not main", () => {
    withAssignment(assignment({ working_branch: "create feature/x from main" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(violationCodes(result)).not.toContain("dispatch.default-branch.protected");
    });
  });

  test("legal 'create feature/x from main' + --branch main → exit 1 — the explicit flag conflicts with the Assignment's declared branch", () => {
    withAssignment(assignment({ working_branch: "create feature/x from main" }), (file) => {
      const result = runCli(["dispatch", "validate", file, "--branch", "main"]);
      // The Assignment's declared branch (the create form's target `feature/x`)
      // is the checked branch; an explicit `--branch` that disagrees is a
      // conflict, never a silent override of the declared form.
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("dispatch.branch.conflict");
    });
  });

  test("--branch agrees with working_branch → exit 0 (reconciled, not a conflict)", () => {
    withAssignment(VALID_ASSIGNMENT, (file) => {
      const result = runCli(["dispatch", "validate", file, "--branch", "feature/foo"]);
      expect(result.exitCode).toBe(0);
      expectEnvelope(result, "ok", "dispatch.validate.ok");
    });
  });

  test("Assignment branch form wins over --branch (feature/foo + --branch main → the conflict is the refusal)", () => {
    withAssignment(VALID_ASSIGNMENT, (file) => {
      const result = runCli(["dispatch", "validate", file, "--branch", "main"]);
      // Precedence is still the Assignment's: `feature/foo` is the branch that
      // gets checked, so `--branch main` is not treated as working on main —
      // it is a disagreement with the declared form and refuses as one.
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("dispatch.branch.conflict");
      expect(violationCodes(result)).not.toContain("dispatch.default-branch.protected");
    });
  });

  test("Assignment branch form wins over MSTAR_WORKING_BRANCH env (feature/foo + env main → exit 0)", () => {
    withAssignment(VALID_ASSIGNMENT, (file) => {
      const result = runCli(["dispatch", "validate", file], { env: { MSTAR_WORKING_BRANCH: "main" } });
      expect(result.exitCode).toBe(0);
      expectEnvelope(result, "ok", "dispatch.validate.ok");
    });
  });

  test("branch_policy direct on main — reason (no --branch) → exit 0 — derived exception branch matches the exception", () => {
    withAssignment(
      assignment({ working_branch: undefined, branch_policy: "direct on main -- team hotfix convention" }),
      (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(0);
        expectEnvelope(result, "ok", "dispatch.validate.ok");
      },
    );
  });

  test("branch_policy direct on main + --branch main → exit 0 (direct-on exception honored)", () => {
    withAssignment(
      assignment({ working_branch: undefined, branch_policy: "direct on main -- team hotfix convention" }),
      (file) => {
        const result = runCli(["dispatch", "validate", file, "--branch", "main"]);
        expect(result.exitCode).toBe(0);
        expectEnvelope(result, "ok", "dispatch.validate.ok");
        expect(violationCodes(result)).not.toContain("dispatch.default-branch.protected");
      },
    );
  });

  test("branch_policy without reason → assignment.field.branch-policy-missing-reason + protected, exit 1 (no exception)", () => {
    withAssignment(assignment({ working_branch: undefined, branch_policy: "direct on main" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toEqual(expect.arrayContaining(["assignment.field.branch-policy-missing-reason", "dispatch.default-branch.protected"]));
    });
  });

  test("working_branch main + branch_policy direct on main-tmp — reason → protected, exit 1 (exception branch mismatch)", () => {
    withAssignment(
      assignment({ working_branch: "main", branch_policy: "direct on main-tmp -- other work" }),
      (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(1);
        expect(violationCodes(result)).toContain("dispatch.default-branch.protected");
      },
    );
  });

  test("--branch main without an assignment branch form → dispatch.default-branch.protected, exit 1 (context fallback)", () => {
    withAssignment(assignment({ working_branch: undefined }), (file) => {
      const result = runCli(["dispatch", "validate", file, "--branch", "main"]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toEqual(expect.arrayContaining(["assignment.field.branch-missing", "dispatch.default-branch.protected"]));
    });
  });

  test("MSTAR_WORKING_BRANCH=main env fallback without an assignment branch form → protected, exit 1", () => {
    withAssignment(assignment({ working_branch: undefined }), (file) => {
      const result = runCli(["dispatch", "validate", file], { env: { MSTAR_WORKING_BRANCH: "main" } });
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toEqual(expect.arrayContaining(["assignment.field.branch-missing", "dispatch.default-branch.protected"]));
    });
  });

  test("--branch feature/x → exit 1 with only branch-missing (default-branch gate passes)", () => {
    withAssignment(assignment({ working_branch: undefined }), (file) => {
      const result = runCli(["dispatch", "validate", file, "--branch", "feature/x"]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toEqual(["assignment.field.branch-missing"]);
    });
  });

  // --- read-only roles : scout/explore skip both branch
  // gates, so the preflight passes read-only Assignments without branch forms

  test("scout assignment without working_branch → exit 0 (read-only skips the branch gates)", () => {
    const scout = `---
execute_as: scout
delegation: forbidden
task_category: deep
task_budget: XS — one orientation round
---

## Assignment
`;
    withAssignment(scout, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(result.stderr).toBe("");
    });
  });

  test("scout assignment without working_branch + --branch main → exit 0 (no gate on read-only work)", () => {
    const scout = `---
execute_as: scout
delegation: forbidden
task_category: deep
task_budget: XS — one orientation round
---

## Assignment
`;
    withAssignment(scout, (file) => {
      const result = runCli(["dispatch", "validate", file, "--branch", "main"]);
      expect(result.exitCode).toBe(0);
    });
  });

  test("read-only role match is case-insensitive (execute_as: Scout)", () => {
    const scout = `---
execute_as: Scout
delegation: forbidden
task_category: deep
task_budget: XS — one orientation round
---

## Assignment
`;
    withAssignment(scout, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
    });
  });

  test("body-only field lines do not declare fields (front matter only)", () => {
    const bodyOnly = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one implementer round
---

## Assignment

## Task 1: implement

**Working branch**: feature/foo
`;
    withAssignment(bodyOnly, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.branch-missing");
    });
  });

  test("a body-only read-only role does not disable the writable gate", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one implementer round
---

## Assignment

## Task 1: recon

**Execute as**: scout
`;
    withAssignment(text, (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.branch-missing");
    });
  });

  test("missing <assignment-file> arg → usage, exit 2", () => {
    const result = runCli(["dispatch", "validate"]);
    expect(result.exitCode).toBe(2);
    expectUsageDiagnostic(result, "assignmentFile");
  });

  test("nonexistent assignment file → exit 1 with file error", () => {
    const result = runCli(["dispatch", "validate", "/no/such/assignment.md"]);
    expect(result.exitCode).toBe(1);
    expectEnvelope(result, "refused", "dispatch.validate.refused");
  });
});

describe("mstar dispatch validate — control writes", () => {

  test("validates the control checkout from a linked worktree and refuses mismatches", () => {
    fixture((_control, linked, file) => {
      const run = (overrides: Record<string, FixtureValue>) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: ".", working_branch: "main", control_write_paths: ".mstar/plans/run.md", ...overrides }));
        return runCli(["dispatch", "validate", file], { cwd: linked });
      };
      const clean = run({});
      expect(clean.exitCode).toBe(0);
      expectEnvelope(clean, "ok", "dispatch.validate.ok");
      const wrongPath = run({ worktree_path: linked });
      expect(wrongPath.exitCode).toBe(1);
      expect(violationCodes(wrongPath)).toContain("dispatch.control-write.worktree-not-control");
      const wrongBranch = run({ working_branch: "feature/fixture" });
      expect(wrongBranch.exitCode).toBe(1);
      expect(violationCodes(wrongBranch)).toContain("dispatch.control-write.branch-mismatch");
      const product = run({ write_domain: "work" });
      expect(product.exitCode).toBe(1);
      expect(violationCodes(product)).toContain("dispatch.default-branch.protected");
      const readOnly = run({ execute_as: "scout", worktree_path: linked });
      expect(readOnly.exitCode).toBe(0);
    });
  });
  test("accepts direct-on control branch and refuses a different branch", () => {
    fixture((_control, linked, file) => {
      const run = (branch: string) => {
        const text = assignment({ write_domain: "control", worktree_path: ".", working_branch: undefined, control_write_paths: ".mstar/plans/run.md", branch_policy: `direct on ${branch} \u2014 maintenance` });
        writeFileSync(file, text);
        return runCli(["dispatch", "validate", file], { cwd: linked });
      };
      expect(run("main").exitCode).toBe(0);
      expect(violationCodes(run("feature/fixture"))).toContain("dispatch.control-write.branch-mismatch");
    });
  });


  test("probes the declared absent file rather than a synthetic child", () => {
    fixture((control, linked, file) => {
      writeFileSync(join(control, ".gitignore"), "*.md\n");
      const run = (target: string) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: control, working_branch: "main", control_write_paths: target }));
        return runCli(["dispatch", "validate", file], { cwd: linked });
      };
      expect(() => execFileSync("git", ["-C", control, "check-ignore", "-q", "--", "notes/run.md/"])).not.toThrow();
      const ignored = run("notes/run.md");
      expect(ignored.exitCode).toBe(0);
      expectEnvelope(ignored, "ok", "dispatch.validate.ok");
      const committable = run("notes/run.txt");
      expect(committable.exitCode).toBe(1);
      expect(violationCodes(committable)).toContain("dispatch.control-write.target-committable");
    });
  });

  test("probes an absent slash-less target under both ignore rules", () => {
    fixture((control, _linked, file) => {
      writeFileSync(join(control, ".gitignore"), ".mstar/**\n");
      const run = (target: string) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: control, working_branch: "main", control_write_paths: target }));
        return runCli(["dispatch", "validate", file], { cwd: control });
      };
      const fileTarget = run(".mstar/notes");
      expect(fileTarget.exitCode).toBe(0);
      expectEnvelope(fileTarget, "ok", "dispatch.validate.ok");
    });
  });

  test("refuses slash-less committable directories while accepting ignored targets", () => {
    fixture((control, linked, file) => {
      writeFileSync(join(control, ".gitignore"), ".mstar/**\n!.mstar/notes/\n!.mstar/notes/**\n");
      const run = (target: string) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: control, working_branch: "main", control_write_paths: target }));
        return runCli(["dispatch", "validate", file], { cwd: linked });
      };
      const unsafe = run(".mstar/notes");
      expect(unsafe.exitCode).toBe(1);
      expect(violationCodes(unsafe)).toContain("dispatch.control-write.target-committable");
      expect(run(".mstar/plans/run.md").exitCode).toBe(0);
    });
  });

  test("checks a declared absent directory using directory ignore rules", () => {
    fixture((control, linked, file) => {
      writeFileSync(join(control, ".gitignore"), ".mstar/**\n!.mstar/notes/\n!.mstar/notes/**\n");
      writeFileSync(file, assignment({ write_domain: "control", worktree_path: control, working_branch: "main", control_write_paths: ".mstar/notes/" }));
      const result = runCli(["dispatch", "validate", file], { cwd: linked });
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("dispatch.control-write.target-committable");
    });
  });

  test("checks each concrete target against the canonical ignore layout", () => {
    fixture((control, linked, file) => {
      const run = (targets: FixtureValue) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: control, working_branch: "main", control_write_paths: targets }));
        return runCli(["dispatch", "validate", file], { cwd: linked });
      };
      expect(run(".mstar/sdd/plan-x/report.md").exitCode).toBe(0);
      const tracked = run(".mstar/specs/spec.md");
      expect(tracked.exitCode).toBe(1);
      expect(violationCodes(tracked)).toContain("dispatch.control-write.target-committable");
      const outside = run(join(linked, ".mstar", "sdd", "report.md"));
      expect(outside.exitCode).toBe(1);
      expect(violationCodes(outside)).toContain("dispatch.control-write.target-outside-control");
      const missing = run("");
      expect(violationCodes(missing)).toContain("assignment.field.control-write-paths-missing");
      const multiple = run(".mstar/sdd/plan-x/report.md, .mstar/specs/spec.md");
      expect(violationCodes(multiple)).toContain("dispatch.control-write.target-committable");
    }, true);
  });
});

describe("mstar dispatch validate — pointer resolution (compass D14)", () => {
  // The CLI's own input is a FILE whose content is inline input to the ONE
  // source resolver: an `Assignment file: <abs>` pointer inside it resolves
  // under the accepted assignment homes of the harness root the invocation
  // directory belongs to (fixture: the control checkout's `.mstar`).
  // see docs/knowledge/architecture-patterns/assignment-file-carrier.md

  test("a pointer under an accepted assignment home validates the pointed assignment → exit 0", () => {
    fixture((control, linked) => {
      const assignmentsDir = join(control, ".mstar", "sdd", "plan-x", "assignments");
      mkdirSync(assignmentsDir, { recursive: true });
      const pointed = join(assignmentsDir, "pointed.md");
      writeFileSync(pointed, VALID_ASSIGNMENT);
      withAssignment(`Assignment file: ${pointed}\n`, (file) => {
        const result = runCli(["dispatch", "validate", file], { cwd: linked });
        expect(result.exitCode).toBe(0);
        expectEnvelope(result, "ok", "dispatch.validate.ok");
      });
    });
  });

  test("an out-of-home pointer refuses dispatch.assignment.path with no downstream field violations, exit 1", () => {
    fixture((control, linked) => {
      // `.mstar/scratch/` is inside the harness dir but outside every accepted
      // assignment home (the sdd home needs `<base>/<one segment>/assignments`).
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      const outside = join(control, ".mstar", "scratch");
      mkdirSync(outside, { recursive: true });
      const stray = join(outside, "stray.md");
      writeFileSync(stray, VALID_ASSIGNMENT);
      withAssignment(`Assignment file: ${stray}\n`, (file) => {
        const result = runCli(["dispatch", "validate", file], { cwd: linked });
        expect(result.exitCode).toBe(1);
        expectEnvelope(result, "refused", "dispatch.assignment.path");
        expect(violationCodes(result)).toEqual(["dispatch.assignment.path"]);
      });
    });
  });

  test("a pointer with no resolvable harness root refuses dispatch.assignment.path, exit 1", () => {
    // cwd is a bare temp dir outside any Git checkout: the control harness
    // root is unavailable, so containment cannot be checked and the refusal
    // is terminal — no downstream field violations.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    withAssignment(`Assignment file: ${join(tmpdir(), "anywhere.md")}\n`, (file) => {
      const bare = mkdtempSync(join(tmpdir(), "mstar-no-root-"));
      try {
        const result = runCli(["dispatch", "validate", file], { cwd: bare });
        expect(result.exitCode).toBe(1);
        expectEnvelope(result, "refused", "dispatch.assignment.path");
        expect(violationCodes(result)).toEqual(["dispatch.assignment.path"]);
      } finally {
        rmSync(bare, { recursive: true, force: true });
      }
    });
  });

  test("a pointer alongside inline content refuses dispatch.assignment.ambiguous, exit 1", () => {
    withAssignment(`Assignment file: ${join(tmpdir(), "anywhere.md")}\n\nsome inline body\n`, (file) => {
      const bare = mkdtempSync(join(tmpdir(), "mstar-ambiguous-"));
      try {
        const result = runCli(["dispatch", "validate", file], { cwd: bare });
        expect(result.exitCode).toBe(1);
        expectEnvelope(result, "refused", "dispatch.assignment.ambiguous");
        expect(violationCodes(result)).toEqual(["dispatch.assignment.ambiguous"]);
      } finally {
        rmSync(bare, { recursive: true, force: true });
      }
    });
  });

  test("a pointed control-write assignment resolves worktree_path relative to the POINTED file", () => {
    fixture((control, linked) => {
      const assignmentsDir = join(control, ".mstar", "sdd", "plan-x", "assignments");
      mkdirSync(assignmentsDir, { recursive: true });
      const pointed = join(assignmentsDir, "pointed.md");
      // Relative to the pointed file's own directory (`<control>/.mstar/sdd/
      // plan-x/assignments`), `../../../..` IS the control checkout; resolved
      // relative to the CLI input file (sitting directly in <control>, as an
      // inline source would be) the same relative path misses it.
      // see docs/knowledge/conventions/plan-frontmatter-declarations.md
      const text = assignment({ write_domain: "control", worktree_path: "../../../..", working_branch: "main", control_write_paths: ".mstar/plans/run.md" });
      writeFileSync(pointed, text);
      const inputFile = join(control, "dispatch-input.md");
      writeFileSync(inputFile, `Assignment file: ${pointed}\n`);
      const viaPointer = runCli(["dispatch", "validate", inputFile], { cwd: linked });
      expect(viaPointer.exitCode).toBe(0);
      expectEnvelope(viaPointer, "ok", "dispatch.validate.ok");
      // Negative control: the same document inline resolves the relative
      // worktree_path against the input file's directory — the relative
      // location decides the verdict, so the positive run proves the pointed
      // path reached validation.
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      writeFileSync(inputFile, text);
      const inline = runCli(["dispatch", "validate", inputFile], { cwd: linked });
      expect(inline.exitCode).toBe(1);
      expect(violationCodes(inline)).toContain("dispatch.control-write.worktree-not-control");
    });
  });
});

describe("dispatch validate — foreign option diagnostics", () => {
  test("a foreign flag before the assignment file does not invent a required fact", () => {
    const root = mkdtempSync(join(tmpdir(), "mstar-dispatch-foreign-"));
    try {
      const result = runCli(["dispatch", "validate", "--bogus", join(root, "assignment.md")], { cwd: root });
      expect(result.exitCode).toBe(2);
      const envelope = JSON.parse(result.stdout) as { details?: { diagnostics?: Array<{ path?: string; code: string }> } };
      expect(envelope.details?.diagnostics).toEqual([expect.objectContaining({ code: "commander.unknownOption" })]);
      expect(JSON.stringify(envelope.details)).not.toContain("assignmentFile");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar dispatch validate — delegation decision and review selection (D12/D13)", () => {
  test("F1-1 blank delegation_reason refuses delegation.reason.missing, exit 1", () => {
    withAssignment(assignment({ write_domain: "work", delegation_reason: '"  "' }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("delegation.reason.missing");
    });
  });

  test("F1-2 read-only role claiming a writable lead unit refuses delegation.direct.not-allowed, exit 1", () => {
    withAssignment(
      assignment({
        execute_as: "verifier",
        write_domain: "work",
        delegation_reasons: ["facts-in-context"],
        delegation_reason: "facts already in context",
      }),
      (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(1);
        expect(violationCodes(result)).toContain("delegation.direct.not-allowed");
      },
    );
  });

  test("F1-3 parallel writable unit requires verified isolation and the ok envelope carries the decision", () => {
    const base: Record<string, FixtureValue> = {
      write_domain: "work",
      working_branch: ["feature/a", "feature/b"],
      delegation_reasons: ["parallel-work"],
      delegation_reason: "two tracks write one package",
    };
    withAssignment(assignment(base), (file) => {
      const refused = runCli(["dispatch", "validate", file]);
      expect(refused.exitCode).toBe(1);
      expect(violationCodes(refused)).toContain("delegation.isolation.missing");
    });
    withAssignment(assignment({ ...base, delegation_isolated: "true" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(envelope.data).toMatchObject({
        delegation: {
          unit: "assignment.md",
          execution: "child",
          reasons: ["parallel-work"],
          reason: "two tracks write one package",
        },
      });
    });
  });

  test("F1-4 declaration-free Assignment carries neither delegation nor review", () => {
    withAssignment(assignment(), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(envelope.data).not.toHaveProperty("delegation");
      expect(envelope.data).not.toHaveProperty("review");
    });
  });

  test("F1-4 read-only Assignment with a branch form and no delegation key keeps the baseline verdict", () => {
    withAssignment(assignment({ execute_as: "verifier", working_branch: "create feature/x" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(envelope.data).not.toHaveProperty("delegation");
      expect(envelope.data).not.toHaveProperty("review");
    });
  });

  test("F1-5 delegation key refusals and review-selection refusals are visible, exit 1", () => {
    const cases: Array<[Record<string, FixtureValue>, string]> = [
      [{ delegation_reasons: ["facts-in-context", "parallel-work"], delegation_reason: "contradictory" }, "assignment.field.delegation-reasons-conflict"],
      [{ delegation_reasons: ["made-up"], delegation_reason: "reason" }, "assignment.field.delegation-reason-unknown"],
      [{ delegation_isolated: "yes", delegation_reason: "reason" }, "assignment.field.delegation-isolated-invalid"],
      [{ execution_mode: "sdd" }, "review-selection.risks.missing"],
      [{ execution_mode: "sdd", review_risks: ["nonexistent"] }, "review-selection.risk.unknown"],
      [{ execution_mode: "inline", review_risks: ["security"] }, "review-selection.mode.not-sdd"],
    ];
    for (const [overrides, code] of cases) {
      withAssignment(assignment(overrides), (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(1);
        expect(violationCodes(result)).toContain(code);
      });
    }
  });

  test("F1-5 ok envelopes carry the selected taskReview and seats", () => {
    withAssignment(assignment({ execution_mode: "sdd", review_risks: ["security"], review_handoffs: ["interface-handoff"] }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(envelope.data).toMatchObject({
        review: { taskReview: "selected", seats: expect.arrayContaining(["qc-specialist-2"]) },
      });
    });
    withAssignment(assignment({ execution_mode: "sdd", review_risks: ["none"] }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(0);
      const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
      expect(envelope.data).toMatchObject({ review: { taskReview: "none" } });
    });
  });

  test("F1-5 scalar review none validates and empty delegation_reasons refuses with recovery", () => {
    const scalarCases: Array<Record<string, FixtureValue>> = [
      { execution_mode: "sdd", review_risks: "none" },
      { execution_mode: "sdd", review_risks: "NONE", review_handoffs: "None" },
    ];
    for (const overrides of scalarCases) {
      withAssignment(assignment(overrides), (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(0);
        const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
        expect(envelope.data).toMatchObject({ review: { taskReview: "none", seats: ["qc-specialist"] } });
      });
    }
    withAssignment(assignment({ execution_mode: "sdd", review_risks: "security" }), (file) => {
      const result = runCli(["dispatch", "validate", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("document.frontmatter.invalid");
    });
    withAssignment(
      assignment({
        delegation_reasons: [],
        delegation_reason: "child owns this unit",
        delegation_isolated: "true",
        delegation_unit: "Task 4",
      }),
      (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(1);
        const envelope = JSON.parse(result.stdout) as { details?: { violations?: { code: string; message: string; fix?: string }[] } };
        const refusal = envelope.details?.violations?.find((entry) => entry.code === "assignment.field.delegation-reasons-empty");
        for (const key of ["delegation_reasons", "delegation_reason", "delegation_isolated", "delegation_unit"]) {
          expect(refusal?.message).toContain(key);
          expect(refusal?.fix).toContain(key);
        }
        expect(refusal?.fix).toContain("remove");
        expect(refusal?.fix).toContain("omit");
        for (const reason of [
          "facts-in-context",
          "separate-context",
          "parallel-work",
          "fresh-inspection",
          "narrower-permissions",
          "independent-control",
        ]) {
          expect(refusal?.fix).toContain(reason);
        }
      },
    );
    withAssignment(
      assignment({
        delegation_reason: undefined,
        delegation_isolated: undefined,
        delegation_unit: undefined,
      }),
      (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(0);
        const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
        expect(envelope.data).not.toHaveProperty("delegation");
      },
    );
    withAssignment(
      assignment({
        delegation_reasons: ["parallel-work"],
        delegation_reason: "two tracks write one package",
        delegation_isolated: "true",
        delegation_unit: "Task 4",
      }),
      (file) => {
        const result = runCli(["dispatch", "validate", file]);
        expect(result.exitCode).toBe(0);
        const envelope = expectEnvelope(result, "ok", "dispatch.validate.ok");
        expect(envelope.data).toMatchObject({
          delegation: {
            unit: "Task 4",
            execution: "child",
            reasons: ["parallel-work"],
            reason: "two tracks write one package",
          },
        });
      },
    );
  });
});
