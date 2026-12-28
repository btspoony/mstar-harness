import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureCollaborationAuthority, mutateExecutionPlan } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { bindExecutionSession, createExecutionWorkflow, executionContextFor, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { planFrontMatter } from "../../engine/src/plan-frontmatter.test-support.js";
import { getCommandDefinitions } from "../src/index.js";
import type { CommandEffects, CommandEnvelope, InvocationContext } from "../src/types.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
const REPO_SKILLS = path.resolve(import.meta.dir, "../../..", "skills");
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function tempRoot(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "validation-family-"));
  roots.push(root);
  return root;
}
function definition(id: string) {
  const found = getCommandDefinitions().find((item) => item.id === id);
  if (!found) throw new Error(`Missing command definition: ${id}`);
  return found;
}
function context(cwd: string, spawn?: CommandEffects["spawn"], controlRoot: string | null = null): InvocationContext {
  return {
    cwd, controlRoot, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(request) { return spawn ? spawn(request) : { exitCode: 127, signal: null, stdout: "", stderr: "command unavailable" }; },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
    },
  };
}
function violationsOf(result: CommandEnvelope): { code: string; message: string }[] {
  if (!("details" in result) || !Array.isArray(result.details?.violations)) throw new Error(`Expected semantic violations: type=${typeof result.details?.violations} ctor=${result.details?.violations?.constructor?.name} keys=${JSON.stringify(Object.keys(result.details?.violations ?? {}))}`);
  return result.details.violations as { code: string; message: string }[];
}

