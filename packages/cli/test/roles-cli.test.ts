/** Command-owned CLI subprocess coverage; fixture and assertion contracts are preserved. */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CLI_ROOT, runCli, withTempDir } from "./harness";
import { cliEnvelope } from "./support/cli-assertions";

// ---------------------------------------------------------------------------
// mstar roles validate — mapping / load-order checks (audit-003)
// ---------------------------------------------------------------------------

describe("mstar roles validate — mapping / load-order checks (audit-003)", () => {
  /** Real mstar-roles skill dir of this checkout — a passing fixture by
   * definition of the drift-lint guard (Task 2 enforces the same corpus). */
  const REPO_ROLES_DIR = join(resolve(CLI_ROOT, "..", ".."), "skills", "mstar-roles");

  /** mstar-* sibling with no Load Order section (violates
   * roles.loadorder.section.missing). */
  const SIBLING_NO_LOAD_ORDER = `# mstar-foo

A topic skill body without a Load Order heading.
`;

  /** Narrow load-order fixtures keep the declaration asset out of the roles
   * copy, so these cases exercise only mapping/load-order behavior.
   * see packages/cli/test/harness.ts */
  const copyRolesWithoutAsset = (dir: string): string => {
    const target = join(dir, "roles");
    cpSync(REPO_ROLES_DIR, target, { recursive: true });
    rmSync(join(target, "references", "capability-declarations.json"), { force: true });
    return target;
  };

  test("default flags validate the shipped corpus (exit 0, OK + counts)", () => {
    // cwd = packages/cli: resolveCliProjectRoot walks up to the monorepo root,
    // so --roles-dir defaults to <root>/skills/mstar-roles and --skills-dir to
    // <root>/skills — the real corpus must pass (same guarantee Task 2 guards).
    const result = runCli(["roles", "validate"], { cwd: resolve(CLI_ROOT, "..", "..") });
    expect(result.exitCode).toBe(0);
    const envelope = cliEnvelope(result, "ok", "roles.validate.ok");
    expect(envelope.data).toMatchObject({ ok: true, violations: [], siblingCount: expect.any(Number), loadOrderChecked: expect.any(Number) });
  });

  test("a declared chapter missing from the corpus fails roles validate", () => {
    withTempDir("mstar-roles-capability-", (dir) => {
      const skillsRoot = join(dir, "skills");
      cpSync(join(REPO_ROLES_DIR, ".."), skillsRoot, { recursive: true });
      const checklist = join(skillsRoot, "mstar-roles", "references", "qc-specialist", "reviewer-checklist.md");
      writeFileSync(
        checklist,
        readFileSync(checklist, "utf8").replace("## High-risk ops (when", "## High-risk operations (when"),
      );
      const result = runCli(["roles", "validate", "--roles-dir", join(skillsRoot, "mstar-roles"), "--skills-dir", skillsRoot]);
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused", "roles.capability.chapter.missing");
      expect(envelope.message).toContain("High-risk ops");
      const duplicateChapter = envelope.details?.violations?.filter((row) => row.code === "roles.capability.chapter.missing") ?? [];
      expect(duplicateChapter).toHaveLength(1);
    });
  });

  test("full scope refuses a missing declaration asset", () => {
    withTempDir("mstar-roles-asset-missing-", (dir) => {
      const rolesDir = copyRolesWithoutAsset(dir);
      const result = runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", join(REPO_ROLES_DIR, "..")]);
      expect(result.exitCode).toBe(1);
      cliEnvelope(result, "refused", "roles.capability.asset.missing");
    });
  });

  test("full scope refuses an empty declaration asset and names missing identities", () => {
    withTempDir("mstar-roles-asset-empty-", (dir) => {
      const skillsRoot = join(dir, "skills");
      cpSync(join(REPO_ROLES_DIR, ".."), skillsRoot, { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-roles", "references", "capability-declarations.json"), '{"declarations":[]}');
      const result = runCli(["roles", "validate", "--roles-dir", join(skillsRoot, "mstar-roles"), "--skills-dir", skillsRoot]);
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused");
      const rows = (envelope.details as { violations?: Array<{ code: string }> }).violations ?? [];
      expect(rows.some((row) => row.code === "roles.capability.declarations.empty")).toBe(true);
      expect(rows.some((row) => row.code === "roles.capability.identity.missing")).toBe(true);
    });
  });

  test("full scope rejects a nonempty stale asset missing declarations or metadata", () => {
    withTempDir("mstar-roles-stale-", (dir) => {
      const skillsRoot = join(dir, "skills");
      cpSync(join(REPO_ROLES_DIR, ".."), skillsRoot, { recursive: true });
      const rolesDir = join(skillsRoot, "mstar-roles");
      const assetPath = join(rolesDir, "references", "capability-declarations.json");
      const original = JSON.parse(readFileSync(assetPath, "utf8")) as {
        declarations: Array<{ role_id: string; target: string; chapter?: string }>;
        coordinatorSeat?: string;
        layer0Identities: string[];
      };

      const checklist = join(rolesDir, "references", "qc-specialist", "reviewer-checklist.md");
      writeFileSync(
        checklist,
        readFileSync(checklist, "utf8").replace("## High-risk ops (when", "## High-risk operations (when"),
      );
      const omitted = {
        ...original,
        declarations: original.declarations.filter(
          (row) => !(row.role_id === "ops-engineer" && row.target.endsWith("reviewer-checklist.md")),
        ),
      };
      writeFileSync(assetPath, JSON.stringify(omitted));
      const missingMethod = runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot]);
      expect(missingMethod.exitCode).toBe(1);
      const methodRows = (cliEnvelope(missingMethod, "refused").details as { violations?: Array<{ code: string }> }).violations ?? [];
      expect(methodRows.some((row) => row.code === "roles.capability.asset.stale")).toBe(true);
      expect(methodRows.some((row) => row.code === "roles.capability.chapter.missing")).toBe(true);

      writeFileSync(checklist, readFileSync(checklist, "utf8").replace("## High-risk operations (when", "## High-risk ops (when"));
      const withoutCoordinator = { ...original };
      delete withoutCoordinator.coordinatorSeat;
      writeFileSync(assetPath, JSON.stringify(withoutCoordinator));
      const missingMetadata = runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot]);
      expect(missingMetadata.exitCode).toBe(1);
      const metadataRows = (cliEnvelope(missingMetadata, "refused").details as { violations?: Array<{ code: string }> }).violations ?? [];
      expect(metadataRows.some((row) => row.code === "roles.capability.asset.stale")).toBe(true);

      writeFileSync(assetPath, JSON.stringify({ ...original, layer0Identities: ["orche", "mgr", "drt"] }));
      const staleLayer0 = runCli(["roles", "validate", "--roles-dir", rolesDir, "--skills-dir", skillsRoot]);
      expect(staleLayer0.exitCode).toBe(1);
      const layer0Rows = (cliEnvelope(staleLayer0, "refused").details as { violations?: Array<{ code: string }> }).violations ?? [];
      expect(layer0Rows.some((row) => row.code === "roles.capability.asset.stale")).toBe(true);
    });
  });

  test("--roles-dir / --skills-dir overrides; load-order violation exits 1 with one row each", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const skillsRoot = join(dir, "skills");
      mkdirSync(join(skillsRoot, "mstar-foo"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-foo", "SKILL.md"), SIBLING_NO_LOAD_ORDER);
      const result = runCli(["roles", "validate", "--roles-dir", copyRolesWithoutAsset(dir), "--skills-dir", skillsRoot, "--scope", "mapping"]);
      expect(result.exitCode).toBe(1);
      // Mapping still passes on the real roles dir — the failure is isolated to
      // the load-order lint so the row contract is asserted exactly.
      const envelope = cliEnvelope(result, "refused", "roles.loadorder.section.missing");
      expect(envelope.message).toContain('skill "mstar-foo"');
    });
  });

  test("empty roles dir — mapping violations, one row each (exit 1)", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const result = runCli(["roles", "validate", "--roles-dir", dir, "--skills-dir", dir]);
      expect(result.exitCode).toBe(1);
      const violations = cliEnvelope(result, "refused").details?.violations ?? [];
      const missingReferences = violations.filter(({ code }) => code === "roles.mapping.reference.missing");
      expect(missingReferences.length).toBeGreaterThan(0);
    });
  });

  test("unreadable sibling SKILL.md is skipped best-effort (exit 0)", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const skillsRoot = join(dir, "skills");
      // A directory named SKILL.md makes readFileSync throw (EISDIR)
      // deterministically — exercises the best-effort skip without
      // root-dependent chmod semantics.
      mkdirSync(join(skillsRoot, "mstar-foo", "SKILL.md"), { recursive: true });
      const result = runCli(["roles", "validate", "--roles-dir", copyRolesWithoutAsset(dir), "--skills-dir", skillsRoot, "--scope", "mapping"]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "roles.validate.ok").data).toMatchObject({ siblingCount: 0, loadOrderChecked: 0 });
    });
  });

  test("relative --roles-dir resolves against MSTAR_CLI_PROJECT_ROOT", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      // Copy the real roles dir into the fixture project root so the mapping
      // passes; the sibling scan then covers the copied mstar-roles SKILL.md.
      cpSync(REPO_ROLES_DIR, join(dir, "skills", "mstar-roles"), { recursive: true });
      rmSync(join(dir, "skills", "mstar-roles", "references", "capability-declarations.json"), { force: true });
      const nested = join(dir, "nested", "deep");
      mkdirSync(nested, { recursive: true });
      const result = runCli(["roles", "validate", "--roles-dir", "skills/mstar-roles", "--skills-dir", join(dir, "skills"), "--scope", "mapping"], {
        cwd: nested,
        env: { MSTAR_CLI_PROJECT_ROOT: dir },
      });
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "roles.validate.ok").data).toMatchObject({ siblingCount: 1, loadOrderChecked: 1 });
    });
  });
});

