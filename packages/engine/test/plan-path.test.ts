/**
 * Registered plan-path resolver — contract §4 of
 * `{SPECS_DIR}/prerequisite-identity-path-contract.md` (one plan-path
 * contract), enforced against `packages/engine/src/domains/workflow/plan-path.ts`.
 *
 * Every fixture is a temporary harness root: no live `.mstar` state is read or
 * written. Cases cover both accepted input forms (canonical absolute /
 * normalized harness-relative), the default and configured plan roots
 * (including an external plan root), and each refusal class the contract names —
 * the repository-relative spelling, a non-normalized or escaping traversal
 * (including one that normalizes back onto the registered file and one toward
 * an external plan root), foreign root, symlink escape, missing file,
 * directory, another plan's basename, a conflicting/unmatching declaration, and
 * a fenced example that only looks like a declaration.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocumentFrontmatterError } from "../src/kernel/document-frontmatter.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";
import { PlanPathError, resolveRegisteredPlanFile, type RegisteredPlanFileInput } from "../src/domains/workflow/plan-path.js";

const PLAN_ID = "20260921-plan-path-demo";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A temporary repository root holding a harness at `<root>/harness`. */
function tmpRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "mstar-plan-path-"));
  roots.push(root);
  return root;
}

/** Create `dir` and write a plan markdown declaring `declaredPlanId`. */
function writePlan(dir: string, fileName: string, content: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, fileName);
  writeFileSync(path, content, "utf8");
  return path;
}

/** A plan markdown whose declarations live in the front matter fence —
 * rendered by the one shared fixture renderer; only the test-specific body
 * is local.
 * see docs/knowledge/conventions/plan-frontmatter-declarations.md
 */
function planMarkdown(planId: string, body = ""): string {
  return planFrontMatter(planId, `# Plan body\n${body}`);
}

/** The typed refusal a call must produce (never a bare `Error`). */
function refusalOf(run: () => unknown): PlanPathError {
  try {
    run();
  } catch (error) {
    if (error instanceof PlanPathError) return error;
    throw error;
  }
  throw new Error("expected a PlanPathError refusal, but the call succeeded");
}