describe("validation command family", () => {
  test("registers the inventory identities with their effect classes", () => {
    const commands = getCommandDefinitions().filter(({ id }) => [
      "roles.dispatch", "worktree.verify", "lint",
      "roles.validate",
    ].includes(id));
    expect(commands.map(({ id }) => id)).toEqual([
      "roles.dispatch", "worktree.verify", "lint",
      "roles.validate",
    ]);
    expect(commands.map(({ effects }) => effects)).toEqual([
      ["read", "validate"], ["read", "validate", "process"], ["read", "validate", "process"], ["read", "validate"],
    ]);
  });

  test("invalid Assignment returns its field violations with their engine codes", async () => {
    const cwd = tempRoot();
    const file = path.join(cwd, "assignment.md");
    writeFileSync(file, "---\ntask_category: logic\n---\n\n# Assignment\n\nNo required fields here.\n");
    const result = await definition("roles.dispatch").execute({ assignmentFile: file }, context(cwd));
    const violations = violationsOf(result);
    expect(violations.length > 0).toBe(true);
    expect(violations[0]!.code).toMatch(/^assignment\./);
    expect(result.code).toBe(violations[0]!.code);
  });

  test("worktree check refuses legacy snapshot data without an ACTIVE authority", async () => {
    const cwd = tempRoot();
    const harness = path.join(cwd, ".mstar");
    const workflowDir = path.join(harness, "workflows", "wf-checkout");
    mkdirSync(workflowDir, { recursive: true });
    writeFileSync(path.join(workflowDir, "snapshot.json"), JSON.stringify({
      schema_version: 1, id: "wf-checkout", type: "iteration", status: "running",
      started_at: "2026-09-26", updated_at: "2026-09-26",
      branch: { base: "expected-main", integration: "integration" },
      integration_worktree_path: path.join(cwd, "integration"),
      plans: [{ id: "plan-a", title: "Plan A", file: path.join(cwd, "plan.md"), status: "InProgress", metadata: { worktree_path: path.join(cwd, "feature"), working_branch: "feature/plan-a" } }],
    }));
    const result = await definition("worktree.verify").execute(
      { planId: "plan-a", workflow: "wf-checkout", harness },
      context(cwd, async ({ argv }) => argv[1] === "worktree"
        ? { exitCode: 0, signal: null, stdout: `worktree ${cwd}\nbranch feature\n`, stderr: "" }
        : { exitCode: 0, signal: null, stdout: "feature", stderr: "" }),
    );
    expect(result).toMatchObject({ status: "refused", exitCode: 1, code: "store.not-initialized" });
    expect(result.message).toContain("pre-activation file route is retired");
  });

  test("ACTIVE worktree entry check admits standalone plans with registered source/target anchors", async () => {
    const cwd = tempRoot();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
    execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "--allow-empty", "-m", "initial"], { cwd });
    const harness = path.join(cwd, ".mstar");
    mkdirSync(harness, { recursive: true });
    writeFileSync(
      path.join(cwd, ".mstarc"),
      `[collaboration]\nmode=local\nrepo_id=fixture-${cwd.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
    );
    const storeContext = { harnessDir: harness };
    (await initializeStore(storeContext)).close();
    await ensureCollaborationAuthority(storeContext);
    const initialized = await readExecutionAuthority(storeContext);
    mkdirSync(path.join(harness, "plans"), { recursive: true });
    writeFileSync(
      path.join(harness, "plans", "plan-synthetic.md"),
      planFrontMatter("plan-synthetic", "# Synthetic plan\n"),
    );
    writeFileSync(
      path.join(harness, "plans", "plan-synthetic-secondary.md"),
      planFrontMatter("plan-synthetic-secondary", "# Synthetic secondary plan\n"),
    );
    const identity = { source: "local" as const, sessionId: "coordinator-synthetic", role: "coordinator" as const, workflowId: "workflow-synthetic" };
    const execution = executionContextFor(storeContext, identity);
    const created = await createExecutionWorkflow(execution, {
      entry: { id: "workflow-synthetic", type: "plan", status: "running", started_at: "2026-09-26T00:00:00Z", dir: "workflows/workflow-synthetic" },
      snapshot: {
        schema_version: 1, id: "workflow-synthetic", type: "plan", status: "running",
        started_at: "2026-09-26T00:00:00Z", updated_at: "2026-09-26T00:00:00Z",
        branch: { work: "feature/synthetic", target: "main" },
        plans: [
          { id: "plan-synthetic", title: "Synthetic plan", file: realpathSync(path.join(harness, "plans", "plan-synthetic.md")), status: "InProgress" },
          { id: "plan-synthetic-secondary", title: "Synthetic secondary plan", file: realpathSync(path.join(harness, "plans", "plan-synthetic-secondary.md")), status: "Todo" },
        ],
        delivery_kind: "development",
      },
      expected: initialized.token,
      operationId: "workflow-synthetic",
    });
    const entryCheck = await definition("worktree.verify").execute(
      { workflow: "workflow-synthetic", harness, entry: true },
      context(cwd, async ({ argv }) => argv[1] === "worktree"
        ? { exitCode: 0, signal: null, stdout: `worktree ${cwd}\nbranch main\n`, stderr: "" }
        : { exitCode: 0, signal: null, stdout: "main", stderr: "" }),
    );
    expect(entryCheck.status).toBe("ok");
    const bound = await bindExecutionSession(execution, {
      workflowId: identity.workflowId, expected: created.data.workflows[0]!.workflowToken,
      operationId: "bind-synthetic",
    });
    const removedWorktree = path.join(cwd, "removed-feature-worktree");
    execFileSync("git", ["worktree", "add", "-q", "-b", "feature/synthetic", removedWorktree], { cwd });
    mkdirSync(path.join(harness, "plans"), { recursive: true });
    writeFileSync(path.join(harness, "plans", "plan-synthetic.md"), "# Synthetic plan\n");
    writeFileSync(path.join(harness, "plans", "plan-synthetic-secondary.md"), "# Synthetic secondary plan\n");
    await mutateExecutionPlan(execution, {
      session: bound.data, planId: "plan-synthetic", operationId: "prepare-initial-source",
      operation: { kind: "prepare", config: { worktreePath: removedWorktree, workingBranch: "feature/synthetic" } },
    });
    // The recorded checkout was real when prepared; its later removal must
    // refuse dispatch, not turn the missing physical source into a default.
    execFileSync("git", ["worktree", "remove", removedWorktree], { cwd });
    const result = await definition("worktree.verify").execute(
      { planId: "plan-synthetic", workflow: "workflow-synthetic", harness, mainBranch: "main" },
      context(cwd, async ({ argv }) => argv[1] === "worktree"
        ? { exitCode: 0, signal: null, stdout: `worktree ${cwd}\nbranch main\n`, stderr: "" }
        : { exitCode: 0, signal: null, stdout: "main", stderr: "" }),
    );
    expect(result.status).toBe("refused");
    expect(violationsOf(result)).toContainEqual(expect.objectContaining({ code: "worktree.l1.feature-missing" }));
    const featureWorktree = path.join(cwd, "feature-worktree");
    execFileSync("git", ["worktree", "add", "-q", featureWorktree, "feature/synthetic"], { cwd });
    await mutateExecutionPlan(execution, {
      session: bound.data, planId: "plan-synthetic", operationId: "prepare-synthetic",
      operation: { kind: "prepare", config: { worktreePath: featureWorktree, workingBranch: "feature/synthetic" } },
    });
    const matching = await definition("worktree.verify").execute(
      { planId: "plan-synthetic", workflow: "workflow-synthetic", harness, mainBranch: "main" },
      context(cwd, async ({ argv }) => argv[1] === "worktree"
        ? { exitCode: 0, signal: null, stdout: `worktree ${cwd}\nbranch main\n`, stderr: "" }
        : { exitCode: 0, signal: null, stdout: "main", stderr: "" }),
    );
    expect(matching.status).toBe("ok");
    const selectedByOption = await definition("worktree.verify").execute(
      { plan: "plan-synthetic", workflow: "workflow-synthetic", harness, mainBranch: "main" },
      context(cwd, async ({ argv }) => argv[1] === "worktree"
        ? { exitCode: 0, signal: null, stdout: `worktree ${cwd}\nbranch main\n`, stderr: "" }
        : { exitCode: 0, signal: null, stdout: "main", stderr: "" }),
    );
    expect(selectedByOption.status).toBe("ok");
    const unknownPlan = await definition("worktree.verify").execute(
      { plan: "plan-missing", workflow: "workflow-synthetic", harness, mainBranch: "main" },
      context(cwd),
    );
    expect(unknownPlan).toMatchObject({ status: "refused", code: "worktree.l1.plan-not-found" });
    expect(unknownPlan.message).toContain("plan-missing");
    const missing = await definition("worktree.verify").execute(
      { planId: "plan-synthetic", workflow: "workflow-unregistered", harness },
      context(cwd),
    );
    expect(missing).toMatchObject({ status: "refused", code: "worktree.l1.workflow-not-found" });
    expect(missing.message).toContain("active execution authority graph");
  });

  test("derived scope uses the branch declared in the Assignment and preserves explicit conflicts", async () => {
    const cwd = tempRoot();
    const file = path.join(cwd, "assignment.md");
    writeFileSync(file, [
      "---",
      "execute_as: fullstack-dev",
      "delegation: forbidden",
      "task_category: logic",
      "task_budget: one round",
      "working_branch: main",
      "---",
      "",
      "## Assignment",
      "",
      "Body prose.",
    ].join("\n"));
    const derived = await definition("roles.dispatch").execute({ assignmentFile: file }, context(cwd));
    expect(derived).toMatchObject({ status: "refused", code: "dispatch.default-branch.protected" });
    const conflict = await definition("roles.dispatch").execute({ assignmentFile: file, branch: "feature/other" }, context(cwd));
    expect(conflict).toMatchObject({ status: "refused", code: "dispatch.branch.conflict" });
  });

  test("--control-clean refuses a control root with committable changes and passes a clean one", async () => {
    const dirty = tempRoot();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dirty });
    // why: the harness is process state, so ignoring it keeps only real work in the verdict.
    writeFileSync(path.join(dirty, ".gitignore"), ".mstar/\n");
    writeFileSync(path.join(dirty, "README.md"), "fixture\n");
    execFileSync("git", ["add", "-A"], { cwd: dirty });
    execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "initial"], { cwd: dirty });
    mkdirSync(path.join(dirty, ".mstar"), { recursive: true });
    const harness = path.join(dirty, ".mstar");
    const cleanRoot = await definition("worktree.verify").execute({ controlClean: true, harness }, context(dirty));
    expect(cleanRoot).toMatchObject({ status: "ok" });
    writeFileSync(path.join(dirty, "README.md"), "fixture edited\n");
    const refused = await definition("worktree.verify").execute({ controlClean: true, harness }, context(dirty));
    expect(refused).toMatchObject({ status: "refused", exitCode: 1, code: "worktree.main.tracked-changes" });
    expect(refused.message).toContain("README.md");
    const refusedDetails = (refused as { details?: { recovery?: string } }).details ?? {};
    expect(refusedDetails.recovery).toContain("checkout that carries the target branch");
    // invariant: a repository with no harness has no control-root contract, so the check skips.
    const plain = tempRoot();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: plain });
    writeFileSync(path.join(plain, "README.md"), "fixture\n");
    const skipped = await definition("worktree.verify").execute({ controlClean: true }, context(plain));
    expect(skipped).toMatchObject({ status: "ok" });
  });

  test("--control-clean judges the Git main worktree, so a linked checkout's tracked change does not fail it", async () => {
    const root = tempRoot();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
    writeFileSync(path.join(root, ".gitignore"), ".mstar/\n");
    writeFileSync(path.join(root, "README.md"), "fixture\n");
    execFileSync("git", ["add", "-A"], { cwd: root });
    execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "initial"], { cwd: root });
    mkdirSync(path.join(root, ".mstar"), { recursive: true });
    const linked = path.join(tempRoot(), "linked");
    execFileSync("git", ["worktree", "add", "-q", "-b", "feature/linked", linked], { cwd: root });
    // see skills/mstar-branch-worktree/SKILL.md § Engine check — `git status --porcelain` reads only the Git main worktree.
    writeFileSync(path.join(linked, "README.md"), "linked edit\n");
    const harness = path.join(root, ".mstar");
    expect(await definition("worktree.verify").execute({ controlClean: true, harness }, context(root))).toMatchObject({ status: "ok" });
    expect(await definition("worktree.verify").execute({ controlClean: true }, context(linked))).toMatchObject({ status: "ok" });
    writeFileSync(path.join(root, "README.md"), "main edit\n");
    expect(await definition("worktree.verify").execute({ controlClean: true, harness }, context(root))).toMatchObject({
      status: "refused",
      code: "worktree.main.tracked-changes",
    });
    expect(await definition("worktree.verify").execute({ controlClean: true }, context(linked))).toMatchObject({
      status: "refused",
      code: "worktree.main.tracked-changes",
    });
  });

  test("--control-clean refuses an invocation shared with the L1/L2 selectors", async () => {
    const cwd = tempRoot();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
    writeFileSync(path.join(cwd, ".gitignore"), ".mstar/\n");
    execFileSync("git", ["add", "-A"], { cwd });
    execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "initial"], { cwd });
    mkdirSync(path.join(cwd, ".mstar"), { recursive: true });
    // why: a clean control root must not turn the combination into a silent success.
    const withL2 = await definition("worktree.verify").execute({ controlClean: true, l2: true }, context(cwd));
    expect(withL2).toMatchObject({ status: "usage", exitCode: 2 });
    expect(withL2.message).toContain("--l2");
    expect(withL2.message).toContain("accepts one mode");
    const withTracks = await definition("worktree.verify").execute({ controlClean: true, tracks: [{ worktreePath: cwd, workingBranch: "main" }] }, context(cwd));
    expect(withTracks).toMatchObject({ status: "usage", exitCode: 2 });
    expect(withTracks.message).toContain("--tracks");
    const withEntry = await definition("worktree.verify").execute({ controlClean: true, entry: true }, context(cwd));
    expect(withEntry).toMatchObject({ status: "usage", exitCode: 2 });
    expect(withEntry.message).toContain("--entry");
  });
  test("--control-clean reads the fixed .mstar root and a named --harness anchor", async () => {
    // invariant: the fixed `.mstar` root declares a harness, so the check runs
    // instead of skipping; the retired `.agents/` candidate never does.
    const cwd = tempRoot();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
    writeFileSync(path.join(cwd, ".gitignore"), "state/\n.mstar/\n");
    mkdirSync(path.join(cwd, ".mstar"), { recursive: true });
    mkdirSync(path.join(cwd, ".agents", "specs"), { recursive: true });
    writeFileSync(path.join(cwd, ".agents", "specs", "spec.md"), "spec\n");
    execFileSync("git", ["add", "-A"], { cwd });
    execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "initial"], { cwd });
    writeFileSync(path.join(cwd, ".agents", "specs", "spec.md"), "spec edited\n");
    const fixed = await definition("worktree.verify").execute({ controlClean: true }, context(cwd));
    expect(fixed).toMatchObject({ status: "refused", exitCode: 1, code: "worktree.main.tracked-changes" });

    // invariant: a relative anchor resolves from the invocation workspace, and
    // the fixed root it names is the harness the chain resolves, so a dirty
    // checkout is refused rather than skipped.
    expect(await definition("worktree.verify").execute({ controlClean: true, harness: ".mstar" }, context(cwd))).toMatchObject({ status: "refused", code: "worktree.main.tracked-changes" });

    // invariant: an existing directory the chain does not resolve as a harness
    // is not one, so the check skips even on a dirty checkout - the path
    // existing is not a control-root contract.
    const plain = tempRoot();
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: plain });
    writeFileSync(path.join(plain, ".gitignore"), "state/\n");
    writeFileSync(path.join(plain, "README.md"), "fixture\n");
    execFileSync("git", ["add", "-A"], { cwd: plain });
    execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "initial"], { cwd: plain });
    mkdirSync(path.join(plain, "state", ".mstar"), { recursive: true });
    writeFileSync(path.join(plain, "README.md"), "fixture edited\n");
    expect(await definition("worktree.verify").execute({ controlClean: true, harness: "state/.mstar" }, context(plain))).toMatchObject({ status: "ok" });
  });
  test("roles validation reports a missing mapped reference dir without crashing", async () => {
    const skillsRoot = path.join(tempRoot(), "skills");
    const rolesDir = path.join(skillsRoot, "mstar-roles");
    mkdirSync(rolesDir, { recursive: true });
    mkdirSync(path.join(skillsRoot, "mstar-fixture"), { recursive: true });
    writeFileSync(
      path.join(skillsRoot, "mstar-fixture", "SKILL.md"),
      "---\nname: mstar-fixture\n---\n\n## Load Order\n\nRead `mstar-harness-core` first.\n",
    );

    const violations = violationsOf(
      await definition("roles.validate").execute({ rolesDir, skillsDir: skillsRoot }, context(skillsRoot)),
    );
    expect(violations.some(({ code }) => code === "roles.mapping.reference.missing")).toBe(true);
  });
  test("roles validation scans root-relative directories from a nested invocation and preserves absolute paths", async () => {
    const projectRoot = path.join(tempRoot(), "project");
    const invocationCwd = path.join(projectRoot, "packages", "nested");
    const skillsRoot = path.join(projectRoot, "skills");
    const rolesDir = path.join(skillsRoot, "mstar-roles");
    mkdirSync(invocationCwd, { recursive: true });
    mkdirSync(rolesDir, { recursive: true });
    mkdirSync(path.join(skillsRoot, "mstar-fixture"), { recursive: true });
    mkdirSync(path.join(invocationCwd, "skills", "mstar-wrong"), { recursive: true });
    writeFileSync(path.join(skillsRoot, "mstar-fixture", "SKILL.md"), "---\nname: mstar-fixture\n---\nFixture.\n");
    writeFileSync(path.join(invocationCwd, "skills", "mstar-wrong", "SKILL.md"), "---\nname: mstar-wrong\n---\nWrong tree.\n");

    const result = await definition("roles.validate").execute({
      rolesDir: path.resolve(projectRoot, "skills/mstar-roles"),
      skillsDir: path.resolve(projectRoot, "skills"),
    }, context(invocationCwd));

    const violations = violationsOf(result);
    expect(violations.some(({ code, message }) =>
      code === "roles.mapping.reference.missing" && message.includes(`under ${rolesDir}`),
    )).toBe(true);
    expect(violations.some(({ code, message }) =>
      code === "roles.loadorder.section.missing" && message.includes('"mstar-fixture"'),
    )).toBe(true);
    expect(violations.some(({ message }) => message.includes("mstar-wrong"))).toBe(false);
  });
  test("roles validation passes registered orche through lintLoadOrder", async () => {
    const skillsRoot = path.join(tempRoot(), "skills");
    const rolesDir = path.join(skillsRoot, "mstar-roles");
    mkdirSync(rolesDir, { recursive: true });
    mkdirSync(path.join(skillsRoot, "orche"), { recursive: true });
    mkdirSync(path.join(skillsRoot, "mstar-harness-core", "references"), { recursive: true });
    writeFileSync(
      path.join(skillsRoot, "mstar-harness-core", "references", "entry-inventory.md"),
      "# Entry inventory\n\n| Entry | Mode | View | Closure |\n|-------|------|------|---------|\n| `orche` skill (standalone pack) | `orchestration` | `none` | `pack` |\n",
    );
    const orche =
      "---\nname: orche\n---\n# Orche\n\n## Entry\n\n- Mode: `orchestration`; View: none.\n\n## Load Order\n\n" +
      "- Standalone task pack: stop and hand off to the lead entry on lifecycle or authorization needs.\n" +
      "- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n";
    const orcheFile = path.join(skillsRoot, "orche", "SKILL.md");
    writeFileSync(orcheFile, orche);
    const valid = violationsOf(
      await definition("roles.validate").execute(
        { rolesDir, skillsDir: skillsRoot, scope: "mapping" },
        context(skillsRoot),
      ),
    );
    expect(valid.some(({ code, message }) => code === "roles.loadorder.standalone.missing" && message.includes('"orche"'))).toBe(false);
    writeFileSync(orcheFile, orche.replace("Standalone task pack: ", ""));
    const missing = violationsOf(
      await definition("roles.validate").execute(
        { rolesDir, skillsDir: skillsRoot, scope: "mapping" },
        context(skillsRoot),
      ),
    );
    expect(missing.some(({ code, message }) => code === "roles.loadorder.standalone.missing" && message.includes('"orche"'))).toBe(true);
  });
  test("roles validation reports a shipped task-pack corpus violation and accepts a fixture without inventory", async () => {
    const root = tempRoot();
    const skillsRoot = path.join(root, "skills");
    const rolesDir = path.join(skillsRoot, "mstar-roles");
    mkdirSync(rolesDir, { recursive: true });
    mkdirSync(path.join(skillsRoot, "mstar-harness-core", "references"), { recursive: true });
    const inventoryFile = path.join(skillsRoot, "mstar-harness-core", "references", "entry-inventory.md");
    writeFileSync(
      inventoryFile,
      "# Entry inventory\n\n| Entry | Mode | View | Closure |\n|---|---|---|---|\n| `broken` skill (standalone pack) | `direct · read-only` | `none` | `pack` |\n",
    );
    const broken = violationsOf(
      await definition("roles.validate").execute({ rolesDir, skillsDir: skillsRoot, scope: "mapping" }, context(skillsRoot)),
    );
    expect(broken.some(({ code, message }) => code === "taskpack.inventory.stale" && message.includes('"broken skill"'))).toBe(true);
    rmSync(inventoryFile, { force: true });
    const isolated = violationsOf(
      await definition("roles.validate").execute({ rolesDir, skillsDir: skillsRoot, scope: "mapping" }, context(skillsRoot)),
    );
    expect(isolated.some(({ code }) => code.startsWith("taskpack."))).toBe(false);
  });
  test.skipIf(!existsSync(path.join(REPO_SKILLS, "mstar-roles", "SKILL.md")))("roles direct derives the repo-write fact from a writable mode for selection and the runner", async () => {
    const writable = await definition("roles.direct").execute(
      { skillsDir: REPO_SKILLS, role: "frontend-dev", mode: "writable" },
      context(REPO_SKILLS),
    );
    expect(writable.status).toBe("ok");
    if (writable.status !== "ok") return;
    const writableData = writable.data as { triggers: string[]; closure: Array<{ target: string }> };
    expect(writableData.triggers).toContain("repo-write");
    expect(writableData.closure.map((row) => row.target)).toContain("mstar-branch-worktree");

    const readOnly = await definition("roles.direct").execute(
      { skillsDir: REPO_SKILLS, role: "frontend-dev" },
      context(REPO_SKILLS),
    );
    expect(readOnly.status).toBe("ok");
    if (readOnly.status !== "ok") return;
    const readOnlyData = readOnly.data as { triggers: string[]; closure: Array<{ target: string }> };
    expect(readOnlyData.triggers).not.toContain("repo-write");
    expect(readOnlyData.closure.map((row) => row.target)).not.toContain("mstar-branch-worktree");
  });
});

describe("roles dispatch — delegation decision and review selection (D12/D13)", () => {
  type FixtureValue = string | string[] | undefined;
  function assignmentText(overrides: Record<string, FixtureValue> = {}): string {
    const base: Record<string, FixtureValue> = {
      execute_as: "fullstack-dev",
      delegation: "forbidden",
      task_category: "logic",
      working_branch: "feature/foo",
      task_budget: "S - one implementer round",
      ...overrides,
    };
    const lines = ["---"];
    for (const [key, value] of Object.entries(base)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        if (value.length === 0) lines.push(`${key}: []`);
        else {
          lines.push(`${key}:`);
          for (const item of value) lines.push(`- ${item}`);
        }
      } else {
        lines.push(`${key}: ${value}`);
      }
    }
    lines.push("---", "", "## Assignment", "");
    return lines.join("\n");
  }
  function writeAssignment(text: string): { cwd: string; file: string } {
    const cwd = tempRoot();
    const file = path.join(cwd, "assignment.md");
    writeFileSync(file, text);
    return { cwd, file };
  }
  let savedIdentity: string | undefined;
  beforeEach(() => {
    savedIdentity = process.env.MSTAR_SESSION_IDENTITY;
    delete process.env.MSTAR_SESSION_IDENTITY;
  });
  afterEach(() => {
    if (savedIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
    else process.env.MSTAR_SESSION_IDENTITY = savedIdentity;
  });
  async function validate(overrides: Record<string, FixtureValue> = {}) {
    const { cwd, file } = writeAssignment(assignmentText(overrides));
    return definition("roles.dispatch").execute({ assignmentFile: file }, context(cwd));
  }
  async function validateAs(identity: string | undefined, overrides: Record<string, FixtureValue> = {}) {
    if (identity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
    else process.env.MSTAR_SESSION_IDENTITY = identity;
    try {
      return await validate(overrides);
    } finally {
      delete process.env.MSTAR_SESSION_IDENTITY;
    }
  }

  test("F1-1 blank delegation_reason is refused with delegation.reason.missing", async () => {
    const result = await validate({ write_domain: "work", delegation_reason: '"  "' });
    expect(result).toMatchObject({ status: "refused", code: "delegation.reason.missing" });
    expect(violationsOf(result).map(({ code }) => code)).toContain("delegation.reason.missing");
  });

  test("F1-2 read-only role claiming a writable lead unit is refused", async () => {
    const result = await validate({
      execute_as: "verifier",
      write_domain: "work",
      delegation_reasons: ["facts-in-context"],
      delegation_reason: "facts already in context",
    });
    expect(result).toMatchObject({ status: "refused", code: "delegation.direct.not-allowed" });
  });

  test("F1-2 read-only role declaring a delegation decision over a branch form is refused", async () => {
    const result = await validate({
      execute_as: "verifier",
      delegation_reasons: ["facts-in-context"],
      delegation_reason: "facts already in context",
    });
    expect(result).toMatchObject({ status: "refused", code: "delegation.direct.not-allowed" });
  });

  test("F1-3 parallel writable unit requires verified isolation and returns the checked decision", async () => {
    const base = {
      write_domain: "work",
      working_branch: ["feature/a", "feature/b"],
      delegation_reasons: ["parallel-work"],
      delegation_reason: "two tracks write one package",
    };
    expect(await validate(base)).toMatchObject({ status: "refused", code: "delegation.isolation.missing" });
    const accepted = await validate({ ...base, delegation_isolated: "true" });
    expect(accepted.status).toBe("ok");
    if (accepted.status !== "ok") return;
    expect(accepted.data).toMatchObject({
      delegation: {
        unit: "assignment.md",
        execution: "child",
        reasons: ["parallel-work"],
        reason: "two tracks write one package",
      },
    });
  });

  test("F1-4 declaration-free Assignment leaves the envelope key set unchanged", async () => {
    const result = await validate();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toMatchObject({ ok: true, violations: [] });
    expect(result.data).not.toHaveProperty("delegation");
  });

  test("F1-4 read-only Assignment with a branch form and no delegation key keeps the baseline verdict", async () => {
    const result = await validate({ execute_as: "verifier", working_branch: "create feature/x" });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toMatchObject({ ok: true, violations: [] });
    expect(result.data).not.toHaveProperty("delegation");
  });

  test("F1-5 invalid delegation keys surface the dispatch refusal codes", async () => {
    const cases = [
      [{ delegation_reasons: ["facts-in-context", "parallel-work"], delegation_reason: "contradictory" }, "assignment.field.delegation-reasons-conflict"],
      [{ delegation_reasons: ["made-up"], delegation_reason: "reason" }, "assignment.field.delegation-reason-unknown"],
      [{ delegation_isolated: "yes", delegation_reason: "reason" }, "assignment.field.delegation-isolated-invalid"],
    ] as const;
    for (const [overrides, code] of cases) {
      expect(await validate(overrides)).toMatchObject({ status: "refused", code });
    }
  });

  test("F1-5 explicit empty delegation_reasons refuses with recovery", async () => {
    const empty = await validate({
      delegation_reasons: [],
      delegation_reason: "child owns this unit",
      delegation_isolated: "true",
      delegation_unit: "Task 4",
    });
    expect(empty).toMatchObject({ status: "refused", code: "assignment.field.delegation-reasons-empty" });
    const violations = violationsOf(empty) as { code: string; message: string; fix?: string }[];
    const refusal = violations.find((entry) => entry.code === "assignment.field.delegation-reasons-empty");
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

    const omitted = await validate({
      delegation_reasons: undefined,
      delegation_reason: undefined,
      delegation_isolated: undefined,
      delegation_unit: undefined,
    });
    expect(omitted.status).toBe("ok");
    if (omitted.status === "ok") expect(omitted.data).not.toHaveProperty("delegation");

    const valid = await validate({
      delegation_reasons: ["parallel-work"],
      delegation_reason: "two tracks write one package",
      delegation_isolated: "true",
      delegation_unit: "Task 4",
    });
    expect(valid.status).toBe("ok");
    if (valid.status === "ok") {
      expect(valid.data).toMatchObject({
        delegation: {
          unit: "Task 4",
          execution: "child",
          reasons: ["parallel-work"],
          reason: "two tracks write one package",
        },
      });
    }
  });

  test("unknown MSTAR_SESSION_IDENTITY surfaces dispatch.caller.unknown", async () => {
    const result = await validateAs("mystery-seat", { execute_as: "fullstack-dev" });
    expect(result).toMatchObject({ status: "refused", code: "dispatch.caller.unknown" });
    expect(violationsOf(result).map(({ code }) => code)).toContain("dispatch.caller.unknown");
  });

  test("orche caller may dispatch mgr", async () => {
    const result = await validateAs("orche", { execute_as: "mgr" });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.data).toMatchObject({ ok: true, violations: [] });
  });
});

async function runVerb(id: string, cwd: string, input: Record<string, unknown>, controlRoot: string | null = null) {
  const def = definition(id);
  return def.execute(def.input.parse(input), context(cwd, undefined, controlRoot));
}

describe("assignment files resolve through the ONE source resolver", () => {
  test("roles dispatch resolves the POINTED Assignment and refuses a pointer without a control root", async () => {
    const root = tempRoot();
    const harness = path.join(root, ".mstar");
    mkdirSync(path.join(harness, "assignments"), { recursive: true });
    const doc = path.join(harness, "assignments", "exec.md");
    writeFileSync(doc, `---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S - one round\nworking_branch: feature/foo\n---\n\n## Task\n\nImplement.\n`);
    const input = path.join(root, "input.md");
    writeFileSync(input, `Assignment file: ${doc}\n`);

    const envelope = await runVerb("roles.dispatch", root, { assignmentFile: input }, harness);
    expect(envelope.status).toBe("ok");

    const bare = await runVerb("roles.dispatch", root, { assignmentFile: input }, null);
    expect(bare.status).toBe("refused");
    expect(bare.code).toBe("dispatch.assignment.path");
  });
});

