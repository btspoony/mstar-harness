/** Command-owned CLI subprocess coverage; fixture and assertion contracts are preserved. */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CLI_ROOT, runCli, withTempDir } from "./harness";
import { cliEnvelope } from "./support/cli-assertions";

const REPO_ROOT = resolve(CLI_ROOT, "..", "..");
const SKILLS_ROOT = join(REPO_ROOT, "skills");
const REPO_ROLES_DIR = join(SKILLS_ROOT, "mstar-roles");
const DIRECT_ROOTS = ["--roles-dir", REPO_ROLES_DIR, "--skills-dir", SKILLS_ROOT];
const SIBLING_NO_LOAD_ORDER = "# mstar-foo\n\nA topic skill body without a Load Order heading.\n";

const copySkills = (target: string): void => {
  mkdirSync(target, { recursive: true });
  cpSync(SKILLS_ROOT, target, { recursive: true });
};

const copyRolesWithoutAsset = (dir: string): string => {
  const target = join(dir, "roles");
  cpSync(REPO_ROLES_DIR, target, { recursive: true });
  rmSync(join(target, "references", "capability-declarations.json"), { force: true });
  return target;
};

const violationRows = (result: ReturnType<typeof runCli>): Array<{ code: string }> =>
  (cliEnvelope(result, "refused").details as { violations?: Array<{ code: string }> }).violations ?? [];

const directData = <T = Record<string, unknown>>(args: string[], opts?: Parameters<typeof runCli>[1]): T => {
  const result = runCli(["roles", "direct", ...args], opts ?? { cwd: REPO_ROOT });
  expect(result.exitCode).toBe(0);
  return cliEnvelope(result, "ok", "roles.direct.ok").data as T;
};

const directRefusal = (args: string[], code: string, opts?: Parameters<typeof runCli>[1]) => {
  const result = runCli(["roles", "direct", ...args], opts ?? { cwd: REPO_ROOT });
  expect(result.exitCode).toBe(1);
  return cliEnvelope(result, "refused", code);
};

