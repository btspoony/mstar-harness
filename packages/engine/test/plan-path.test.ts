// see docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DocumentFrontmatterError } from "../src/kernel/document-frontmatter.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";
import {
  PlanPathError,
  planDeclaredHeaders,
  resolveRegisteredPlanFile,
  type RegisteredPlanFileInput,
} from "../src/domains/workflow/plan-path.js";

const PLAN_ID = "20260921-plan-path-demo";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tmpRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "mstar-plan-path-"));
  roots.push(root);
  return root;
}

function writePlan(dir: string, fileName: string, content: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, fileName);
  writeFileSync(path, content, "utf8");
  return path;
}

// see docs/knowledge/conventions/plan-frontmatter-declarations.md
function planMarkdown(planId: string, body = ""): string {
  return planFrontMatter(planId, `# Plan body\n${body}`);
}

function setupHarness(options: { harnessName?: string; subdir?: string; content?: string } = {}) {
  const root = tmpRoot();
  const harness = join(root, options.harnessName ?? "harness");
  const planDir = join(harness, options.subdir ?? "plans");
  const planPath = writePlan(planDir, `${PLAN_ID}.md`, options.content ?? planMarkdown(PLAN_ID));
  return { root, harness, planDir, planPath };
}

function refusalOf(run: () => unknown): PlanPathError {
  try {
    run();
  } catch (error) {
    if (error instanceof PlanPathError) return error;
    throw error;
  }
  throw new Error("expected a PlanPathError refusal, but the call succeeded");
}

describe("resolveRegisteredPlanFile — accepted forms and header reads", () => {
  test("resolves default plan root from canonical absolute and harness-relative pointers", () => {
    const { harness, planDir, planPath } = setupHarness();
    const expected = {
      planPath: realpathSync(planPath),
      planDir: realpathSync(planDir),
      declaredPlanId: PLAN_ID,
    };
    expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath })).toEqual(expected);
    expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: join("plans", `${PLAN_ID}.md`) })).toEqual(expected);
  });

  test("honours a .mstarc [config] plan_dir override (both input forms)", () => {
    const { harness, planDir, planPath } = setupHarness({ subdir: "planning" });
    writeFileSync(join(harness, ".mstarc"), "[config]\nplan_dir=planning\n", "utf8");
    expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath }).planDir).toBe(realpathSync(planDir));
    expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `planning/${PLAN_ID}.md` }).planPath).toBe(realpathSync(planPath));
    expect(refusalOf(() => resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` })).code).toBe("plan-path.invalid-pointer");
  });

  test("honours an external plan root declared outside the harness and rejects relative fallback", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const external = join(root, "external-plans");
    mkdirSync(harness, { recursive: true });
    writeFileSync(join(harness, ".mstarc"), `[config]\nplan_dir=${external}\n`, "utf8");
    const planPath = writePlan(external, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
    const result = resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath });
    expect(result).toEqual({ planDir: realpathSync(external), planPath: realpathSync(planPath), declaredPlanId: PLAN_ID });
    expect(refusalOf(() => resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` })).code).toBe("plan-path.invalid-pointer");
  });

  test("reads front matter declarations from file bytes and ignores fenced body examples", () => {
    const content = [
      planFrontMatter(PLAN_ID, "````markdown\n```\n**plan_id:** 99999999-not-the-plan\n```\n````", {
        working_branch: "feature/work",
      }),
    ].join("\n");
    const { harness, planPath } = setupHarness({ content });
    expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath }).declaredPlanId).toBe(PLAN_ID);
    const headers = planDeclaredHeaders(planPath);
    expect(headers.get("plan_id")).toBe(PLAN_ID);
    expect(headers.get("working branch")).toBe("feature/work");
  });
});

