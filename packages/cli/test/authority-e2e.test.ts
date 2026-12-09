/**
 * Authority E2E — the CLI half of the disposable-execution proof.
 *
 * One isolated temporary HOME owns a seeded repository: tracked knowledge, spec
 * and ADR documents under the declared roots, a `.mstarc` repository identity,
 * one project, one milestone, one captured issue and a valid planboard pointer.
 * A report-only workflow is driven to `completed` through the real CLI verbs and
 * then discarded through `mstar workflow discard`, which is refused while the
 * header is still running. Issue, milestone and document reads must be identical
 * before and after that delete.
 *
 * The same repository is then cloned under the same HOME: the clone creates
 * `<clone>/.mstar`, adopts the published collaboration authority with
 * `store collaboration adopt`, runs `harness scaffold`, then `store init`. It
 * reads the same documents (Git), issue and milestone (collaboration lane) with
 * no execution store present at all, and the execution store `store init`
 * creates carries fresh identifiers with no workflow history — nothing was
 * restored from an execution backup.
 *
 * Run with `bun test packages/cli/test/authority-e2e.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, expect, test } from "bun:test";
import { getDocument, listDocuments, serializeExecutionValue } from "@mstar-harness/engine/kernel";
import { readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";
import { runCli, type RunResult } from "./harness";

const PROJECT_ID = "p-authority";
const MILESTONE_NAME = "Recovered milestone";
const ISSUE_TITLE = "Reclone finding";
const WORKFLOW_ID = "wf-authority";
const PLAN_ID = "plan-authority";
const COORDINATOR_ID = "coord-authority";
const WORKING_BRANCH = "feature/authority-fixture";
const COMPLETION_POLICY = `acceptance report at plans/${PLAN_ID}/report.md`;
const SEEDED_DOCUMENTS = [
  {
    rootKind: "knowledge",
    path: ".agents/knowledge/reclone-recovery.md",
    title: "Reclone recovery",
    body: "# Reclone recovery\n\nA committed document outlives its checkout.\n",
    fragment: "outlives its checkout",
  },
  {
    rootKind: "specs",
    path: ".agents/specs/authority-lanes.md",
    title: "Authority lanes",
    body: "# Authority lanes\n\nGit is document authority.\n",
    fragment: "Git is document authority",
  },
  {
    rootKind: "adr",
    path: ".agents/adr/disposable-execution.md",
    title: "Decision",
    body: "# Decision\n\nExecution is disposable after promotion.\n",
    fragment: "disposable after promotion",
  },
] as const;
const DOCUMENT_ROOT_KINDS = ["knowledge", "specs", "adr"] as const;

const scratchRoots: string[] = [];

afterAll(() => {
  for (const root of scratchRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/**
 * The isolated channels every child (CLI and Git) inherits from this fixture.
 * see packages/cli/test/harness.ts
 */
function childEnvironment(home: string): Record<string, string> {
  return {
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: devNull,
    GIT_TERMINAL_PROMPT: "0",
  };
}

/**
 * Pin this process to the fixture HOME and an empty Git configuration, so the
 * in-process document read resolves the same scope as the CLI children and the
 * fixture never reads the operator's global Git config. Returns the restore.
 * see docs/specs/architecture/collaboration-authority.md
 */
function pinFixtureEnvironment(home: string): () => void {
  const saved: Array<[string, string | undefined]> = [];
  const record = (key: string): void => {
    saved.push([key, process.env[key]]);
    delete process.env[key];
  };
  for (const key of Object.keys(process.env)) {
    if (key.startsWith("GIT_") || key === "HOME") record(key);
  }
  for (const key of ["HOME", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", "GIT_TERMINAL_PROMPT"]) {
    if (!saved.some(([savedKey]) => savedKey === key)) record(key);
  }
  Object.assign(process.env, childEnvironment(home));
  return () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

type CommandEnvelope = Readonly<{
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  exitCode: number;
  message?: string;
  data?: unknown;
}>;

function envelope(result: RunResult): CommandEnvelope {
  try {
    return JSON.parse(result.stdout) as CommandEnvelope;
  } catch {
    throw new Error(`expected a JSON envelope, got ${JSON.stringify(result.stdout)} (stderr: ${result.stderr})`);
  }
}

function dataOf(result: RunResult): Record<string, unknown> {
  const { data } = envelope(result);
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`expected a data object, got ${result.stdout}`);
  }
  return data as Record<string, unknown>;
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}