describe("mstar roles validate — mapping / load-order checks (audit-003)", () => {
  test("default flags validate the shipped corpus (exit 0, OK + counts)", () => {
    const result = runCli(["roles", "validate"], { cwd: REPO_ROOT });
    expect(result.exitCode).toBe(0);
    expect(cliEnvelope(result, "ok", "roles.validate.ok").data).toMatchObject({
      ok: true,
      violations: [],
      siblingCount: expect.any(Number),
      loadOrderChecked: expect.any(Number),
    });
  });

  test("declared chapter missing from the corpus fails roles validate", () => {
    withTempDir("mstar-roles-capability-", (dir) => {
      const skillsRoot = join(dir, "skills");
      copySkills(skillsRoot);
      const checklist = join(skillsRoot, "mstar-roles", "references", "qc-specialist", "reviewer-checklist.md");
      writeFileSync(checklist, readFileSync(checklist, "utf8").replace("## High-risk ops (when", "## High-risk operations (when"));
      const result = runCli(["roles", "validate", "--roles-dir", join(skillsRoot, "mstar-roles"), "--skills-dir", skillsRoot]);
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused", "roles.capability.chapter.missing");
      expect(envelope.message).toContain("High-risk ops");
      expect((envelope.details?.violations ?? []).filter((row) => row.code === "roles.capability.chapter.missing")).toHaveLength(1);
    });
  });

  test("full scope refuses missing, empty, and stale declaration assets", () => {
    withTempDir("mstar-roles-asset-", (dir) => {
      const missing = runCli(["roles", "validate", "--roles-dir", copyRolesWithoutAsset(dir), "--skills-dir", SKILLS_ROOT]);
      expect(missing.exitCode).toBe(1);
      cliEnvelope(missing, "refused", "roles.capability.asset.missing");

      const skillsRoot = join(dir, "skills");
      copySkills(skillsRoot);
      const rolesDir = join(skillsRoot, "mstar-roles");
      const assetPath = join(rolesDir, "references", "capability-declarations.json");
      const original = JSON.parse(readFileSync(assetPath, "utf8")) as {
        declarations: Array<{ role_id: string; target: string }>;
        coordinatorSeat?: string;
        layer0Identities: string[];
      };

      writeFileSync(assetPath, '{"declarations":[]}');
      const emptyRows = violationRows(runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot]));
      expect(emptyRows.some((row) => row.code === "roles.capability.declarations.empty")).toBe(true);
      expect(emptyRows.some((row) => row.code === "roles.capability.identity.missing")).toBe(true);

      const checklist = join(rolesDir, "references", "qc-specialist", "reviewer-checklist.md");
      writeFileSync(checklist, readFileSync(checklist, "utf8").replace("## High-risk ops (when", "## High-risk operations (when"));
      writeFileSync(assetPath, JSON.stringify({
        ...original,
        declarations: original.declarations.filter((row) => !(row.role_id === "ops-engineer" && row.target.endsWith("reviewer-checklist.md"))),
      }));
      const methodRows = violationRows(runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot]));
      expect(methodRows.some((row) => row.code === "roles.capability.asset.stale")).toBe(true);
      expect(methodRows.some((row) => row.code === "roles.capability.chapter.missing")).toBe(true);

      writeFileSync(checklist, readFileSync(checklist, "utf8").replace("## High-risk operations (when", "## High-risk ops (when"));
      const withoutCoordinator = { ...original };
      delete withoutCoordinator.coordinatorSeat;
      writeFileSync(assetPath, JSON.stringify(withoutCoordinator));
      expect(violationRows(runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot])).some((row) => row.code === "roles.capability.asset.stale")).toBe(true);

      writeFileSync(assetPath, JSON.stringify({ ...original, layer0Identities: ["orche", "mgr", "drt"] }));
      expect(violationRows(runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot])).some((row) => row.code === "roles.capability.asset.stale")).toBe(true);
    });
  }, { timeout: 30_000 });

  test("--roles-dir / --skills-dir overrides, empty dir, EISDIR skip, and MSTAR_CLI_PROJECT_ROOT", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const skillsRoot = join(dir, "skills");
      mkdirSync(join(skillsRoot, "mstar-foo"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-foo", "SKILL.md"), SIBLING_NO_LOAD_ORDER);
      const rolesDir = copyRolesWithoutAsset(dir);
      const bad = runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot, "--scope", "mapping"]);
      expect(bad.exitCode).toBe(1);
      expect(cliEnvelope(bad, "refused", "roles.loadorder.section.missing").message).toContain('skill "mstar-foo"');

      const emptyDir = join(dir, "empty");
      mkdirSync(emptyDir);
      const empty = runCli(["roles", "validate", "--roles-dir", emptyDir, "--skills-dir", emptyDir]);
      expect(empty.exitCode).toBe(1);
      expect(violationRows(empty).filter(({ code }) => code === "roles.mapping.reference.missing").length).toBeGreaterThan(0);

      const eisdirRoot = join(dir, "eisdir-skills");
      mkdirSync(join(eisdirRoot, "mstar-foo", "SKILL.md"), { recursive: true });
      const skipped = runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", eisdirRoot, "--scope", "mapping"]);
      expect(skipped.exitCode).toBe(0);
      expect(cliEnvelope(skipped, "ok", "roles.validate.ok").data).toMatchObject({ siblingCount: 0, loadOrderChecked: 0 });

      const relRoot = join(dir, "rel");
      cpSync(REPO_ROLES_DIR, join(relRoot, "skills", "mstar-roles"), { recursive: true });
      rmSync(join(relRoot, "skills", "mstar-roles", "references", "capability-declarations.json"), { force: true });
      const nested = join(relRoot, "nested", "deep");
      mkdirSync(nested, { recursive: true });
      const rel = runCli(["roles", "validate", "--roles-dir", "skills/mstar-roles", "--skills-dir", join(relRoot, "skills"), "--scope", "mapping"], {
        cwd: nested,
        env: { MSTAR_CLI_PROJECT_ROOT: relRoot },
      });
      expect(rel.exitCode).toBe(0);
      expect(cliEnvelope(rel, "ok", "roles.validate.ok").data).toMatchObject({ siblingCount: 1, loadOrderChecked: 1 });
    });
  }, { timeout: 30_000 });
});