describe("roles dispatch run limits", () => {
  async function validateAssignment(lines: string[]) {
    const dir = tempRoot();
    const file = path.join(dir, "assignment.md");
    writeFileSync(file, lines.join("\n"));
    return definition("roles.dispatch").execute({ assignmentFile: file }, context(dir));
  }
  const REVIEW_ASSIGNMENT = [
    "---",
    "execute_as: code-reviewer",
    "delegation: forbidden",
    "task_category: audit",
    "working_branch: feature/foo",
    "budget: 12 file opens / 10 minutes",
    "return_shape: verdict and findings, empty findings when clean",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const IMPLEMENT_ASSIGNMENT = [
    "---",
    "execute_as: fullstack-dev",
    "delegation: forbidden",
    "task_category: logic",
    "working_branch: feature/foo",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const limitsOf = (value: unknown) =>
    ((value as { runLimits: { id: string; declared: boolean; owner: string; purpose: string; measurementSource: string; recovery: string; declaration: { field: string } }[] }).runLimits);

  test("a review Assignment projects the enforced review-seat limit with its recovery", async () => {
    const result = await validateAssignment(REVIEW_ASSIGNMENT);
    expect(result.status).toBe("ok");
    const limits = limitsOf(result.status === "ok" ? result.data : undefined);
    expect(limits.map(({ id, declared, declaration }) => ({ id, declared, field: declaration.field })))
      .toEqual([{ id: "review-seat-expansion", declared: true, field: "budget" }]);
    expect([limits[0]!.owner, limits[0]!.purpose, limits[0]!.measurementSource, limits[0]!.recovery].every((fact) => fact.trim() !== "")).toBe(true);
  });

  test("a refusal names the exact limit its missing declaration left undeclared", async () => {
    const result = await validateAssignment(IMPLEMENT_ASSIGNMENT);
    expect(result).toMatchObject({ status: "refused", code: "assignment.field.task-budget-missing" });
    const limits = limitsOf(result.details);
    expect(limits.map(({ id, declared, declaration }) => ({ id, declared, field: declaration.field })))
      .toEqual([{ id: "implement-round-capacity", declared: false, field: "task_budget" }]);
    expect(limits[0]!.recovery).not.toBe("");
  });

  test("a refused widened budget projects its declaration as unusable", async () => {
    const widened = REVIEW_ASSIGNMENT.map((line) => line === "budget: 12 file opens / 10 minutes" ? "budget: 20 file opens or 20 minutes" : line);
    const result = await validateAssignment(widened);
    expect(result).toMatchObject({ status: "refused", code: "assignment.field.budget-widens" });
    const limits = limitsOf(result.details);
    expect(limits.map(({ id, declared, declaration }) => ({ id, declared, field: declaration.field })))
      .toEqual([{ id: "review-seat-expansion", declared: false, field: "budget" }]);
  });
});

describe("roles dispatch delegation authorization", () => {
  async function runDispatch(lines: string[], sessionIdentity: string | undefined) {
    const dir = tempRoot();
    const file = path.join(dir, "assignment.md");
    writeFileSync(file, lines.join("\n"));
    const previous = process.env.MSTAR_SESSION_IDENTITY;
    if (sessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
    else process.env.MSTAR_SESSION_IDENTITY = sessionIdentity;
    try {
      return await definition("roles.dispatch").execute({ assignmentFile: file }, context(dir));
    } finally {
      if (previous === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
      else process.env.MSTAR_SESSION_IDENTITY = previous;
    }
  }

  const MGR_ALLOWED = [
    "---",
    "execute_as: mgr",
    "delegation: allowed",
    "task_category: coordination",
    "task_budget: S - single coordination round",
    "working_branch: feature/foo",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const MGR_DEFAULT = MGR_ALLOWED.filter((line) => line !== "delegation: allowed");
  const PM_DEFAULT = MGR_DEFAULT.map((line) => line === "execute_as: mgr" ? "execute_as: pm" : line);
  const LEAF_DEFAULT = [
    "---",
    "execute_as: fullstack-dev",
    "task_category: logic",
    "task_budget: S - one implementer round",
    "working_branch: feature/foo",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const violationCodes = (result: CommandEnvelope): string[] => {
    const violations = result.status === "refused" ? result.details?.violations : undefined;
    if (!Array.isArray(violations)) return [];
    return violations.flatMap((violation) =>
      typeof violation === "object" && violation !== null && "code" in violation && typeof violation.code === "string"
        ? [violation.code]
        : []);
  };

  test("mgr with delegation: allowed requires an orche or pm+orche session identity", async () => {
    for (const caller of ["orche", "pm+orche", "@ pm + orche"]) {
      expect((await runDispatch(MGR_ALLOWED, caller)).status, caller).toBe("ok");
    }
    const refused = await runDispatch(MGR_ALLOWED, undefined);
    expect(refused).toMatchObject({ status: "refused", code: "assignment.field.delegation" });
    if (refused.status !== "refused") throw new Error("expected refused envelope");
    const violations = (refused.details as { violations: { code: string; fix?: string }[] }).violations;
    const delegationViolation = violations.find((v) => v.code === "assignment.field.delegation");
    expect(delegationViolation?.fix).toContain("MSTAR_SESSION_IDENTITY=orche");
    expect(delegationViolation?.fix).toContain("MSTAR_SESSION_IDENTITY=pm+orche");
    expect(delegationViolation?.fix).not.toContain("leaf roles");
  });

  test("derivedDefaults.delegation matches validateAssignmentFields authorization", async () => {
    const orcheMgr = await runDispatch(MGR_DEFAULT, "orche");
    expect(orcheMgr.status).toBe("ok");
    expect(orcheMgr.status === "ok" ? orcheMgr.data : undefined).toMatchObject({ derivedDefaults: { delegation: "allowed" } });

    const pmOrcheMgr = await runDispatch(MGR_DEFAULT, "pm+orche");
    expect(pmOrcheMgr.status).toBe("ok");
    expect(pmOrcheMgr.status === "ok" ? pmOrcheMgr.data : undefined).toMatchObject({ derivedDefaults: { delegation: "allowed" } });

    const unsetMgr = await runDispatch(MGR_DEFAULT, undefined);
    expect(unsetMgr).toMatchObject({ status: "refused", code: "dispatch.target.mgr-unauthorized" });
    expect(violationCodes(unsetMgr)).toContain("dispatch.target.mgr-unauthorized");

    const orchePm = await runDispatch(PM_DEFAULT, "orche");
    expect(orchePm).toMatchObject({ status: "refused", code: "dispatch.target.invalid" });
    expect(violationCodes(orchePm)).toContain("dispatch.target.invalid");

    const orcheLeaf = await runDispatch(LEAF_DEFAULT, "orche");
    expect(orcheLeaf.status).toBe("ok");
    expect(orcheLeaf.status === "ok" ? orcheLeaf.data : undefined).toMatchObject({ derivedDefaults: { delegation: "forbidden" } });

    const unsetLeaf = await runDispatch(LEAF_DEFAULT, undefined);
    expect(unsetLeaf.status).toBe("ok");
    expect(unsetLeaf.status === "ok" ? unsetLeaf.data : undefined).toMatchObject({ derivedDefaults: { delegation: "forbidden" } });
  });
});

describe("validation family navigation", () => {
  test("every validation outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions()
      .filter((definition) => ["roles.dispatch", "worktree.verify", "lint", "roles.validate", "roles.direct"].includes(definition.id))
      .map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});