function writeJson(path: string, value: unknown): void {
  writeText(path, `${JSON.stringify(value, null, 2)}\n`);
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * The long-term reads the whole fixture compares: Git documents plus the two
 * collaboration views.
 * see docs/specs/architecture/document-corpus.md
 */
type LongTermReads = Readonly<{
  documents: Array<{ rootKind: string; path: string; commit: string | null; title: string }>;
  details: Array<{ rootKind: string; path: string; title: string; commit: string | null }>;
  issue: Array<{ id: string; title: string; disposition: string; revision: number; milestoneId: string | null }>;
  milestone: Array<{ name: string; status: string; ordinal: number; effortSessions: number | null }>;
}>;

function longTermReads(home: string, checkout: string): LongTermReads {
  const harness = join(checkout, ".mstar");
  const context = { harnessDir: harness, checkoutRoot: checkout };
  const env = childEnvironment(home);
  const issues = dataOf(
    runCli(["issue", "list", "--project", PROJECT_ID, "--harness", harness], { cwd: checkout, env, timeout: 60_000 }),
  ).items as Array<Record<string, unknown>>;
  const milestones = dataOf(
    runCli(["milestone", "list", "--project", PROJECT_ID, "--harness", harness], { cwd: checkout, env, timeout: 60_000 }),
  ).data as { milestones: Array<Record<string, unknown>> };
  return {
    documents: listDocuments(context, { rootKinds: [...DOCUMENT_ROOT_KINDS] }).map(({ rootKind, path, commit, title }) => ({
      rootKind,
      path,
      commit,
      title,
    })),
    // Each seeded document is read through the public detail contract, so the
    // snapshot carries its parsed title and body rather than only a listing row.
    // see packages/engine/src/kernel/documents.ts
    details: SEEDED_DOCUMENTS.map(({ rootKind, path, title, fragment }) => {
      const detail = getDocument(context, { rootKind, path });
      expect(detail.title).toBe(title);
      expect(detail.body).toContain(fragment);
      return { rootKind, path, title: detail.title, commit: detail.commit };
    }),
    issue: issues.map(({ id, title, disposition, revision, milestoneId }) => ({
      id: String(id),
      title: String(title),
      disposition: String(disposition),
      revision: Number(revision),
      milestoneId: milestoneId === null ? null : String(milestoneId),
    })),
    milestone: milestones.milestones.map(({ name, status, ordinal, effortSessions }) => ({
      name: String(name),
      status: String(status),
      ordinal: Number(ordinal),
      effortSessions: effortSessions === null ? null : Number(effortSessions),
    })),
  };
}

test(
  "a same-repository clone recovers documents, issue and milestone after the promoted terminal workflow is discarded",
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-authority-e2e-")));
    scratchRoots.push(root);
    const home = join(root, "home");
    mkdirSync(home);
    const restoreEnvironment = pinFixtureEnvironment(home);
    const env = childEnvironment(home);
    const seed = join(root, "seed");
    const seedHarness = join(seed, ".mstar");
    const clone = join(root, "clone");
    const cloneHarness = join(clone, ".mstar");
    const cli = (args: string[], options: { cwd?: string; identity?: string } = {}): RunResult =>
      runCli(args, {
        cwd: options.cwd ?? seed,
        env: options.identity === undefined ? env : { ...env, MSTAR_EXECUTION_IDENTITY: options.identity },
        timeout: 60_000,
      });

    try {
      // Seed: one tracked repository identity and the three document roots.
      // see docs/specs/architecture/collaboration-authority.md
      mkdirSync(seed, { recursive: true });
      git(seed, "init", "-q", "-b", "main");
      git(seed, "config", "user.name", "Authority Fixture");
      git(seed, "config", "user.email", "authority-fixture@example.test");
      writeText(join(seed, ".mstarc"), "[collaboration]\nmode=local\nrepo_id=authority-e2e-fixture\n");
      for (const document of SEEDED_DOCUMENTS) writeText(join(seed, document.path), document.body);
      git(seed, "add", "-A");
      git(seed, "commit", "-q", "-m", "seed the tracked corpus and repository identity");
      expect(cli(["harness", "scaffold", seed]).exitCode).toBe(0);
      git(seed, "add", "-A");
      git(seed, "commit", "-q", "-m", "record the harness scaffold");
      const seededCommit = git(seed, "rev-parse", "HEAD");

      // Seed: the execution store, the collaboration authority and the records.
      // see packages/commands/src/families/store.ts
      const initialized = dataOf(cli(["store", "init", "--harness", seedHarness]));
      const seedStoreId = String(initialized.storeId);
      const laneStoreId = String((initialized.collaboration as Record<string, unknown>).storeId);
      const project = dataOf(
        cli([
          "project", "register", "--project", PROJECT_ID, "--title", "Authority fixture",
          "--operation", "authority-project", "--expect-store", "0", "--harness", seedHarness,
        ]),
      );
      dataOf(
        cli([
          "milestone", "add", "--project", PROJECT_ID, "--name", MILESTONE_NAME, "--ordinal", "0",
          "--effort-sessions", "2", "--expect-store", String(project.storeRevision),
          "--operation", "authority-milestone", "--harness", seedHarness,
        ]),
      );
      writeJson(join(root, "issue.json"), {
        projectId: PROJECT_ID,
        title: ISSUE_TITLE,
        kind: "bug",
        severity: "high",
        impact: "the record outlives the checkout",
        acceptance: "a replacement checkout reads it",
        sourceIdentity: "review/authority-fixture",
        rootCauseKey: "root-authority-fixture",
        acceptanceKey: "accept-authority-fixture",
        occurrenceKey: "occurrence-authority-fixture",
        sourceKind: "test",
        location: "packages/cli/test/authority-e2e.test.ts",
        observedBehavior: "the seed checkout wrote it",
        evidence: ["reclone"],
        discoveredAt: "2026-12-04T00:00:00.000Z",
      });
      expect(
        cli(["issue", "add", "--file", join(root, "issue.json"), "--actor", "project-manager", "--operation-id", "authority-issue", "--harness", seedHarness]).exitCode,
      ).toBe(0);

      // The seeded records exist under their own names before any read becomes a
      // baseline: the milestone by name and the issue by title, never by position.
      // see packages/engine/src/kernel/collaboration-store.ts
      const seededReads = longTermReads(home, seed);
      expect(seededReads.milestone).toEqual([
        { name: MILESTONE_NAME, status: "planned", ordinal: 0, effortSessions: 2 },
      ]);
      const capturedIssue = seededReads.issue.find(({ title }) => title === ISSUE_TITLE);
      if (capturedIssue === undefined) throw new Error(`the seeded issue '${ISSUE_TITLE}' is not listed`);
      expect(capturedIssue).toMatchObject({ disposition: "open", revision: 1, milestoneId: null });

      // A valid planboard pointer: the captured issue, no finding.
      // see packages/engine/src/application/planboard.ts
      writeText(
        join(seedHarness, "planboard.md"),
        `review_after: 2026-12-31\n\n## Captured\n\n- ${capturedIssue.id} \u2014 the fixture pointer\n\n## Candidates\n`,
      );
      const planboard = dataOf(cli(["planboard", "check", "--harness", seedHarness]));
      expect(planboard.findings).toEqual([]);
      expect(planboard.captured).toEqual([{ line: 5, issueId: capturedIssue.id, reason: "the fixture pointer" }]);

      // A report-only workflow closed through the real verbs, then discarded.
      // see packages/engine/src/domains/workflow/workflow.ts
      git(seed, "worktree", "add", "-q", "-b", WORKING_BRANCH, join(seed, "wt-feature"));
      const worktree = join(seed, "wt-feature");
      writeText(join(worktree, "slice.txt"), "slice\n");
      git(worktree, "add", "slice.txt");
      git(worktree, "-c", "user.name=Authority Fixture", "-c", "user.email=authority-fixture@example.test", "commit", "-q", "-m", "feat: slice");
      const baseSha = git(seed, "rev-parse", "HEAD");
      const sourceSha = git(worktree, "rev-parse", "HEAD");
      writeText(
        join(seedHarness, "plans", `${PLAN_ID}.md`),
        planFrontMatter(PLAN_ID, "# Authority fixture plan\n", {
          title: "Authority fixture plan",
          working_branch: WORKING_BRANCH,
          delivery_kind: "verification/report-only",
        }),
      );
      const qcReport = join(seedHarness, "sdd", PLAN_ID, "review", "qc1.md");
      const qcConsolidated = join(seedHarness, "sdd", PLAN_ID, "review", "qc.md");
      const acceptanceReport = join(seedHarness, "sdd", PLAN_ID, "acceptance.md");
      writeText(qcReport, "# QC 1\ndecision: Approve\n");
      writeText(qcConsolidated, "# QC consolidated\ndecision: Approve\n");
      writeText(acceptanceReport, "# PM acceptance\nverdict: pass\n");

      const identity = serializeExecutionValue({ source: "local", sessionId: COORDINATOR_ID, workflowId: WORKFLOW_ID, role: "coordinator" });
      const rootToken = (await readExecutionAuthority({ harnessDir: seedHarness })).token;
      expect(
        cli(
          [
            "workflow", "register", "--workflow", WORKFLOW_ID, "--plan-id", PLAN_ID,
            "--plan-title", "Authority fixture plan", "--plan-file", `plans/${PLAN_ID}.md`,
            "--delivery-kind", "verification/report-only", "--completion-policy", COMPLETION_POLICY,
            "--expect", rootToken, "--operation", "authority-register", "--harness", seedHarness,
          ],
          { identity },
        ).exitCode,
      ).toBe(0);
      const bound = await readExecutionAuthority({ harnessDir: seedHarness }, { workflowId: WORKFLOW_ID });
      if (!("workflows" in bound.data)) throw new Error("the workflow read did not return the register");
      const workflowToken = bound.data.workflows.find((entry) => entry.state.id === WORKFLOW_ID)?.workflowToken;
      expect(typeof workflowToken).toBe("string");
      expect(
        cli(
          [
            "plan", "bind", "--workflow", WORKFLOW_ID, "--expect", String(workflowToken), "--operation", "authority-bind", "--harness", seedHarness,
          ],
          { identity },
        ).exitCode,
      ).toBe(0);
      expect(
        cli(
          [
            "plan", "prepare", "--plan", PLAN_ID, "--worktree-path", worktree,
            "--working-branch", WORKING_BRANCH, "--acceptance-gate", "pm-acceptance",
            "--findings-cleanup", "allow-residual", "--harness", seedHarness,
          ],
          { identity },
        ).exitCode,
      ).toBe(0);
      for (const status of ["InProgress", "InReview"]) {
        writeJson(join(root, `progress-${status}.json`), { status, summary: `${status} for the authority fixture`, evidence_paths: [qcReport] });
        expect(
          cli(["plan", "progress", "--plan", PLAN_ID, "--file", join(root, `progress-${status}.json`), "--harness", seedHarness], { identity }).exitCode,
        ).toBe(0);
      }
      writeJson(join(root, "completion.json"), {
        source_sha: sourceSha,
        review_base: baseSha,
        review_head: sourceSha,
        qc: { decision: "Approve", reports: [qcReport], consolidated: qcConsolidated },
        acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptanceReport },
      });

      const before = longTermReads(home, seed);
      // Every tracked document is discovered at the seeded commit, with no
      // registration step; the three seeded files are among them.
      // see docs/specs/architecture/document-corpus.md
      expect(before.documents.every(({ commit }) => commit === seededCommit)).toBe(true);
      expect(before.documents).toEqual(
        expect.arrayContaining(
          SEEDED_DOCUMENTS.map(({ rootKind, path }) => expect.objectContaining({ rootKind, path })),
        ),
      );
      // The detail contract reads the same three documents at that commit.
      // see packages/engine/src/kernel/documents.ts
      expect(before.details).toEqual(
        SEEDED_DOCUMENTS.map(({ rootKind, path, title }) => ({ rootKind, path, title, commit: seededCommit })),
      );

      // Discard is refused before the promotion a close proves.
      // see packages/engine/src/domains/workflow/execution-discard.ts
      const early = cli(["workflow", "discard", "--workflow", WORKFLOW_ID, "--reason", "before promotion", "--operation", "authority-discard-early", "--harness", seedHarness], { identity });
      expect(envelope(early)).toMatchObject({ status: "refused", code: "workflow.discard-not-terminal" });

      expect(cli(["plan", "complete", "--plan", PLAN_ID, "--file", join(root, "completion.json"), "--harness", seedHarness], { identity }).exitCode).toBe(0);
      expect(cli(["status", "workflow-close", "--workflow", WORKFLOW_ID, "--harness", seedHarness, "--reason", "delivery complete"], { identity }).exitCode).toBe(0);
      const closed = dataOf(cli(["status", "validate"], { cwd: seed }));
      expect(closed.workflows).toEqual([]);
      expect(closed.authority).toMatchObject({ terminalUnregistered: [expect.objectContaining({ id: WORKFLOW_ID, status: "completed" })] });

      const discarded = dataOf(cli(["workflow", "discard", "--workflow", WORKFLOW_ID, "--reason", "post-promotion cleanup", "--operation", "authority-discard", "--harness", seedHarness], { identity }));
      expect(discarded).toMatchObject({
        replayed: false,
        data: { workflowId: WORKFLOW_ID, status: "completed", discarded: { plans: 1, sessions: 1, inputs: 1 } },
      });
      const afterDiscard = dataOf(cli(["status", "validate"], { cwd: seed }));
      expect(afterDiscard.workflows).toEqual([]);
      expect((afterDiscard.authority as Record<string, unknown>).terminalUnregistered).toBeUndefined();

      // The delete changed no long-term authority read.
      // see packages/engine/src/domains/workflow/execution-discard.ts
      expect(longTermReads(home, seed)).toEqual(before);

      // A same-repository clone under the same isolated HOME.
      // see docs/specs/architecture/collaboration-authority.md
      git(root, "clone", "-q", "--no-hardlinks", seed, clone);
      // A local-path origin is not a portable repository identity; the tracked
      // `.mstarc` repo_id is what names this repository for both checkouts.
      // see packages/engine/src/kernel/collaboration-identity.ts
      git(clone, "remote", "remove", "origin");
      mkdirSync(cloneHarness, { recursive: true });
      expect(existsSync(join(cloneHarness, "store.db"))).toBe(false);

      const adoption = dataOf(cli(["store", "collaboration", "adopt", "--harness", cloneHarness, "--expect-store", laneStoreId], { cwd: clone }));
      expect(adoption).toMatchObject({ adopted: true, authority: { storeId: laneStoreId, state: "active" } });

      // With no execution store at all, the clone reads Git documents and the
      // collaboration lane: nothing here could have come from execution state.
      // see docs/specs/architecture/store-authority.md
      expect(longTermReads(home, clone)).toEqual(before);

      expect(cli(["harness", "scaffold", clone], { cwd: clone }).exitCode).toBe(0);
      const cloneInitialized = dataOf(cli(["store", "init", "--harness", cloneHarness], { cwd: clone }));
      expect(cloneInitialized).toMatchObject({ epoch: 1, authorityState: "active" });
      expect(cloneInitialized.storeId).not.toBe(seedStoreId);
      expect((cloneInitialized.collaboration as Record<string, unknown>).storeId).toBe(laneStoreId);

      const cloneStatus = dataOf(cli(["status", "validate"], { cwd: clone }));
      expect(cloneStatus.workflows).toEqual([]);
      expect((cloneStatus.authority as Record<string, unknown>).terminalUnregistered).toBeUndefined();
      expect(longTermReads(home, clone)).toEqual(before);

      // The fresh execution store was created, not restored: distinct store id,
      // epoch 1, no workflow history, and the clone already answered every read
      // while its harness held no execution store at all.
      // see packages/commands/src/families/store.ts
    } finally {
      restoreEnvironment();
    }
  },
  240_000,
);