describe("mstar roles direct — thin direct startup closure", () => {
  test("prototype handoff and read-only goal judgment do not select implementation or QC", () => {
    const start = (args: string[]) => runCli(["roles", "direct", ...args, ...DIRECT_ROOTS], { cwd: REPO_ROOT });
    const proto = directData<{ roleId: string; mode: string; triggers: string[]; closure: Array<{ target: string }> }>(
      ["--request-kind", "prototype", "--mode", "writable", ...DIRECT_ROOTS],
    );
    expect(proto).toMatchObject({ roleId: "prototyper", mode: "writable" });
    expect(proto.triggers).not.toContain("repo-write");
    expect(proto.closure.map(({ target }) => target)).toContain("mstar-design-system");
    expect(proto.closure.map(({ target }) => target)).not.toContain("mstar-branch-worktree");

    const protoTracked = directData<{ triggers: string[]; closure: Array<{ target: string }> }>(
      ["--request-kind", "prototype", "--mode", "writable", "--trigger", "repo-write", ...DIRECT_ROOTS],
    );
    expect(protoTracked.triggers).toContain("repo-write");
    expect(protoTracked.closure.map(({ target }) => target)).toContain("mstar-branch-worktree");

    const verification = directData<{ closure: Array<{ target: string; chapter?: string }> }>(
      ["--request-kind", "goal-verification", ...DIRECT_ROOTS],
    );
    expect(verification).toMatchObject({ roleId: "verifier", mode: "read-only" });
    expect(verification.closure.map(({ target }) => target)).not.toContain("mstar-design-system");
    expect(verification.closure.map(({ target }) => target)).toContain("references/verifier-methods.md");
    expect(verification.closure.some(({ target, chapter }) => target === "mstar-verification" && chapter === "Execution")).toBe(false);

    const visual = directData<{ closure: Array<{ target: string; chapter?: string }> }>(
      ["--request-kind", "goal-verification", "--trigger", "design-system", ...DIRECT_ROOTS],
    );
    expect(visual.closure).toEqual(verification.closure);
    expect(visual.closure.some(({ target, chapter }) => target === "mstar-verification" && chapter === "Evaluation")).toBe(true);
    expect(visual.closure.map(({ target }) => target)).not.toContain("mstar-design-system");

    const noneVisual = directData<{ closure: Array<{ target: string }> }>(
      ["--request-kind", "goal-verification", "--trigger", "design-system", "--preset", "none", ...DIRECT_ROOTS],
    );
    expect(noneVisual.closure.map(({ target }) => target)).toContain("references/verifier-methods.md");
    expect(noneVisual.closure.map(({ target }) => target)).not.toContain("mstar-verification");

    for (const args of [["--mode", "writable"], ["--mode", "verification"], ["--trigger", "repo-write"]]) {
      cliEnvelope(start(["--role", "verifier", ...args]), "refused", "roles.direct.verifier.read-only");
    }

    withTempDir("mstar-goal-check-", (dir) => {
      const file = join(dir, "assignment.md");
      for (const mode of ["inline", "sdd"]) {
        writeFileSync(file, `---\nexecute_as: verifier\nexecution_mode: ${mode}\n---\n`);
        cliEnvelope(start(["--assignment", file]), "refused", "roles.assignment.verifier.write");
      }
      writeFileSync(file, "---\nexecute_as: verifier\ntask_category: logic\n---\n");
      const advisory = cliEnvelope(start(["--assignment", file, "--trigger", "design-system"]), "ok", "roles.direct.ok").data;
      expect(advisory).toMatchObject({
        assignment: { method: "bounded-unit", writable: false },
        closure: expect.arrayContaining([expect.objectContaining({ target: "references/verifier-methods.md", load_class: "identity-owned" })]),
      });
      expect(advisory).toMatchObject({
        closure: expect.not.arrayContaining([expect.objectContaining({ target: "mstar-design-system" })]),
      });
      writeFileSync(file, "---\nexecute_as: ops-engineer\ntask_category: evidence-collection\n---\n");
      expect(cliEnvelope(start(["--assignment", file]), "ok", "roles.direct.ok").data).toMatchObject({
        assignment: { method: "bounded-unit", writable: false, triggers: ["evidence-collection"] },
        closure: expect.arrayContaining([
          expect.objectContaining({ target: "mstar-verification", chapter: "Execution" }),
          expect.objectContaining({ target: "references/evidence-collection.md", chapter: "Producer observation" }),
        ]),
      });
    });
  }, { timeout: 30_000 });

  test.each([
    {
      label: "pr-review infers code-reviewer direct closure with escalations",
      args: ["--request-kind", "pr-review"],
      match: { roleId: "code-reviewer", source: "inferred", presetDecision: "direct", exit: { mode: "read-only" } },
      includes: ["mstar-audit", "mstar-branch-worktree"],
      excludes: ["mstar-harness-core", "mstar-roles", "mstar-host", "mstar-dispatch-gates"],
      escalation: "pm",
    },
    {
      label: "harness-text omits lead-only phase gates",
      args: ["--request-kind", "harness-text"],
      match: { roleId: "prompt-engineer", presetDecision: "direct" },
      includes: ["mstar-review-qc"],
      excludes: ["mstar-phase-gates"],
    },
    {
      label: "generic review selects audit mode, not sdd",
      args: ["--request-kind", "review"],
      match: { roleId: "code-reviewer" },
      includes: ["mstar-audit"],
      excludes: ["mstar-sdd"],
    },
    {
      label: "direct frontend unit runs without a plan",
      args: ["--role", "frontend-dev", "--request-kind", "ui", "--trigger", "repo-write"],
      match: { roleId: "frontend-dev" },
      includes: ["references/frontend-dev.md", "mstar-design-md", "mstar-branch-worktree"],
      excludes: ["mstar-harness-core"],
    },
    {
      label: "explicit writable mode supplies repo-write fact",
      args: ["--role", "fullstack-dev", "--mode", "writable"],
      match: { mode: "writable", triggers: expect.arrayContaining(["repo-write"]), exit: { mode: "writable" } },
      includes: ["mstar-branch-worktree"],
      excludes: [],
    },
  ])("closure resolution: $label", ({ args, match, includes, excludes, escalation }) => {
    const data = directData<{
      closure: Array<{ target: string }>;
      escalations: Array<{ target: string }>;
    }>([...args, ...DIRECT_ROOTS]);
    expect(data).toMatchObject(match);
    const targets = data.closure.map((row) => row.target);
    for (const target of includes) expect(targets).toContain(target);
    for (const target of excludes) expect(targets).not.toContain(target);
    if (escalation) expect(data.escalations.map((row) => row.target)).toContain(escalation);
  });

  test("explicit binding and no-tested-rollback select exact chaptered role-owned method", () => {
    const expectedChapter = {
      role_id: "ops-engineer",
      load_class: "task-selected",
      target: "references/qc-specialist/reviewer-checklist.md",
      chapter: "High-risk ops",
    };
    const explicit = directData<{ roleId: string; source: string; closure: Array<Record<string, unknown>> }>(
      ["--role", "ops-engineer", "--request-kind", "ui", "--trigger", "high-risk", ...DIRECT_ROOTS],
    );
    expect(explicit).toMatchObject({ roleId: "ops-engineer", source: "explicit" });
    expect(explicit.closure).toContainEqual(expectedChapter);

    const rollback = directData<{ closure: Array<Record<string, unknown>> }>(
      ["--request-kind", "no-tested-rollback", ...DIRECT_ROOTS],
    );
    expect(rollback.closure).toContainEqual(expectedChapter);
  });

  test("--assignment parses front matter, dispatches, narrows named lists, and enforces refusals", () => {
    withTempDir("mstar-role-dispatch-", (dir) => {
      const write = (name: string, body: string) => {
        const path = join(dir, name);
        writeFileSync(path, body);
        return path;
      };
      const impl = write("assignment.md", "---\nexecute_as: fullstack-dev\nexecution_mode: sdd\nskill_presets: none\nqc_mode: full dual-review\nreview_package_path: N/A\nqc_report_path: N/A\n---\n\nBody\n");
      const implData = directData<{ closure: Array<{ target: string }> }>(["--assignment", impl, ...DIRECT_ROOTS]);
      expect(implData).toMatchObject({ roleId: "fullstack-dev", source: "assignment", presetDecision: "none", mode: "writable", assignment: { method: "repo-write", writable: true }, exit: { mode: "writable" } });
      expect(implData.closure.map((row) => row.target).sort()).toEqual(["references/_shared/leaf-executor-core.md", "references/fullstack-dev-shared.md"]);

      const review = write("review.md", "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nreview_report_path: /tmp/review/l2.md\nqc_report_path: N/A\n---\n");
      const reviewData = directData<{ closure: Array<{ target: string }> }>(["--assignment", review, ...DIRECT_ROOTS]);
      expect(reviewData).toMatchObject({ roleId: "code-reviewer", source: "assignment", mode: "read-only", assignment: { method: "sdd-review", writable: false, reportPath: "/tmp/review/l2.md" }, exit: { mode: "read-only" } });
      expect(reviewData.closure.map((row) => row.target)).toContain("mstar-sdd");

      const directory = join(dir, "assignment-dir");
      mkdirSync(directory);
      const refusals: Array<[string[], string, Parameters<typeof runCli>[1]?]> = [
        [["--assignment", write("review-missing-report.md", "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nqc_report_path: N/A\n---\n")], "roles.assignment.review.report.missing"],
        [["--assignment", "assignment.md"], "roles.direct.assignment.path", { cwd: dir }],
        [["--assignment", impl, "--trigger", "toString"], "roles.direct.trigger.unknown"],
        [["--assignment", directory], "roles.direct.assignment.file"],
        ...(existsSync("/dev/stdin") ? [[["--assignment", "/dev/stdin"], "roles.direct.assignment.file"] as [string[], string]] : []),
        [["--assignment", write("assignment-plan.md", "---\nexecute_as: fullstack-dev\nplan_id: 123\n---\n")], "roles.direct.assignment.planId"],
        [["--assignment", write("assignment-plan-qc.md", "---\nexecute_as: qc-specialist\nqc_mode: single\nqc_report_path: N/A\nplan_id: plan-1\n---\n")], "roles.assignment.qcReport.planRow"],
      ];
      for (const [args, code, opts] of refusals) directRefusal([...args, ...DIRECT_ROOTS], code, opts);

      const noPlanQc = write("assignment-no-plan-qc.md", "---\nexecute_as: qc-specialist\nqc_mode: single\nqc_report_path: N/A\n---\n");
      const noPlanData = directData<{ assignment: { method: string; reportPath?: string } }>(["--assignment", noPlanQc, ...DIRECT_ROOTS]);
      expect(noPlanData.assignment).toMatchObject({ method: "qc-report" });
      expect(noPlanData.assignment.reportPath).toBeUndefined();

      const listed = write("listed.md", "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nreview_report_path: /tmp/review/l2.md\nskill_presets: mstar-sdd, mstar-audit\n---\n");
      const listedData = directData<{ assignment: { skills: string[] }; closure: Array<{ target: string }> }>(["--assignment", listed, ...DIRECT_ROOTS]);
      expect(listedData.assignment.skills).toEqual(["mstar-sdd", "mstar-audit"]);
      const listedTargets = listedData.closure.map((row) => row.target);
      expect(listedTargets).toContain("mstar-sdd");
      expect(listedTargets).not.toContain("mstar-audit");
      expect(listedTargets).not.toContain("mstar-coding-behavior");
      directRefusal(["--assignment", listed, "--skill-presets", "standard", ...DIRECT_ROOTS], "roles.direct.assignment.skillPresets.named-list");

      const audit = write("audit.md", "---\nexecute_as: code-reviewer\ntask_category: audit\n---\n");
      const auditData = directData<{ assignment: Record<string, unknown>; closure: Array<Record<string, unknown>> }>(["--assignment", audit, ...DIRECT_ROOTS]);
      expect(auditData.assignment).toMatchObject({ method: "bounded-unit", writable: false, triggers: ["review-audit", "audit-mode"] });
      expect(auditData.closure).toContainEqual({ role_id: "code-reviewer", load_class: "task-selected", target: "references/_shared/leaf-optional-contracts.md", chapter: "Audit mode" });
      expect(auditData.closure.map((row) => row.target)).toContain("mstar-audit");
      for (const executionMode of ["inline", "sdd"]) {
        directRefusal(["--assignment", write(`audit-${executionMode}.md`, `---\nexecute_as: fullstack-dev\nexecution_mode: ${executionMode}\ntask_category: audit\n---\n`), ...DIRECT_ROOTS], "roles.assignment.audit.write");
      }
      directRefusal(["--assignment", audit, "--skill-presets", "none", ...DIRECT_ROOTS], "roles.direct.assignment.skillPresets-conflict");
      directData(["--assignment", audit, "--skill-presets", "standard", ...DIRECT_ROOTS]);
    });
  }, { timeout: 60_000 });

  test("unsupported flags, --facts, --help, presets, and refusal diagnostics", () => {
    for (const flag of ["--stdin", "--assignment-text"]) {
      expect(runCli(["roles", "direct", flag, "unused"], { cwd: REPO_ROOT }).exitCode).toBe(2);
    }

    const help = runCli(["roles", "direct", "--help"]);
    expect(help.exitCode).toBe(0);
    for (const host of ["omp", "opencode", "dsh", "cursor", "agy", "codex", "qoder"]) {
      expect(help.stdout).toContain(host);
    }

    const facts = directData<{
      triggers: Record<string, string>;
      requestKinds: Record<string, { triggers: string[] }>;
      directExclusions: string[];
      presets: string[];
    }>(["--facts"]);
    expect(facts.triggers["high-risk"]).toContain("no tested rollback");
    expect(facts.triggers["owner-choice"]).toContain("choose an implementation direction");
    expect(facts.requestKinds["no-tested-rollback"]?.triggers).toContain("high-risk");
    expect(facts.requestKinds["production-deploy"]?.triggers).toContain("high-risk");
    expect(facts.directExclusions).toEqual(expect.arrayContaining(["mstar-harness-core", "mstar-phase-gates"]));
    expect(facts.presets).not.toContain("standard");

    const directTargets = directData<{ closure: Array<{ target: string }> }>(["--role", "code-reviewer", "--trigger", "sdd", ...DIRECT_ROOTS]).closure.map((r) => r.target);
    expect(directTargets).not.toContain("mstar-harness-core");
    expect(directTargets).not.toContain("mstar-host");

    const standardRefusal = directRefusal(["--role", "code-reviewer", "--trigger", "sdd", "--preset", "standard", ...DIRECT_ROOTS], "roles.direct.preset.lead-only");
    expect((standardRefusal.details as { recovery?: string }).recovery).toContain("--preset direct");

    const noneData = directData<{ presetDecision: string; closure: Array<{ target: string }> }>(["--role", "code-reviewer", "--skill-presets", "none"]);
    expect(noneData.presetDecision).toBe("none");
    expect(noneData.closure.map((r) => r.target)).not.toContain("mstar-coding-behavior");
    const stdData = directData<{ presetDecision: string; closure: Array<{ target: string }> }>(["--role", "code-reviewer", "--skill-presets", "standard"]);
    expect(stdData.presetDecision).toBe("direct");
    expect(stdData.closure.map((r) => r.target)).toContain("mstar-coding-behavior");

    const refusalCases: Array<[string[], string, string?]> = [
      [["--role", "pm", "--skill-presets", "standard"], "roles.binding.layer0-identity", "pm"],
      [["--role", "code-reviewer", "--skill-presets", "standard", "--preset", "none"], "roles.direct.preset.conflict"],
      [["--role", "code-reviewer", "--trigger", "toString"], "roles.direct.trigger.unknown"],
      [["--role", "code-reviewer", "--trigger", "typo"], "roles.direct.trigger.unknown"],
      [["--request-kind", "constructor"], "roles.direct.requestKind.unknown"],
      [["--request-kind", "marketing", ...DIRECT_ROOTS], "roles.direct.requestKind.unknown", "documentation"],
      [["--role", "architect", "--trigger", "phase-gate", "--intent", "plan", ...DIRECT_ROOTS], "roles.direct.escalate", "pm"],
    ];
    for (const [args, code, fixToken] of refusalCases) {
      const env = directRefusal(args, code);
      if (fixToken) expect(((env.details as { fix?: string }).fix) ?? "").toContain(fixToken);
    }
  }, { timeout: 60_000 });

  test("corpus discovery across checkout, installed hosts, fallbacks, and explicit overrides", () => {
    const checkoutDefault = directData<{ roleId: string; closure: Array<{ target: string }> }>(["--role", "code-reviewer", "--request-kind", "review"]);
    expect(checkoutDefault.roleId).toBe("code-reviewer");
    expect(checkoutDefault.closure.map((row) => row.target)).toContain("mstar-audit");

    withTempDir("mstar-direct-hosts-", (dir) => {
      const emptyHome = join(dir, "empty-home");
      const project = join(dir, "project");
      mkdirSync(emptyHome, { recursive: true });
      mkdirSync(project, { recursive: true });

      const unresolved = directRefusal(["--role", "code-reviewer", "--host", "qoder"], "roles.direct.corpus.unresolved", {
        cwd: project,
        env: { HOME: emptyHome, QODER_PLUGIN_ROOT: undefined, DSH_BUNDLED_SKILL_DIR: undefined, XDG_DATA_HOME: undefined },
      });
      const recovery = (unresolved.details as { recovery?: string }).recovery ?? "";
      for (const token of ["--roles-dir", "--skills-dir", "~/.mstar/harness", "Qoder release ZIP"]) expect(recovery).toContain(token);
      expect(recovery).not.toContain("skill://");

      const wsRefusal = directRefusal(["--role", "code-reviewer", "--host", "qoder"], "roles.direct.corpus.unresolved", {
        cwd: REPO_ROOT,
        env: { HOME: emptyHome, QODER_PLUGIN_ROOT: undefined },
      });
      expect(wsRefusal.exitCode).toBe(1);

      const cursorHome = join(dir, "cursor-home");
      const cursorSkills = join(cursorHome, ".cursor", "plugins", "local", "morning-star-harness", "skills");
      copySkills(cursorSkills);
      const cursorData = directData<{ roleId: string; closure: Array<{ target: string }> }>(["--role", "code-reviewer", "--request-kind", "review"], {
        cwd: project,
        env: { HOME: cursorHome },
      });
      expect(cursorData.roleId).toBe("code-reviewer");
      expect(cursorData.closure.map((row) => row.target)).toContain("mstar-audit");

      const hubOnly = join(dir, "hub-only");
      mkdirSync(join(hubOnly, "skills", "mstar-roles"), { recursive: true });
      writeFileSync(join(hubOnly, "skills", "mstar-roles", "SKILL.md"), "# partial checkout\n");
      const hostlessFallback = directData<{ corpus: { rolesDir: string; source: string } }>(["--role", "code-reviewer"], {
        cwd: hubOnly,
        env: { HOME: cursorHome },
      });
      expect(realpathSync(hostlessFallback.corpus.rolesDir)).toBe(join(realpathSync(cursorSkills), "mstar-roles"));
      expect(hostlessFallback.corpus.source).toBe("installed");

      const ompProject = join(dir, "omp-project");
      const ompSkills = join(ompProject, ".omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills");
      copySkills(ompSkills);
      expect(directData<{ roleId: string }>(["--role", "code-reviewer", "--host", "omp"], { cwd: ompProject, env: { HOME: emptyHome } }).roleId).toBe("code-reviewer");
      expect(directData<{ roleId: string }>(["--role", "code-reviewer", "--roles-dir", join(ompSkills, "mstar-roles"), "--skills-dir", ompSkills], { cwd: ompProject, env: { HOME: emptyHome } }).roleId).toBe("code-reviewer");

      const xdg = join(dir, "xdg");
      const ompUser = join(xdg, "omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills");
      copySkills(ompUser);
      const ompPartial = join(dir, "omp-partial");
      mkdirSync(join(ompPartial, ".omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills", "mstar-roles"), { recursive: true });
      writeFileSync(join(ompPartial, ".omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills", "mstar-roles", "SKILL.md"), "# partial\n");
      const ompFallback = directData<{ corpus: { rolesDir: string } }>(["--role", "code-reviewer", "--host", "omp"], { cwd: ompPartial, env: { HOME: emptyHome, XDG_DATA_HOME: xdg } });
      expect(realpathSync(ompFallback.corpus.rolesDir)).toBe(join(realpathSync(ompUser), "mstar-roles"));

      const ocProject = join(dir, "opencode-project");
      copySkills(join(ocProject, "node_modules", "@mstar-harness", "opencode-v2", "harness-skills"));
      expect(directData<{ roleId: string }>(["--role", "code-reviewer", "--host", "opencode"], { cwd: ocProject, env: { HOME: emptyHome } }).roleId).toBe("code-reviewer");

      const dshBundled = join(dir, "dsh-bundled");
      copySkills(dshBundled);
      expect(directData<{ roleId: string }>(["--role", "code-reviewer", "--host", "dsh"], { cwd: project, env: { HOME: emptyHome, DSH_BUNDLED_SKILL_DIR: dshBundled } }).roleId).toBe("code-reviewer");

      const qoderRoot = join(dir, "qoder-plugin");
      copySkills(join(qoderRoot, "skills"));
      const qoderData = directData<{ roleId: string; corpus: { rolesDir: string; skillsRoot: string; source: string } }>(["--role", "code-reviewer", "--host", "qoder"], {
        cwd: project,
        env: { HOME: emptyHome, QODER_PLUGIN_ROOT: qoderRoot },
      });
      expect(qoderData).toMatchObject({
        roleId: "code-reviewer",
        corpus: { rolesDir: join(qoderRoot, "skills", "mstar-roles"), skillsRoot: join(qoderRoot, "skills"), source: "host:qoder:installed" },
      });
      const qoderArgs = ["--roles-dir", join(qoderRoot, "skills", "mstar-roles"), "--skills-dir", join(qoderRoot, "skills")];
      expect(directData<{ closure: Array<Record<string, unknown>> }>(["--role", "code-reviewer", "--request-kind", "pr-review", ...qoderArgs], { cwd: dir, env: { HOME: emptyHome, QODER_PLUGIN_ROOT: undefined } }).closure).toEqual([
        { role_id: "code-reviewer", load_class: "identity-owned", target: "references/code-reviewer.md" },
        { role_id: "code-reviewer", load_class: "identity-owned", target: "references/_shared/leaf-executor-core.md" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-coding-behavior" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-conventions" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-audit" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-branch-worktree" },
      ]);
      expect(directData<{ closure: Array<Record<string, unknown>> }>(["--request-kind", "no-tested-rollback", ...qoderArgs], { cwd: dir, env: { HOME: emptyHome, QODER_PLUGIN_ROOT: undefined } }).closure).toContainEqual({
        role_id: "ops-engineer",
        load_class: "task-selected",
        target: "references/qc-specialist/reviewer-checklist.md",
        chapter: "High-risk ops",
      });
      expect(directData<{ corpus: { source: string } }>(["--role", "code-reviewer", "--host", "qoder", ...qoderArgs], { cwd: dir, env: { HOME: emptyHome, QODER_PLUGIN_ROOT: undefined } }).corpus.source).toBe("explicit");
    });
  }, { timeout: 60_000 });

  test("Codex checkout precedence, partial/missing-target fallbacks, explicit no-retry, and missing refusal", () => {
    withTempDir("mstar-direct-codex-", (dir) => {
      const emptyHome = join(dir, "empty-home");
      const emptyProject = join(dir, "empty-project");
      mkdirSync(emptyHome, { recursive: true });
      mkdirSync(emptyProject, { recursive: true });
      const missing = directRefusal(["--role", "code-reviewer", "--host", "codex"], "roles.direct.corpus.unresolved", { cwd: emptyProject, env: { HOME: emptyHome } });
      expect(missing.message).toContain('host "codex"');
      expect(missing.details?.recovery ?? "").toContain("--roles-dir");
      expect(missing.details?.recovery ?? "").toContain("--skills-dir");

      const home = join(dir, "home");
      const installed = join(home, ".mstar", "harness", "skills");
      copySkills(installed);
      const staleProject = join(dir, "stale-project");
      const staleCheckout = join(staleProject, "skills");
      copySkills(staleCheckout);
      writeFileSync(join(installed, "mstar-roles", "SKILL.md"), "# stale installed copy\n");
      const served = realpathSync(staleCheckout);
      expect(directData<{ corpus: Record<string, string> }>(["--role", "code-reviewer", "--host", "codex"], { cwd: staleProject, env: { HOME: home } }).corpus).toEqual({
        rolesDir: join(served, "mstar-roles"),
        skillsRoot: served,
        source: "host:codex:checkout",
      });

      const freshHome = join(dir, "fresh-home");
      const freshInstalled = join(freshHome, ".mstar", "harness", "skills");
      copySkills(freshInstalled);
      const hubProject = join(dir, "hub-project");
      mkdirSync(join(hubProject, "skills", "mstar-roles"), { recursive: true });
      writeFileSync(join(hubProject, "skills", "mstar-roles", "SKILL.md"), "# partial\n");
      const hubData = directData<{ corpus: { rolesDir: string; skillsRoot: string; source: string } }>(["--role", "code-reviewer", "--host", "codex"], { cwd: hubProject, env: { HOME: freshHome } });
      const freshServed = realpathSync(freshInstalled);
      expect(realpathSync(hubData.corpus.rolesDir)).toBe(join(freshServed, "mstar-roles"));
      expect(realpathSync(hubData.corpus.skillsRoot)).toBe(freshServed);
      expect(hubData.corpus.source).toBe("host:codex:installed");

      const cases: Array<[string, (checkout: string) => void, string]> = [
        ["shared-leaf", (c) => rmSync(join(c, "mstar-roles", "references", "_shared", "leaf-executor-core.md")), "references/_shared/leaf-executor-core.md"],
        ["audit-topic", (c) => rmSync(join(c, "mstar-audit"), { recursive: true, force: true }), "mstar-audit"],
        ["dir-topic", (c) => { rmSync(join(c, "mstar-audit", "SKILL.md")); mkdirSync(join(c, "mstar-audit", "SKILL.md")); }, "mstar-audit"],
      ];
      for (const [label, breakCheckout, target] of cases) {
        const proj = join(dir, `proj-${label}`);
        const checkout = join(proj, "skills");
        copySkills(checkout);
        breakCheckout(checkout);
        const data = directData<{ corpus: { source: string }; closure: Array<{ target: string }> }>(
          ["--role", "code-reviewer", "--request-kind", "audit", "--host", "codex"],
          { cwd: proj, env: { HOME: freshHome } },
        );
        expect(data.corpus.source).toBe("host:codex:installed");
        expect(data.closure.map((row) => row.target)).toContain(target);
      }

      const explicitCheckout = join(dir, "proj-audit-topic", "skills");
      directRefusal(
        ["--role", "code-reviewer", "--request-kind", "audit", "--host", "codex", "--roles-dir", join(explicitCheckout, "mstar-roles"), "--skills-dir", explicitCheckout],
        "roles.closure.target.unknown",
        { cwd: join(dir, "proj-audit-topic"), env: { HOME: freshHome } },
      );
    });
  }, { timeout: 30_000 });

  test("unselected missing skill passes, fenced chapter and non-file identity refuse, and inline vs --assignment authority", () => {
    withTempDir("mstar-direct-guards-", (dir) => {
      const env = { HOME: join(dir, "home") };
      const unselected = join(dir, "unselected", "skills");
      copySkills(unselected);
      rmSync(join(unselected, "mstar-design-md"), { recursive: true, force: true });
      expect(directData<{ roleId: string }>(["--role", "code-reviewer", "--preset", "none"], { cwd: join(dir, "unselected"), env }).roleId).toBe("code-reviewer");

      const fenced = join(dir, "fenced", "skills");
      copySkills(fenced);
      const checklist = join(fenced, "mstar-roles", "references", "qc-specialist", "reviewer-checklist.md");
      writeFileSync(checklist, readFileSync(checklist, "utf8").replace(/^## High-risk ops[^\n]*$/m, "```md\n## High-risk ops\n```"));
      directRefusal(["--request-kind", "no-tested-rollback"], "roles.closure.chapter.missing", { cwd: join(dir, "fenced"), env });

      const badId = join(dir, "bad-id", "skills");
      copySkills(badId);
      const ref = join(badId, "mstar-roles", "references", "code-reviewer.md");
      rmSync(ref);
      mkdirSync(ref);
      const idRefusal = directRefusal(["--role", "code-reviewer"], "roles.closure.target.unreadable", { cwd: join(dir, "bad-id"), env });
      expect(JSON.stringify(idRefusal.details)).toContain("code-reviewer.md");

      const inline = directData<{ roleId: string; source: string; mode: string; assignment?: unknown }>(
        ["--role", "fullstack-dev", "--request-kind", "implementation", "--mode", "writable", ...DIRECT_ROOTS],
      );
      expect(inline).toMatchObject({ roleId: "fullstack-dev", source: "explicit", mode: "writable" });
      expect(inline.assignment).toBeUndefined();

      const assignmentFile = join(dir, "assignment.md");
      writeFileSync(assignmentFile, "---\nexecute_as: frontend-dev\nexecution_mode: inline\ntask_category: ui\n---\n\n# Assignment\n");
      directRefusal(["--assignment", assignmentFile, "--role", "fullstack-dev", ...DIRECT_ROOTS], "roles.direct.assignment.role-conflict");
      expect(runCli(["roles", "direct", "--assignment", assignmentFile, "--request-kind", "implementation", ...DIRECT_ROOTS], { cwd: REPO_ROOT }).exitCode).toBe(2);
    });
  }, { timeout: 30_000 });
});