describe("resolveRegisteredPlanFile — refusals", () => {
  test("refuses malformed non-string pointer and planId inputs with typed PlanPathError", () => {
    const { harness } = setupHarness();
    for (const file of [undefined, null, 42, { path: `plans/${PLAN_ID}.md` }, [PLAN_ID]] as readonly unknown[]) {
      const refusal = refusalOf(() =>
        resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file } as unknown as RegisteredPlanFileInput),
      );
      expect({ file, code: refusal.code, name: refusal.name }).toEqual({
        file, code: "plan-path.invalid-pointer", name: "PlanPathError",
      });
      expect(refusal.message).toContain("strings");
      expect(refusal.details.form).toBe(null);
    }
    const idRefusal = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: 7, file: `plans/${PLAN_ID}.md` } as unknown as RegisteredPlanFileInput),
    );
    expect(idRefusal.code).toBe("plan-path.invalid-pointer");
    expect(idRefusal.details.plan_id).toBe(null);
    expect(idRefusal.details.received).toBeUndefined();
  });

  test("target-mismatch refusal first line names both permitted forms", () => {
    const harnessRoot = tmpRoot();
    const message = refusalOf(() =>
      resolveRegisteredPlanFile({ harnessRoot, planId: "sample-plan", file: "elsewhere/sample-plan.md" }),
    ).message;
    const firstLine = message.split("\n", 1)[0]!;
    expect(firstLine).toContain("permitted forms are canonical absolute path");
    expect(firstLine).toContain("normalized harness-relative path resolved against");
  });

  test.each([
    {
      name: "repository-relative .mstar/plans spelling",
      setup: () => {
        const fx = setupHarness({ harnessName: ".mstar" });
        return { harness: fx.harness, planId: PLAN_ID, file: `.mstar/plans/${PLAN_ID}.md`, code: "plan-path.invalid-pointer",
          assert: (r: PlanPathError) => {
            expect(r.details.expected).toBe(realpathSync(fx.planPath));
            expect(r.details.received).toBe(`.mstar/plans/${PLAN_ID}.md`);
          } };
      },
    },
    {
      name: "same-named plan file under a foreign root",
      setup: () => {
        const fx = setupHarness();
        const foreign = writePlan(join(fx.root, "elsewhere"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
        return { harness: fx.harness, planId: PLAN_ID, file: foreign, code: "plan-path.invalid-pointer",
          assert: (r: PlanPathError) => {
            expect(r.details.form).toBe("canonical-absolute");
            expect((r.details.permitted as string[]).length).toBe(2);
          } };
      },
    },
    {
      name: "traversal even when destination holds a matching decoy plan",
      setup: () => {
        const fx = setupHarness();
        writePlan(join(fx.root, "plans"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
        return { harness: fx.harness, planId: PLAN_ID, file: `../plans/${PLAN_ID}.md`, code: "plan-path.invalid-pointer",
          assert: (r: PlanPathError) => {
            expect(r.details.base).toBe(realpathSync(fx.harness));
            expect(r.details.actual).toBe(join(realpathSync(fx.root), "plans", `${PLAN_ID}.md`));
          } };
      },
    },
    {
      name: "traversal spelling normalizing back onto the registered plan file",
      setup: () => {
        const fx = setupHarness();
        return { harness: fx.harness, planId: PLAN_ID, file: `plans/../plans/${PLAN_ID}.md`, code: "plan-path.invalid-pointer",
          assert: (r: PlanPathError) => {
            expect(r.details.form).toBe("harness-relative");
            expect(r.details.expected).toBe(realpathSync(fx.planPath));
            expect(r.details.actual).toBe(realpathSync(fx.planPath));
            expect(resolveRegisteredPlanFile({ harnessRoot: fx.harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md` }).planPath).toBe(realpathSync(fx.planPath));
          } };
      },
    },
    {
      name: "relative traversal toward an external configured plan root",
      setup: () => {
        const root = tmpRoot();
        const harness = join(root, "harness");
        const external = join(root, "external-plans");
        mkdirSync(harness, { recursive: true });
        writeFileSync(join(harness, ".mstarc"), `[config]\nplan_dir=${external}\n`, "utf8");
        const planPath = writePlan(external, `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
        const escape = `../external-plans/${PLAN_ID}.md`;
        return { harness, planId: PLAN_ID, file: escape, code: "plan-path.invalid-pointer",
          assert: (r: PlanPathError) => {
            expect(r.details.received).toBe(escape);
            expect(r.details.actual).toBe(realpathSync(planPath));
            expect(r.details.expected).toBe(realpathSync(planPath));
            expect(resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: planPath }).planPath).toBe(realpathSync(planPath));
          } };
      },
    },
    {
      name: "symlink escaping the plan root",
      setup: () => {
        const root = tmpRoot();
        const harness = join(root, "harness");
        const planDir = join(harness, "plans");
        mkdirSync(planDir, { recursive: true });
        const outside = writePlan(join(root, "outside"), `${PLAN_ID}.md`, planMarkdown(PLAN_ID));
        const link = join(planDir, `${PLAN_ID}.md`);
        symlinkSync(outside, link);
        return { harness, planId: PLAN_ID, file: link, code: "plan-path.invalid-pointer",
          assert: (r: PlanPathError) => expect(r.details.actual).toBe(realpathSync(outside)) };
      },
    },
    {
      name: "another plan's basename",
      setup: () => {
        const fx = setupHarness();
        const other = writePlan(fx.planDir, "20260920-some-other-plan.md", planMarkdown("20260920-some-other-plan"));
        return { harness: fx.harness, planId: PLAN_ID, file: other, code: "plan-path.invalid-pointer" };
      },
    },
    {
      name: "plan id containing path traversal",
      setup: () => {
        const fx = setupHarness();
        return { harness: fx.harness, planId: `../${PLAN_ID}`, file: `plans/${PLAN_ID}.md`, code: "plan-path.invalid-pointer" };
      },
    },
    {
      name: "body label without front matter names front matter recovery",
      setup: () => {
        const fx = setupHarness({ content: `**plan_id**: ${PLAN_ID}\n\n# Plan\n` });
        return { harness: fx.harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md`, code: "plan-path.identity-mismatch",
          assert: (r: PlanPathError) => expect(r.message).toContain("front matter") };
      },
    },
    {
      name: "declaration naming another plan id",
      setup: () => {
        const fx = setupHarness({ content: planMarkdown("19990101-different-plan") });
        return { harness: fx.harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md`, code: "plan-path.identity-mismatch",
          assert: (r: PlanPathError) => expect(r.details.actual).toBe("19990101-different-plan") };
      },
    },
    {
      name: "plan document with no declaration at all",
      setup: () => {
        const fx = setupHarness({ content: "# Plan with no declaration\n" });
        return { harness: fx.harness, planId: PLAN_ID, file: `plans/${PLAN_ID}.md`, code: "plan-path.identity-mismatch" };
      },
    },
  ])("refuses $name", ({ setup }) => {
    const spec = setup();
    const refusal = refusalOf(() => resolveRegisteredPlanFile({ harnessRoot: spec.harness, planId: spec.planId, file: spec.file }));
    expect(refusal.code).toBe(spec.code);
    spec.assert?.(refusal);
  });

  test("refuses a missing plan file and a directory at the registered path", () => {
    const root = tmpRoot();
    const harness = join(root, "harness");
    const planDir = join(harness, "plans");
    mkdirSync(planDir, { recursive: true });
    const target = join(planDir, `${PLAN_ID}.md`);
    expect(refusalOf(() => resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: target })).code).toBe("plan-path.not-a-file");
    mkdirSync(target);
    expect(refusalOf(() => resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: target })).code).toBe("plan-path.not-a-file");
  });

  test.each([
    {
      name: "duplicate plan_id declarations in front matter",
      content: ["---", `plan_id: ${PLAN_ID}`, "plan_id: 19990101-different-plan", "---", "", "# Plan"].join("\n"),
      checkLine: false,
    },
    {
      name: "malformed front matter propagates file:line",
      content: ["---", `plan_id: ${PLAN_ID}`, "*bad-alias-line", "---", ""].join("\n"),
      checkLine: true,
    },
  ])("$name propagates DocumentFrontmatterError", ({ content, checkLine }) => {
    const { harness, planPath } = setupHarness({ content });
    let error: unknown;
    try {
      resolveRegisteredPlanFile({ harnessRoot: harness, planId: PLAN_ID, file: checkLine ? planPath : `plans/${PLAN_ID}.md` });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DocumentFrontmatterError);
    if (checkLine) {
      expect((error as DocumentFrontmatterError).source).toBe(realpathSync(planPath));
      expect((error as DocumentFrontmatterError).line).toBe(3);
      expect((error as Error).message).toContain(`${realpathSync(planPath)}:3`);
    }
  });
});