describe("mstar roles direct — thin direct startup closure", () => {
  const REPO_ROOT = resolve(CLI_ROOT, "..", "..");
  const ROLES_ROOT = join(REPO_ROOT, "skills", "mstar-roles");
  const SKILLS_ROOT = join(REPO_ROOT, "skills");
  const roots = ["--roles-dir", ROLES_ROOT, "--skills-dir", SKILLS_ROOT];

  test("prototype handoff and read-only goal judgment do not select implementation or QC", () => {
    const start = (...args: string[]) => runCli(["roles", "direct", ...args, ...roots], { cwd: REPO_ROOT });
    const prototype = start("--request-kind", "prototype", "--mode", "writable");
    const prototypeData = cliEnvelope(prototype, "ok", "roles.direct.ok").data as {
      roleId: string;
      mode: string;
      triggers: string[];
      closure: Array<{ target: string }>;
    };
    expect(prototypeData.roleId).toBe("prototyper");
    expect(prototypeData.mode).toBe("writable");
    expect(prototypeData.triggers).not.toContain("repo-write");
    const prototypeTargets = prototypeData.closure.map(({ target }) => target);
    expect(prototypeTargets).toContain("mstar-design-system");
    expect(prototypeTargets).not.toContain("mstar-branch-worktree");
    const prototypeTracked = start("--request-kind", "prototype", "--mode", "writable", "--trigger", "repo-write");
    const prototypeTrackedData = cliEnvelope(prototypeTracked, "ok", "roles.direct.ok").data as {
      triggers: string[];
      closure: Array<{ target: string }>;
    };
    expect(prototypeTrackedData.triggers).toContain("repo-write");
    expect(prototypeTrackedData.closure.map(({ target }) => target)).toContain("mstar-branch-worktree");
    const verification = start("--request-kind", "goal-verification");
    const data = cliEnvelope(verification, "ok", "roles.direct.ok").data as { closure: Array<{ target: string; chapter?: string }> };
    expect(data).toMatchObject({ roleId: "verifier", mode: "read-only" });
    expect(data.closure.map(({ target }) => target)).not.toContain("mstar-design-system");
    expect(data.closure.map(({ target }) => target)).toContain("references/verifier-methods.md");
    expect(data.closure.some(({ target, chapter }) => target === "mstar-verification" && chapter === "Execution")).toBe(false);
    const visual = start("--request-kind", "goal-verification", "--trigger", "design-system");
    const visualData = cliEnvelope(visual, "ok", "roles.direct.ok").data as { closure: Array<{ target: string; chapter?: string }> };
    expect(visualData.closure).toEqual(data.closure);
    expect(visualData.closure.some(({ target, chapter }) => target === "mstar-verification" && chapter === "Evaluation")).toBe(true);
    expect(visualData.closure.map(({ target }) => target)).not.toContain("mstar-design-system");
    const noneVisual = start("--request-kind", "goal-verification", "--trigger", "design-system", "--preset", "none");
    const noneData = cliEnvelope(noneVisual, "ok", "roles.direct.ok").data as { closure: Array<{ target: string; chapter?: string }> };
    expect(noneData.closure.map(({ target }) => target)).toContain("references/verifier-methods.md");
    expect(noneData.closure.map(({ target }) => target)).not.toContain("mstar-verification");
    for (const args of [["--mode", "writable"], ["--mode", "verification"], ["--trigger", "repo-write"]]) {
      cliEnvelope(start("--role", "verifier", ...args), "refused", "roles.direct.verifier.read-only");
    }
    withTempDir("mstar-goal-check-", (dir) => {
      const file = join(dir, "assignment.md");
      for (const mode of ["inline", "sdd"]) {
        writeFileSync(file, `---\nexecute_as: verifier\nexecution_mode: ${mode}\n---\n`);
        cliEnvelope(start("--assignment", file), "refused", "roles.assignment.verifier.write");
      }
      writeFileSync(file, "---\nexecute_as: verifier\ntask_category: logic\n---\n");
      const advisory = cliEnvelope(start("--assignment", file, "--trigger", "design-system"), "ok", "roles.direct.ok").data;
      expect(advisory).toMatchObject({
        assignment: { method: "bounded-unit", writable: false },
        closure: expect.arrayContaining([
          expect.objectContaining({ target: "references/verifier-methods.md", load_class: "identity-owned" }),
        ]),
      });
      expect(advisory).toMatchObject({
        closure: expect.not.arrayContaining([expect.objectContaining({ target: "mstar-design-system" })]),
      });
      writeFileSync(file, "---\nexecute_as: ops-engineer\ntask_category: evidence-collection\n---\n");
      const collection = cliEnvelope(start("--assignment", file), "ok", "roles.direct.ok").data;
      expect(collection).toMatchObject({
        assignment: { method: "bounded-unit", writable: false, triggers: ["evidence-collection"] },
        closure: expect.arrayContaining([
          expect.objectContaining({ target: "mstar-verification", chapter: "Execution" }),
          expect.objectContaining({ target: "references/evidence-collection.md", chapter: "Producer observation" }),
        ]),
      });
    });
  });

  test("unbound request-kind inference returns the direct closure with chapters and escalations", () => {
    const result = runCli(["roles", "direct", "--request-kind", "pr-review", ...roots], { cwd: REPO_ROOT });
    expect(result.exitCode).toBe(0);
    const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
      roleId: string;
      source: string;
      presetDecision: string;
      closure: Array<{ target: string; chapter?: string }>;
      escalations: Array<{ target: string }>;
      exit: { mode: string };
    };
    expect(data).toMatchObject({ roleId: "code-reviewer", source: "inferred", presetDecision: "direct" });
    const targets = data.closure.map((row) => row.target);
    expect(targets).toContain("mstar-audit");
    expect(targets).toContain("mstar-branch-worktree");
    expect(targets).not.toContain("mstar-harness-core");
    expect(targets).not.toContain("mstar-roles");
    expect(targets).not.toContain("mstar-host");
    expect(targets).not.toContain("mstar-dispatch-gates");
    expect(data.escalations.map((row) => row.target)).toContain("role:pm");
    expect(data.exit.mode).toBe("read-only");
  });

  test("the direct harness-text closure omits the lead-only phase gates", () => {
    const result = runCli(["roles", "direct", "--request-kind", "harness-text", ...roots], { cwd: REPO_ROOT });
    expect(result.exitCode).toBe(0);
    const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
      roleId: string;
      presetDecision: string;
      closure: Array<{ target: string }>;
    };
    expect(data).toMatchObject({ roleId: "prompt-engineer", presetDecision: "direct" });
    const targets = data.closure.map((row) => row.target);
    expect(targets).toContain("mstar-review-qc");
    expect(targets).not.toContain("mstar-phase-gates");
  });

  test("an explicit binding wins and a chaptered role-owned method is returned exactly", () => {
    const result = runCli(
      ["roles", "direct", "--role", "ops-engineer", "--request-kind", "ui", "--trigger", "high-risk", ...roots],
      { cwd: REPO_ROOT },
    );
    expect(result.exitCode).toBe(0);
    const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
      roleId: string;
      source: string;
      closure: Array<{ role_id: string; load_class: string; target: string; chapter?: string }>;
    };
    expect(data.roleId).toBe("ops-engineer");
    expect(data.source).toBe("explicit");
    expect(data.closure).toContainEqual({
      role_id: "ops-engineer",
      load_class: "task-selected",
      target: "references/qc-specialist/reviewer-checklist.md",
      chapter: "High-risk ops",
    });
  });

  test("--assignment parses front matter and returns the structured dispatch decision", () => {
    withTempDir("mstar-role-dispatch-", (dir) => {
      const implementation = join(dir, "assignment.md");
      writeFileSync(
        implementation,
        "---\nexecute_as: fullstack-dev\nexecution_mode: sdd\nskill_presets: none\nqc_mode: full dual-review\nreview_package_path: N/A\nqc_report_path: N/A\n---\n\nBody\n",
      );
      const dispatched = runCli(["roles", "direct", "--assignment", implementation, ...roots], { cwd: REPO_ROOT });
      expect(dispatched.exitCode).toBe(0);
      const data = cliEnvelope(dispatched, "ok", "roles.direct.ok").data as {
        roleId: string;
        source: string;
        presetDecision: string;
        mode: string;
        assignment: { method: string; writable: boolean; reportPath?: string };
        closure: Array<{ target: string }>;
        exit: { mode: string };
      };
      expect(data).toMatchObject({ roleId: "fullstack-dev", source: "assignment", presetDecision: "none", mode: "writable" });
      expect(data.assignment).toMatchObject({ method: "repo-write", writable: true });
      expect(data.closure.map((row) => row.target).sort()).toEqual([
        "references/_shared/leaf-executor-core.md",
        "references/fullstack-dev-shared.md",
      ]);
      expect(data.exit.mode).toBe("writable");

      const review = join(dir, "review.md");
      writeFileSync(
        review,
        "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nreview_report_path: /tmp/review/l2.md\nqc_report_path: N/A\n---\n",
      );
      const reviewed = runCli(["roles", "direct", "--assignment", review, ...roots], { cwd: REPO_ROOT });
      expect(reviewed.exitCode).toBe(0);
      const reviewData = cliEnvelope(reviewed, "ok", "roles.direct.ok").data as typeof data;
      expect(reviewData).toMatchObject({ roleId: "code-reviewer", source: "assignment", mode: "read-only" });
      expect(reviewData.assignment).toMatchObject({ method: "sdd-review", writable: false, reportPath: "/tmp/review/l2.md" });
      expect(reviewData.exit.mode).toBe("read-only");
      expect(reviewData.closure.map((row) => row.target)).toContain("mstar-sdd");

      const missingReport = join(dir, "review-missing-report.md");
      writeFileSync(
        missingReport,
        "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nqc_report_path: N/A\n---\n",
      );
      const refused = runCli(["roles", "direct", "--assignment", missingReport, ...roots], { cwd: REPO_ROOT });
      expect(refused.exitCode).toBe(1);
      cliEnvelope(refused, "refused", "roles.assignment.review.report.missing");

      const relative = runCli(["roles", "direct", "--assignment", "assignment.md", ...roots], { cwd: dir });
      expect(relative.exitCode).toBe(1);
      cliEnvelope(relative, "refused", "roles.direct.assignment.path");

      const unknownTrigger = runCli(
        ["roles", "direct", "--assignment", implementation, "--trigger", "toString", ...roots],
        { cwd: REPO_ROOT },
      );
      expect(unknownTrigger.exitCode).toBe(1);
      cliEnvelope(unknownTrigger, "refused", "roles.direct.trigger.unknown");

      const directory = join(dir, "assignment-dir");
      mkdirSync(directory);
      const notFile = runCli(["roles", "direct", "--assignment", directory, ...roots], { cwd: REPO_ROOT });
      expect(notFile.exitCode).toBe(1);
      cliEnvelope(notFile, "refused", "roles.direct.assignment.file");

      if (existsSync("/dev/stdin")) {
        const stream = runCli(["roles", "direct", "--assignment", "/dev/stdin", ...roots], { cwd: REPO_ROOT });
        expect(stream.exitCode).toBe(1);
        cliEnvelope(stream, "refused", "roles.direct.assignment.file");
      }

      const malformedPlan = join(dir, "assignment-plan.md");
      writeFileSync(malformedPlan, "---\nexecute_as: fullstack-dev\nplan_id: 123\n---\n");
      const badPlan = runCli(["roles", "direct", "--assignment", malformedPlan, ...roots], { cwd: REPO_ROOT });
      expect(badPlan.exitCode).toBe(1);
      cliEnvelope(badPlan, "refused", "roles.direct.assignment.planId");

      const planQc = join(dir, "assignment-plan-qc.md");
      writeFileSync(
        planQc,
        "---\nexecute_as: qc-specialist\nqc_mode: single\nqc_report_path: N/A\nplan_id: plan-1\n---\n",
      );
      const planned = runCli(["roles", "direct", "--assignment", planQc, ...roots], { cwd: REPO_ROOT });
      expect(planned.exitCode).toBe(1);
      cliEnvelope(planned, "refused", "roles.assignment.qcReport.planRow");

      const noPlanQc = join(dir, "assignment-no-plan-qc.md");
      writeFileSync(
        noPlanQc,
        "---\nexecute_as: qc-specialist\nqc_mode: single\nqc_report_path: N/A\n---\n",
      );
      const noPlan = runCli(["roles", "direct", "--assignment", noPlanQc, ...roots], { cwd: REPO_ROOT });
      const noPlanData = cliEnvelope(noPlan, "ok", "roles.direct.ok").data as {
        assignment: { method: string; reportPath?: string };
      };
      expect(noPlanData.assignment).toMatchObject({ method: "qc-report" });
      expect(noPlanData.assignment.reportPath).toBeUndefined();
    });
  });

  test("a named skill list narrows the Assignment closure", () => {
    withTempDir("mstar-role-skill-list-", (dir) => {
      const assignment = join(dir, "listed.md");
      writeFileSync(
        assignment,
        "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nreview_report_path: /tmp/review/l2.md\nskill_presets: mstar-sdd, mstar-audit\n---\n",
      );
      const result = runCli(["roles", "direct", "--assignment", assignment, ...roots], { cwd: REPO_ROOT });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
        assignment: { skills: string[] };
        closure: Array<{ target: string }>;
      };
      expect(data.assignment.skills).toEqual(["mstar-sdd", "mstar-audit"]);
      const targets = data.closure.map((row) => row.target);
      expect(targets).toContain("mstar-sdd");
      expect(targets).not.toContain("mstar-audit");
      expect(targets).not.toContain("mstar-coding-behavior");

      const flag = runCli(
        ["roles", "direct", "--assignment", assignment, "--skill-presets", "standard", ...roots],
        { cwd: REPO_ROOT },
      );
      expect(flag.exitCode).toBe(1);
      cliEnvelope(flag, "refused", "roles.direct.assignment.skillPresets.named-list");
    });
  });

  test("an audit Assignment loads the audit method and an explicit --skill-presets must agree", () => {
    withTempDir("mstar-role-dispatch-audit-", (dir) => {
      const audit = join(dir, "audit.md");
      writeFileSync(audit, "---\nexecute_as: code-reviewer\ntask_category: audit\n---\n");
      const result = runCli(["roles", "direct", "--assignment", audit, ...roots], { cwd: REPO_ROOT });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
        assignment: { method: string; writable: boolean; triggers?: string[] };
        closure: Array<{ role_id: string; load_class: string; target: string; chapter?: string }>;
      };
      expect(data.assignment).toMatchObject({
        method: "bounded-unit",
        writable: false,
        triggers: ["review-audit", "audit-mode"],
      });
      expect(data.closure.map((row) => row.target)).toContain("mstar-audit");
      expect(data.closure).toContainEqual({
        role_id: "code-reviewer",
        load_class: "task-selected",
        target: "references/_shared/leaf-optional-contracts.md",
        chapter: "Audit mode",
      });

      for (const executionMode of ["inline", "sdd"]) {
        const writableAudit = join(dir, `audit-${executionMode}.md`);
        writeFileSync(
          writableAudit,
          `---\nexecute_as: fullstack-dev\nexecution_mode: ${executionMode}\ntask_category: audit\n---\n`,
        );
        const writable = runCli(["roles", "direct", "--assignment", writableAudit, ...roots], { cwd: REPO_ROOT });
        expect(writable.exitCode).toBe(1);
        cliEnvelope(writable, "refused", "roles.assignment.audit.write");
      }

      const conflict = runCli(
        ["roles", "direct", "--assignment", audit, "--skill-presets", "none", ...roots],
        { cwd: REPO_ROOT },
      );
      expect(conflict.exitCode).toBe(1);
      cliEnvelope(conflict, "refused", "roles.direct.assignment.skillPresets-conflict");

      const agreeing = runCli(
        ["roles", "direct", "--assignment", audit, "--skill-presets", "standard", ...roots],
        { cwd: REPO_ROOT },
      );
      expect(agreeing.exitCode).toBe(0);
      cliEnvelope(agreeing, "ok", "roles.direct.ok");
    });
  });

  test("unsupported Assignment input flags refuse through the public CLI", () => {
    for (const flag of ["--stdin", "--assignment-text"]) {
      const result = runCli(["roles", "direct", flag, "unused"], { cwd: REPO_ROOT });
      expect(result.exitCode).toBe(2);
    }
  });

  test("the direct preset drops lifecycle startup targets and the CLI refuses the standard preset", () => {
    const direct = runCli(["roles", "direct", "--role", "code-reviewer", "--trigger", "sdd", ...roots], {
      cwd: REPO_ROOT,
    });
    const directTargets = (
      cliEnvelope(direct, "ok", "roles.direct.ok").data as { closure: Array<{ target: string }> }
    ).closure.map((row) => row.target);
    expect(directTargets).not.toContain("mstar-harness-core");
    expect(directTargets).not.toContain("mstar-host");

    const standard = runCli(
      ["roles", "direct", "--role", "code-reviewer", "--trigger", "sdd", "--preset", "standard", ...roots],
      { cwd: REPO_ROOT },
    );
    expect(standard.exitCode).toBe(1);
    const envelope = cliEnvelope(standard, "refused", "roles.direct.preset.lead-only");
    expect((envelope.details as { recovery?: string }).recovery).toContain("--preset direct");
  });

  test("--facts prints the observable trigger vocabulary and conditions", () => {
    const result = runCli(["roles", "direct", "--facts"], { cwd: REPO_ROOT });
    expect(result.exitCode).toBe(0);
    const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
      triggers: Record<string, string>;
      requestKinds: Record<string, { roleId: string; triggers: string[] }>;
      directExclusions: string[];
      presets: string[];
    };
    expect(data.triggers["high-risk"]).toContain("no tested rollback");
    expect(data.triggers["owner-choice"]).toContain("choose an implementation direction");
    expect(data.requestKinds["no-tested-rollback"]?.triggers).toContain("high-risk");
    expect(data.requestKinds["production-deploy"]?.triggers).toContain("high-risk");
    expect(data.directExclusions).toContain("mstar-harness-core");
    expect(data.directExclusions).toContain("mstar-phase-gates");
    expect(data.presets).not.toContain("standard");
  });

  test("a direct frontend unit runs from caller scope without a plan", () => {
    const result = runCli(
      ["roles", "direct", "--role", "frontend-dev", "--request-kind", "ui", "--trigger", "repo-write", ...roots],
      { cwd: REPO_ROOT },
    );
    const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
      roleId: string;
      closure: Array<{ target: string }>;
    };
    expect(data.roleId).toBe("frontend-dev");
    const targets = data.closure.map((row) => row.target);
    expect(targets).toContain("references/frontend-dev.md");
    expect(targets).toContain("mstar-design-md");
    expect(targets).toContain("mstar-branch-worktree");
    expect(targets).not.toContain("mstar-harness-core");
  });

  test("an explicit writable mode supplies the repo-write fact to selection and the runner", () => {
    const result = runCli(
      ["roles", "direct", "--role", "fullstack-dev", "--mode", "writable", ...roots],
      { cwd: REPO_ROOT },
    );
    expect(result.exitCode).toBe(0);
    const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
      mode: string;
      triggers: string[];
      closure: Array<{ target: string }>;
      exit: { mode: string };
    };
    expect(data.mode).toBe("writable");
    expect(data.triggers).toContain("repo-write");
    expect(data.closure.map((row) => row.target)).toContain("mstar-branch-worktree");
    expect(data.exit.mode).toBe("writable");
  });

  test("generic review selects the direct audit mode, not the SDD task review", () => {
    const review = runCli(["roles", "direct", "--request-kind", "review", ...roots], { cwd: REPO_ROOT });
    const reviewTargets = (
      cliEnvelope(review, "ok", "roles.direct.ok").data as { closure: Array<{ target: string }> }
    ).closure.map((row) => row.target);
    expect(reviewTargets).toContain("mstar-audit");
    expect(reviewTargets).not.toContain("mstar-sdd");

    const rollback = runCli(
      ["roles", "direct", "--request-kind", "no-tested-rollback", ...roots],
      { cwd: REPO_ROOT },
    );
    const rollbackClosure = (
      cliEnvelope(rollback, "ok", "roles.direct.ok").data as {
        closure: Array<{ target: string; chapter?: string }>;
      }
    ).closure;
    expect(rollbackClosure).toContainEqual({
      role_id: "ops-engineer",
      load_class: "task-selected",
      target: "references/qc-specialist/reviewer-checklist.md",
      chapter: "High-risk ops",
    });
  });

  const installSkills = (target: string): void => {
    mkdirSync(target, { recursive: true });
    cpSync(join(REPO_ROOT, "skills"), target, { recursive: true });
  };

  test("a consumer project without a resolvable corpus refuses with concrete flag recovery", () => {
    withTempDir("mstar-direct-consumer-", (dir) => {
      const home = join(dir, "home");
      const project = join(dir, "project");
      mkdirSync(home, { recursive: true });
      mkdirSync(project, { recursive: true });
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "qoder"], {
        cwd: project,
        env: {
          HOME: home,
          QODER_PLUGIN_ROOT: undefined,
          DSH_BUNDLED_SKILL_DIR: undefined,
          XDG_DATA_HOME: undefined,
        },
      });
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused", "roles.direct.corpus.unresolved");
      const recovery = (envelope.details as { recovery?: string }).recovery ?? "";
      expect(recovery).toContain("--roles-dir");
      expect(recovery).toContain("--skills-dir");
      expect(recovery).toContain("~/.mstar/harness");
      expect(recovery).toContain("Qoder release ZIP");
      expect(recovery).not.toContain("skill://");
    });
  });

  test("a checkout consumer resolves the local skills default end to end", () => {
    const result = runCli(["roles", "direct", "--role", "code-reviewer", "--request-kind", "review"], {
      cwd: REPO_ROOT,
    });
    const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
      roleId: string;
      closure: Array<{ target: string }>;
    };
    expect(data.roleId).toBe("code-reviewer");
    expect(data.closure.map((row) => row.target)).toContain("mstar-audit");
  });

  test("a consumer project resolves an installed host skill root", () => {
    withTempDir("mstar-direct-installed-", (dir) => {
      const home = join(dir, "home");
      const project = join(dir, "project");
      installSkills(join(home, ".cursor", "plugins", "local", "morning-star-harness", "skills"));
      mkdirSync(project, { recursive: true });
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--request-kind", "review"], {
        cwd: project,
        env: { HOME: home },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
        roleId: string;
        closure: Array<{ target: string }>;
      };
      expect(data.roleId).toBe("code-reviewer");
      expect(data.closure.map((row) => row.target)).toContain("mstar-audit");
    });
  });

  test("an omp project install resolves to its bundled corpus and feeds explicit roots", () => {
    withTempDir("mstar-direct-omp-", (dir) => {
      const project = join(dir, "project");
      const skillsRoot = join(project, ".omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills");
      installSkills(skillsRoot);
      const env = { HOME: join(dir, "home") };

      const discovered = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "omp"], {
        cwd: project,
        env,
      });
      const discoveredData = cliEnvelope(discovered, "ok", "roles.direct.ok").data as { roleId: string };
      expect(discoveredData.roleId).toBe("code-reviewer");

      const explicit = runCli(
        [
          "roles",
          "direct",
          "--role",
          "code-reviewer",
          "--roles-dir",
          join(skillsRoot, "mstar-roles"),
          "--skills-dir",
          skillsRoot,
        ],
        { cwd: project, env },
      );
      const explicitData = cliEnvelope(explicit, "ok", "roles.direct.ok").data as { roleId: string };
      expect(explicitData.roleId).toBe(discoveredData.roleId);
    });
  });

  test("an omp project install missing role files falls through to the user install", () => {
    withTempDir("mstar-direct-omp-user-", (dir) => {
      const dataHome = join(dir, "xdg");
      const userSkills = join(dataHome, "omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills");
      installSkills(userSkills);
      const project = join(dir, "project");
      const projectSkills = join(project, ".omp", "plugins", "node_modules", "@mstar-harness", "omp", "skills");
      mkdirSync(join(projectSkills, "mstar-roles"), { recursive: true });
      writeFileSync(join(projectSkills, "mstar-roles", "SKILL.md"), "# partial project install\n");
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "omp"], {
        cwd: project,
        env: { HOME: join(dir, "home"), XDG_DATA_HOME: dataHome },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { corpus: { rolesDir: string } };
      expect(realpathSync(data.corpus.rolesDir)).toBe(join(realpathSync(userSkills), "mstar-roles"));
    });
  });

  test("a hub-only checkout never serves a hostless request when an install is complete", () => {
    withTempDir("mstar-direct-nohost-partial-", (dir) => {
      const home = join(dir, "home");
      const installed = join(home, ".cursor", "plugins", "local", "morning-star-harness", "skills");
      installSkills(installed);
      const project = join(dir, "project");
      mkdirSync(join(project, "skills", "mstar-roles"), { recursive: true });
      writeFileSync(join(project, "skills", "mstar-roles", "SKILL.md"), "# partial checkout\n");
      const result = runCli(["roles", "direct", "--role", "code-reviewer"], {
        cwd: project,
        env: { HOME: home },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { corpus: { rolesDir: string; source: string } };
      expect(realpathSync(data.corpus.rolesDir)).toBe(join(realpathSync(installed), "mstar-roles"));
      expect(data.corpus.source).toBe("installed");
    });
  });

  test("an OpenCode project install resolves its harness-skills mirror", () => {
    withTempDir("mstar-direct-opencode-", (dir) => {
      const project = join(dir, "project");
      installSkills(join(project, "node_modules", "@mstar-harness", "opencode-v2", "harness-skills"));
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "opencode"], {
        cwd: project,
        env: { HOME: join(dir, "home") },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { roleId: string };
      expect(data.roleId).toBe("code-reviewer");
    });
  });

  test("Codex serves the checkout corpus instead of a stale installed copy", () => {
    withTempDir("mstar-direct-codex-", (dir) => {
      const home = join(dir, "home");
      const installed = join(home, ".mstar", "harness", "skills");
      installSkills(installed);
      const project = join(dir, "project");
      const checkout = join(project, "skills");
      installSkills(checkout);
      writeFileSync(join(installed, "mstar-roles", "SKILL.md"), "# stale installed copy\n");
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "codex"], {
        cwd: project,
        env: { HOME: home },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
        roleId: string;
        corpus: { rolesDir: string; skillsRoot: string; source: string };
      };
      expect(data.roleId).toBe("code-reviewer");
      const served = realpathSync(checkout);
      expect(data.corpus).toEqual({ rolesDir: join(served, "mstar-roles"), skillsRoot: served, source: "host:codex:checkout" });
    });
  });

  test("Codex falls back to the installed corpus when the checkout holds only the hub", () => {
    withTempDir("mstar-direct-codex-partial-", (dir) => {
      const home = join(dir, "home");
      const installed = join(home, ".mstar", "harness", "skills");
      installSkills(installed);
      const project = join(dir, "project");
      mkdirSync(join(project, "skills", "mstar-roles"), { recursive: true });
      writeFileSync(join(project, "skills", "mstar-roles", "SKILL.md"), "# partial checkout\n");
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "codex"], {
        cwd: project,
        env: { HOME: home },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
        roleId: string;
        corpus: { rolesDir: string; skillsRoot: string; source: string };
      };
      expect(data.roleId).toBe("code-reviewer");
      const served = realpathSync(installed);
      expect(realpathSync(data.corpus.rolesDir)).toBe(join(served, "mstar-roles"));
      expect(realpathSync(data.corpus.skillsRoot)).toBe(served);
      expect(data.corpus.source).toBe("host:codex:installed");
    });
  });

  test("Codex serves the installed corpus when a selected closure target is missing from the checkout", () => {
    const cases: Array<{ label: string; breakCheckout: (checkout: string) => void; target: string }> = [
      {
        label: "shared leaf",
        breakCheckout: (checkout) => rmSync(join(checkout, "mstar-roles", "references", "_shared", "leaf-executor-core.md")),
        target: "references/_shared/leaf-executor-core.md",
      },
      {
        label: "audit topic",
        breakCheckout: (checkout) => rmSync(join(checkout, "mstar-audit"), { recursive: true, force: true }),
        target: "mstar-audit",
      },
      {
        label: "directory at a topic target",
        breakCheckout: (checkout) => {
          rmSync(join(checkout, "mstar-audit", "SKILL.md"));
          mkdirSync(join(checkout, "mstar-audit", "SKILL.md"));
        },
        target: "mstar-audit",
      },
    ];
    for (const { label, breakCheckout, target } of cases) {
      withTempDir(`mstar-direct-codex-${label.replace(/\W+/g, "-")}-`, (dir) => {
        const home = join(dir, "home");
        installSkills(join(home, ".mstar", "harness", "skills"));
        const project = join(dir, "project");
        const checkout = join(project, "skills");
        installSkills(checkout);
        breakCheckout(checkout);
        const result = runCli(["roles", "direct", "--role", "code-reviewer", "--request-kind", "audit", "--host", "codex"], {
          cwd: project,
          env: { HOME: home },
        });
        const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
          corpus: { source: string };
          closure: Array<{ target: string }>;
        };
        expect(data.corpus.source).toBe("host:codex:installed");
        expect(data.closure.map((row) => row.target)).toContain(target);
      });
    }
  });

  test("an explicitly selected corpus refuses instead of retrying the install", () => {
    withTempDir("mstar-direct-codex-explicit-", (dir) => {
      const home = join(dir, "home");
      installSkills(join(home, ".mstar", "harness", "skills"));
      const project = join(dir, "project");
      const checkout = join(project, "skills");
      installSkills(checkout);
      rmSync(join(checkout, "mstar-audit"), { recursive: true, force: true });
      const result = runCli(
        ["roles", "direct", "--role", "code-reviewer", "--request-kind", "audit", "--host", "codex", "--roles-dir", join(checkout, "mstar-roles"), "--skills-dir", checkout],
        { cwd: project, env: { HOME: home } },
      );
      expect(result.exitCode).toBe(1);
      cliEnvelope(result, "refused", "roles.closure.target.unknown");
    });
  });

  test("Codex refuses when neither the checkout nor the installed corpus exists", () => {
    withTempDir("mstar-direct-codex-missing-", (dir) => {
      const home = join(dir, "home");
      const project = join(dir, "project");
      mkdirSync(project, { recursive: true });
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "codex"], {
        cwd: project,
        env: { HOME: home },
      });
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused", "roles.direct.corpus.unresolved");
      expect(envelope.message).toContain('host "codex"');
      expect(envelope.details?.recovery ?? "").toContain("--roles-dir");
      expect(envelope.details?.recovery ?? "").toContain("--skills-dir");
    });
  });

  test("a Qoder native plugin root resolves through its documented environment", () => {
    withTempDir("mstar-direct-qoder-", (dir) => {
      const pluginRoot = join(dir, "qoder-plugin");
      installSkills(join(pluginRoot, "skills"));
      const project = join(dir, "project");
      mkdirSync(project, { recursive: true });
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "qoder"], {
        cwd: project,
        env: { HOME: join(dir, "home"), QODER_PLUGIN_ROOT: pluginRoot },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
        roleId: string;
        corpus: { rolesDir: string; skillsRoot: string; source: string };
      };
      expect(data.roleId).toBe("code-reviewer");
      expect(data.corpus).toEqual({ rolesDir: join(pluginRoot, "skills", "mstar-roles"), skillsRoot: join(pluginRoot, "skills"), source: "host:qoder:installed" });
    });
  });

  test("a staged Qoder release tree feeds concrete roots end to end", () => {
    withTempDir("mstar-direct-qoder-release-", (dir) => {
      const stage = join(dir, "stage");
      installSkills(join(stage, "skills"));
      const archiveRoot = join(stage, "skills");
      const extractedArgs = ["--roles-dir", join(archiveRoot, "mstar-roles"), "--skills-dir", archiveRoot];

      const review = runCli(
        ["roles", "direct", "--role", "code-reviewer", "--request-kind", "pr-review", ...extractedArgs],
        { cwd: dir, env: { HOME: join(dir, "home"), QODER_PLUGIN_ROOT: undefined } },
      );
      const reviewData = cliEnvelope(review, "ok", "roles.direct.ok").data as {
        closure: Array<{ role_id: string; load_class: string; target: string; chapter?: string }>;
      };
      expect(reviewData.closure).toEqual([
        { role_id: "code-reviewer", load_class: "identity-owned", target: "references/code-reviewer.md" },
        {
          role_id: "code-reviewer",
          load_class: "identity-owned",
          target: "references/_shared/leaf-executor-core.md",
        },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-coding-behavior" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-conventions" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-audit" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-branch-worktree" },
      ]);

      const rollback = runCli(
        ["roles", "direct", "--request-kind", "no-tested-rollback", ...extractedArgs],
        { cwd: dir, env: { HOME: join(dir, "home"), QODER_PLUGIN_ROOT: undefined } },
      );
      const rollbackData = cliEnvelope(rollback, "ok", "roles.direct.ok").data as {
        closure: Array<{ role_id: string; load_class: string; target: string; chapter?: string }>;
      };
      expect(rollbackData.closure).toContainEqual({
        role_id: "ops-engineer",
        load_class: "task-selected",
        target: "references/qc-specialist/reviewer-checklist.md",
        chapter: "High-risk ops",
      });
    });
  });

  test("an explicit host is not shadowed by the workspace corpus", () => {
    withTempDir("mstar-direct-workspace-", (home) => {
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "qoder"], {
        cwd: REPO_ROOT,
        env: { HOME: home, QODER_PLUGIN_ROOT: undefined },
      });
      expect(result.exitCode).toBe(1);
      cliEnvelope(result, "refused", "roles.direct.corpus.unresolved");
    });
  });

  test("the Assignment Skill presets decision selects the matching preset", () => {
    const none = runCli(
      ["roles", "direct", "--role", "code-reviewer", "--skill-presets", "none"],
      { cwd: REPO_ROOT },
    );
    const noneData = cliEnvelope(none, "ok", "roles.direct.ok").data as {
      presetDecision: string;
      closure: Array<{ target: string }>;
    };
    expect(noneData.presetDecision).toBe("none");
    expect(noneData.closure.map((row) => row.target)).not.toContain("mstar-coding-behavior");

    const standard = runCli(
      ["roles", "direct", "--role", "code-reviewer", "--skill-presets", "standard"],
      { cwd: REPO_ROOT },
    );
    const standardData = cliEnvelope(standard, "ok", "roles.direct.ok").data as {
      presetDecision: string;
      closure: Array<{ target: string }>;
    };
    expect(standardData.presetDecision).toBe("direct");
    expect(standardData.closure.map((row) => row.target)).toContain("mstar-coding-behavior");
  });

  test("a Layer 0 identity refuses direct binding and conflicting preset flags refuse", () => {
    const pm = runCli(
      ["roles", "direct", "--role", "pm", "--skill-presets", "standard"],
      { cwd: REPO_ROOT },
    );
    expect(pm.exitCode).toBe(1);
    cliEnvelope(pm, "refused", "roles.binding.layer0-identity");

    const conflict = runCli(
      ["roles", "direct", "--role", "code-reviewer", "--skill-presets", "standard", "--preset", "none"],
      { cwd: REPO_ROOT },
    );
    expect(conflict.exitCode).toBe(1);
    cliEnvelope(conflict, "refused", "roles.direct.preset.conflict");
  });

  test("inherited property names are refused as unknown facts", () => {
    const trigger = runCli(
      ["roles", "direct", "--role", "code-reviewer", "--trigger", "toString"],
      { cwd: REPO_ROOT },
    );
    expect(trigger.exitCode).toBe(1);
    cliEnvelope(trigger, "refused", "roles.direct.trigger.unknown");

    const typo = runCli(
      ["roles", "direct", "--role", "code-reviewer", "--trigger", "typo"],
      { cwd: REPO_ROOT },
    );
    expect(typo.exitCode).toBe(1);
    cliEnvelope(typo, "refused", "roles.direct.trigger.unknown");

    const kind = runCli(
      ["roles", "direct", "--request-kind", "constructor"],
      { cwd: REPO_ROOT },
    );
    expect(kind.exitCode).toBe(1);
    cliEnvelope(kind, "refused", "roles.direct.requestKind.unknown");
  });

  test("the direct help lists every supported host", () => {
    const help = runCli(["roles", "direct", "--help"]);
    expect(help.exitCode).toBe(0);
    for (const host of ["omp", "opencode", "dsh", "cursor", "agy", "codex", "qoder"]) {
      expect(help.stdout).toContain(host);
    }
  });

  test("a selected closure succeeds when an unselected installed skill is missing", () => {
    withTempDir("mstar-direct-selected-", (dir) => {
      const skillsRoot = join(dir, "skills");
      installSkills(skillsRoot);
      rmSync(join(skillsRoot, "mstar-design-md"), { recursive: true, force: true });
      const result = runCli(
        ["roles", "direct", "--role", "code-reviewer", "--preset", "none"],
        { cwd: dir, env: { HOME: join(dir, "home") } },
      );
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { roleId: string };
      expect(data.roleId).toBe("code-reviewer");
    });
  });

  test("a selected chapter inside a fenced example refuses", () => {
    withTempDir("mstar-direct-fence-", (dir) => {
      const skillsRoot = join(dir, "skills");
      installSkills(skillsRoot);
      const checklist = join(skillsRoot, "mstar-roles", "references", "qc-specialist", "reviewer-checklist.md");
      writeFileSync(
        checklist,
        readFileSync(checklist, "utf8").replace(
          /^## High-risk ops[^\n]*$/m,
          "```md\n## High-risk ops\n```",
        ),
      );
      const result = runCli(
        ["roles", "direct", "--request-kind", "no-tested-rollback"],
        { cwd: dir, env: { HOME: join(dir, "home") } },
      );
      expect(result.exitCode).toBe(1);
      cliEnvelope(result, "refused", "roles.closure.chapter.missing");
    });
  });

  test("explicit roots outrank an explicit host", () => {
    withTempDir("mstar-direct-roots-", (dir) => {
      const rolesDir = join(dir, "skills", "mstar-roles");
      installSkills(join(dir, "skills"));
      const result = runCli(
        ["roles", "direct", "--role", "code-reviewer", "--host", "qoder", "--roles-dir", rolesDir, "--skills-dir", join(dir, "skills")],
        { cwd: dir, env: { HOME: join(dir, "home"), QODER_PLUGIN_ROOT: undefined } },
      );
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { corpus: { source: string } };
      expect(data.corpus.source).toBe("explicit");
    });
  });

  test("a selected identity that is not a file refuses", () => {
    withTempDir("mstar-direct-identity-", (dir) => {
      const skillsRoot = join(dir, "skills");
      installSkills(skillsRoot);
      const reference = join(skillsRoot, "mstar-roles", "references", "code-reviewer.md");
      rmSync(reference);
      mkdirSync(reference);
      const result = runCli(
        ["roles", "direct", "--role", "code-reviewer"],
        { cwd: dir, env: { HOME: join(dir, "home") } },
      );
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused", "roles.closure.target.unreadable");
      expect(JSON.stringify(envelope.details)).toContain("code-reviewer.md");
    });
  });

  test("a dsh bundled skill directory resolves through its documented environment", () => {
    withTempDir("mstar-direct-dsh-", (dir) => {
      const bundled = join(dir, "bundled-skills");
      installSkills(bundled);
      const project = join(dir, "project");
      mkdirSync(project, { recursive: true });
      const result = runCli(
        ["roles", "direct", "--role", "code-reviewer", "--host", "dsh"],
        { cwd: project, env: { HOME: join(dir, "home"), DSH_BUNDLED_SKILL_DIR: bundled } },
      );
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { roleId: string };
      expect(data.roleId).toBe("code-reviewer");
    });
  });

  test("a Layer 0 identity and lifecycle intents refuse with the recovery", () => {
    const lead = runCli(["roles", "direct", "--role", "pm", "--trigger", "route", ...roots], {
      cwd: REPO_ROOT,
    });
    expect(lead.exitCode).toBe(1);
    expect(((cliEnvelope(lead, "refused", "roles.binding.layer0-identity").details as { fix?: string }).fix)).toContain("pm");

    const lifecycle = runCli(
      ["roles", "direct", "--role", "architect", "--trigger", "phase-gate", "--intent", "plan", ...roots],
      { cwd: REPO_ROOT },
    );
    expect(lifecycle.exitCode).toBe(1);
    const envelope = cliEnvelope(lifecycle, "refused", "roles.direct.escalate");
    expect(((envelope.details as { fix?: string }).fix)).toContain("pm");
  });

  test("an unknown request kind refuses with the accepted kind list", () => {
    const result = runCli(["roles", "direct", "--request-kind", "marketing", ...roots], { cwd: REPO_ROOT });
    expect(result.exitCode).toBe(1);
    const envelope = cliEnvelope(result, "refused", "roles.direct.requestKind.unknown");
    expect(((envelope.details as { fix?: string }).fix)).toContain("documentation");
  });

  test("inline --role and --request-kind resolve without a temp Assignment file while --assignment stays authoritative", () => {
    const inline = runCli(
      ["roles", "direct", "--role", "fullstack-dev", "--request-kind", "implementation", "--mode", "writable", ...roots],
      { cwd: REPO_ROOT },
    );
    expect(inline.exitCode, inline.stdout).toBe(0);
    const inlineData = cliEnvelope(inline, "ok", "roles.direct.ok").data as {
      roleId: string;
      source: string;
      mode: string;
      assignment?: unknown;
    };
    expect(inlineData).toMatchObject({ roleId: "fullstack-dev", source: "explicit", mode: "writable" });
    expect(inlineData.assignment).toBeUndefined();

    withTempDir("mstar-roles-inline-auth-", (dir) => {
      const assignmentFile = join(dir, "assignment.md");
      writeFileSync(
        assignmentFile,
        "---\nexecute_as: frontend-dev\nexecution_mode: inline\ntask_category: ui\n---\n\n# Assignment\n",
      );
      const conflict = runCli(
        ["roles", "direct", "--assignment", assignmentFile, "--role", "fullstack-dev", ...roots],
        { cwd: REPO_ROOT },
      );
      expect(conflict.exitCode).toBe(1);
      cliEnvelope(conflict, "refused", "roles.direct.assignment.role-conflict");

      const mixed = runCli(
        ["roles", "direct", "--assignment", assignmentFile, "--request-kind", "implementation", ...roots],
        { cwd: REPO_ROOT },
      );
      expect(mixed.exitCode).toBe(2);
    });
  });
});
