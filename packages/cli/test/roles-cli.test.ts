/** Command-owned CLI subprocess coverage; fixture and assertion contracts are preserved. */
import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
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

  test("default flags validate the shipped corpus (exit 0, OK + counts)", () => {
    // cwd = packages/cli: resolveCliProjectRoot walks up to the monorepo root,
    // so --roles-dir defaults to <root>/skills/mstar-roles and --skills-dir to
    // <root>/skills — the real corpus must pass (same guarantee Task 2 guards).
    const result = runCli(["roles", "validate"], { cwd: resolve(CLI_ROOT, "..", "..") });
    expect(result.exitCode).toBe(0);
    const envelope = cliEnvelope(result, "ok", "roles.validate.ok");
    expect(envelope.data).toMatchObject({ ok: true, violations: [], siblingCount: expect.any(Number), loadOrderChecked: expect.any(Number) });
  });

  test("--roles-dir / --skills-dir overrides; load-order violation exits 1 with one row each", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const skillsRoot = join(dir, "skills");
      mkdirSync(join(skillsRoot, "mstar-foo"), { recursive: true });
      writeFileSync(join(skillsRoot, "mstar-foo", "SKILL.md"), SIBLING_NO_LOAD_ORDER);
      const result = runCli(["roles", "validate", "--roles-dir", REPO_ROLES_DIR, "--skills-dir", skillsRoot]);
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
      const result = runCli(["roles", "validate", "--roles-dir", REPO_ROLES_DIR, "--skills-dir", skillsRoot]);
      expect(result.exitCode).toBe(0);
      expect(cliEnvelope(result, "ok", "roles.validate.ok").data).toMatchObject({ siblingCount: 0, loadOrderChecked: 0 });
    });
  });

  test("relative --roles-dir resolves against MSTAR_CLI_PROJECT_ROOT", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      // Copy the real roles dir into the fixture project root so the mapping
      // passes; the sibling scan then covers the copied mstar-roles SKILL.md.
      cpSync(REPO_ROLES_DIR, join(dir, "skills", "mstar-roles"), { recursive: true });
      const nested = join(dir, "nested", "deep");
      mkdirSync(nested, { recursive: true });
      const result = runCli(["roles", "validate", "--roles-dir", "skills/mstar-roles", "--skills-dir", join(dir, "skills")], {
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
    expect(data.escalations.map((row) => row.target)).toContain("role:project-manager");
    expect(data.exit.mode).toBe("read-only");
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
    expect(data.presets).not.toContain("standard");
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

  test("a consumer project without a resolvable corpus refuses with the host skill-root recovery", () => {
    withTempDir("mstar-direct-consumer-", (dir) => {
      const home = join(dir, "home");
      const project = join(dir, "project");
      mkdirSync(home, { recursive: true });
      mkdirSync(project, { recursive: true });
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--trigger", "sdd"], {
        cwd: project,
        env: { HOME: home },
      });
      expect(result.exitCode).toBe(1);
      const envelope = cliEnvelope(result, "refused", "roles.direct.corpus.unresolved");
      expect((envelope.details as { recovery?: string }).recovery).toContain(
        "mstar host skill-root --host <id> --skill mstar-roles",
      );
    });
  });

  test("a consumer project resolves an installed host skill root", () => {
    withTempDir("mstar-direct-installed-", (dir) => {
      const home = join(dir, "home");
      const project = join(dir, "project");
      const installed = join(home, ".cursor", "plugins", "local", "morning-star-harness", "skills");
      mkdirSync(installed, { recursive: true });
      cpSync(join(REPO_ROOT, "skills"), installed, { recursive: true });
      mkdirSync(project, { recursive: true });
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--request-kind", "review"], {
        cwd: project,
        env: { HOME: home },
      });
      expect(result.exitCode).toBe(0);
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as {
        roleId: string;
        closure: Array<{ target: string }>;
      };
      expect(data.roleId).toBe("code-reviewer");
      expect(data.closure.map((row) => row.target)).toContain("mstar-audit");
    });
  });

  test("the lead role and lifecycle intents refuse with the lead recovery", () => {
    const lead = runCli(["roles", "direct", "--role", "project-manager", "--trigger", "route", ...roots], {
      cwd: REPO_ROOT,
    });
    expect(lead.exitCode).toBe(1);
    expect(((cliEnvelope(lead, "refused", "roles.direct.lead-role").details as { fix?: string }).fix)).toContain("pm");

    const lifecycle = runCli(
      ["roles", "direct", "--role", "architect", "--trigger", "phase-gate", "--intent", "plan", ...roots],
      { cwd: REPO_ROOT },
    );
    expect(lifecycle.exitCode).toBe(1);
    const envelope = cliEnvelope(lifecycle, "refused", "roles.direct.escalate");
    expect(((envelope.details as { fix?: string }).fix)).toContain("project-manager");
  });

  test("an unknown request kind refuses with the accepted kind list", () => {
    const result = runCli(["roles", "direct", "--request-kind", "marketing", ...roots], { cwd: REPO_ROOT });
    expect(result.exitCode).toBe(1);
    const envelope = cliEnvelope(result, "refused", "roles.direct.requestKind.unknown");
    expect(((envelope.details as { fix?: string }).fix)).toContain("documentation");
  });
});