describe("resolveRegisteredPlanFile — accepted forms", () => {
  test("resolves the default plan root from a canonical absolute path", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    const planPath = writePlan(planDir, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const result = resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath });

    expect(result).toEqual({
      planPath: realpathSync(planPath),
      planDir: realpathSync(planDir),
      declaredPlanId: PLAN_ID,
    });
  });

  test("resolves a harness-relative pointer against the harness root", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    writePlan(planDir, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const result = resolveRegisteredPlanFile({
      harnessRoot: harness,
      planId: PLAN_ID,
      file: join("plans", `${PLAN_ID}.md`),
    });

    expect(result.planPath).toBe(join(realpathSync(planDir), `${PLAN_ID}.md`));
    expect(result.planDir).toBe(realpathSync(planDir));
    expect(result.declaredPlanId).toBe(PLAN_ID);
  });

  test("honours a .mstarc [config] plan_dir override (both input forms)", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    mkdirSync(harness, { recursive: true });
    writeFileSync(join(harness, ".mstarc"), "[config]\nplan_dir=planning\n", "utf8");
    const planDir = join(harness, "planning");
    const planPath = writePlan(planDir, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath }).planDir).toBe(
      realpathSync(planDir),
    );
    expect(
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `planning/${PLAN_ID}.md` }).planPath,
    ).toBe(join(realpathSync(planDir), `${PLAN_ID}.md`));
  });

  test("honours an external plan root declared outside the harness", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const external = join(root, "external-plans");
    mkdirSync(harness, { recursive: true });
    writeFileSync(join(harness, ".mstarc"), `[config]\nplan_dir=${external}\n`, "utf8");
    const planPath = writePlan(external, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const result = resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath });

    expect(result.planDir).toBe(realpathSync(external));
    expect(result.planPath).toBe(join(realpathSync(external), `${PLAN_ID}.md`));

    // A harness-relative spelling is resolved against the harness root only, so
    // the default plan directory name cannot reach the external root.
    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` }),
    );
    expect(refusal.code).toBe("plan-path.invalid-pointer");
  });

  test("a fenced example mentioning plan_id inside the body is never read", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    const content = [
      planMarkdown(PLAN_ID),
      "",
      "Example of the header, inside a longer fence:",
      "",
      "````markdown",
      "```",
      `**plan_id:** 99999999-not-the-plan`,
      "```",
      "````",
    ].join("\n");
    const planPath = writePlan(planDir, `${PLAN_ID}.md`, content);

    const result = resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath });

    expect(result.declaredPlanId).toBe(PLAN_ID);
  });

  test("body label spellings declare nothing — the refusal names the front matter recovery", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    writePlan(planDir, `${PLAN_ID}.md`, ["**plan_id**: " + PLAN_ID, "", "# Plan"].join("\n"));

    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` }),
    );
    expect(refusal.code).toBe("plan-path.identity-mismatch");
    expect(refusal.message).toContain("front matter");
  });
});

describe("resolveRegisteredPlanFile — refusals", () => {
  test("refuses a malformed pointer with its own typed error, not a raw Node TypeError", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    writePlan(join(harness, "plans"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    // The exported resolver is a shared contract (§4): a JavaScript caller or a
    // decoded payload reaches it with a `file` that is not a string at all, and
    // the refusal must be the typed one its callers map onto their domain error.
    const malformed: readonly unknown[] = [undefined, null, 42, { path: `plans/${PLAN_ID}.md` }, [PLAN_ID]];
    for (const file of malformed) {
      const refusal = refusalOf(() =>
        resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file } as unknown as RegisteredPlanFileInput),
      );
      expect({ file, code: refusal.code, name: refusal.name }).toEqual({
        file,
        code: "plan-path.invalid-pointer",
        name: "PlanPathError",
      });
      expect(refusal.message).toContain("strings");
      expect(refusal.details.form).toBe(null);
    }

    // The same guard covers a non-string plan id, and echoes no rejected value.
    const idRefusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: 7, file: `plans/${PLAN_ID}.md` } as unknown as RegisteredPlanFileInput),
    );
    expect(idRefusal.code).toBe("plan-path.invalid-pointer");
    expect(idRefusal.details.plan_id).toBe(null);
    expect(idRefusal.details.received).toBeUndefined();
  });

  test("refuses the repository-relative .mstar/plans spelling", () => {
    const root = tmpRoot();
    const harness = join(root, ".mstar");
    const planDir = join(harness, "plans");
    writePlan(planDir, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `.mstar/plans/${PLAN_ID}.md` }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
    expect(refusal.details.expected).toBe(join(realpathSync(planDir), `${PLAN_ID}.md`));
    expect(refusal.details.received).toBe(`.mstar/plans/${PLAN_ID}.md`);
  });

  test("refuses a same-named plan file under a foreign root", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    writePlan(planDir, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
    const foreign = writePlan(join(root, "elsewhere"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: foreign }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
    expect(refusal.details.form).toBe("canonical-absolute");
    expect((refusal.details.permitted as string[]).length).toBe(2);
  });

  test("refuses traversal even when the destination holds a matching plan", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    // The decoy is a valid plan with the right declaration, so only the path
    // equality check can refuse it.
    writePlan(join(harness, "plans"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
    writePlan(join(root, "plans"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `../plans/${PLAN_ID}.md` }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
    expect(refusal.details.base).toBe(realpathSync(harness));
    expect(refusal.details.actual).toBe(join(realpathSync(root), "plans", `${PLAN_ID}.md`));
  });

  test("refuses a traversal spelling that normalizes back onto the registered plan file", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    const planPath = writePlan(planDir, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    // The exact file the accepted relative form resolves to, reached by a `..`
    // spelling: the canonical target equality passes, so only the
    // normalized-form/traversal boundary can refuse this.
    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/../plans/${PLAN_ID}.md` }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
    expect(refusal.details.form).toBe("harness-relative");
    expect(refusal.details.received).toBe(`plans/../plans/${PLAN_ID}.md`);
    expect(refusal.details.expected).toBe(realpathSync(planPath));
    expect(refusal.details.actual).toBe(realpathSync(planPath));
    expect(
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` }).planPath,
    ).toBe(realpathSync(planPath));
  });

  test("refuses a relative traversal toward an external configured plan root", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const external = join(root, "external-plans");
    mkdirSync(harness, { recursive: true });
    writeFileSync(join(harness, ".mstarc"), `[config]\nplan_dir=${external}\n`, "utf8");
    const planPath = writePlan(external, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const escape = `../external-plans/${PLAN_ID}.md`;
    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: escape }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
    expect(refusal.details.received).toBe(escape);
    // The escape really does reach the external plan file — its canonical target
    // is the expected one — so the traversal boundary, not a target mismatch, is
    // what refuses. The absolute form of that same file is accepted.
    expect(refusal.details.actual).toBe(realpathSync(planPath));
    expect(refusal.details.expected).toBe(realpathSync(planPath));
    expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath }).planPath).toBe(
      realpathSync(planPath),
    );
  });

  test("refuses a symlink at the registered path that escapes the plan root", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    mkdirSync(planDir, { recursive: true });
    const outside = writePlan(join(root, "outside"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
    symlinkSync(outside, join(planDir, `${PLAN_ID}.md`));

    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: join(planDir, `${PLAN_ID}.md`) }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
    expect(refusal.details.actual).toBe(realpathSync(outside));
  });

  test("refuses a missing plan file and a directory at the registered path", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    mkdirSync(planDir, { recursive: true });

    const missing = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: join(planDir, `${PLAN_ID}.md`) }),
    );
    expect(missing.code).toBe("plan-path.not-a-file");

    mkdirSync(join(planDir, `${PLAN_ID}.md`));
    const directory = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: join(planDir, `${PLAN_ID}.md`) }),
    );
    expect(directory.code).toBe("plan-path.not-a-file");
  });

  test("refuses another plan's basename", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    writePlan(planDir, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
    const other = writePlan(planDir, "20260920-some-other-plan.md", planMarkdown("20260920-some-other-plan"));

    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: other }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
  });

  test("refuses a plan id that is not a single safe path component", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    writePlan(join(harness, "plans"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));

    const refusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: `../${PLAN_ID}`, file: `plans/${PLAN_ID}.md` }),
    );

    expect(refusal.code).toBe("plan-path.invalid-pointer");
  });

  test("refuses a declaration that names another plan or none at all", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    writePlan(planDir, `${PLAN_ID}.md`, planMarkdown("19990101-different-plan"));
    const mismatch = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` }),
    );
    expect(mismatch.code).toBe("plan-path.identity-mismatch");
    expect(mismatch.details.actual).toBe("19990101-different-plan");

    writePlan(planDir, `${PLAN_ID}.md`, "# Plan with no declaration\n");
    expect(
      refusalOf(() => resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` })).code,
    ).toBe("plan-path.identity-mismatch");
  });

  test("conflicting plan_id declarations in front matter refuse from the shared reader", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    writePlan(
      planDir,
      `${PLAN_ID}.md`,
      ["---", `plan_id: ${PLAN_ID}`, `plan_id: 19990101-different-plan`, "---", "", "# Plan"].join("\n"),
    );

    let error: unknown;
    try {
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DocumentFrontmatterError);
  });
});
