/** Command-owned CLI subprocess coverage; fixture and assertion contracts are preserved. */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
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

  test("--assignment parses front matter and returns the structured dispatch decision", () => {
    withTempDir("mstar-role-dispatch-", (dir) => {
      const implementation = join(dir, "assignment.md");
      writeFileSync(
        implementation,
        "---\nexecute_as: fullstack-dev\nexecution_mode: sdd\nskill_presets: none\nqc_mode: full tri-review\nreview_package_path: N/A\nqc_report_path: N/A\n---\n\nBody\n",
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
        "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nqc_report_path: N/A\n---\n",
      );
      const reviewed = runCli(["roles", "direct", "--assignment", review, ...roots], { cwd: REPO_ROOT });
      expect(reviewed.exitCode).toBe(0);
      const reviewData = cliEnvelope(reviewed, "ok", "roles.direct.ok").data as typeof data;
      expect(reviewData).toMatchObject({ roleId: "code-reviewer", source: "assignment", mode: "read-only" });
      expect(reviewData.assignment).toMatchObject({ method: "sdd-review", writable: false, reportPath: "/tmp/branch.diff" });
      expect(reviewData.exit.mode).toBe("read-only");
      expect(reviewData.closure.map((row) => row.target)).toContain("mstar-sdd");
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

  test("an OpenCode project install resolves its harness-skills mirror", () => {
    withTempDir("mstar-direct-opencode-", (dir) => {
      const project = join(dir, "project");
      installSkills(join(project, "node_modules", "@mstar-harness", "opencode", "harness-skills"));
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "opencode"], {
        cwd: project,
        env: { HOME: join(dir, "home") },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { roleId: string };
      expect(data.roleId).toBe("code-reviewer");
    });
  });

  test("a Codex harness checkout resolves the documented shared corpus", () => {
    withTempDir("mstar-direct-codex-", (dir) => {
      const home = join(dir, "home");
      installSkills(join(home, ".mstar", "harness", "skills"));
      const project = join(dir, "project");
      mkdirSync(project, { recursive: true });
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "codex"], {
        cwd: project,
        env: { HOME: home },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { roleId: string };
      expect(data.roleId).toBe("code-reviewer");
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
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { roleId: string };
      expect(data.roleId).toBe("code-reviewer");
    });
  });

  test("an extracted Qoder release ZIP feeds concrete roots end to end", () => {
    withTempDir("mstar-direct-qoder-zip-", (dir) => {
      const stage = join(dir, "stage");
      installSkills(join(stage, "skills"));
      const archive = join(dir, "morning-star-harness-qoder.zip");
      execFileSync("zip", ["-q", "-r", archive, "skills"], { cwd: stage, stdio: "pipe" });
      const extracted = join(dir, "extracted");
      mkdirSync(extracted, { recursive: true });
      execFileSync("unzip", ["-q", archive, "-d", extracted], { stdio: "pipe" });

      const archiveRoot = join(extracted, "skills");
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

  test("a named host still resolves the workspace corpus when present", () => {
    withTempDir("mstar-direct-workspace-", (home) => {
      const result = runCli(["roles", "direct", "--role", "code-reviewer", "--host", "qoder"], {
        cwd: REPO_ROOT,
        env: { HOME: home },
      });
      const data = cliEnvelope(result, "ok", "roles.direct.ok").data as { roleId: string };
      expect(data.roleId).toBe("code-reviewer");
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
