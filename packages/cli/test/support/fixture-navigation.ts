/**
 * fixture-navigation.test-support.ts — the shared CLI fixture seam for the
 * navigation, gate-registry and refusal-recovery suites.
 *
 * Test-only module: it spawns the built CLI against a disposable fixture store
 * and never touches this checkout's store.
 * see packages/cli/test/harness.ts — the production CLI suites' spawn seam this
 * fixture path mirrors. Extracted from
 * `discovery-walkthrough.test.ts` unchanged, so every consumer drives the same
 * store, identity, token and hole-filling conventions instead of a second copy.
 * `node`/`bun` builtins only, no production imports.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeFixtureRepoId } from "../harness";
// see docs/specs/architecture/agent-navigation.md — The one shared plan renderer is a plain .mjs used by the bun-test suites; this
// module is inside the CLI's tsc project, which types no test support.
// @ts-expect-error -- untyped .mjs test support, resolved at runtime by bun.
import { planFrontMatter } from "./plan-frontmatter.mjs";

export const CLI_ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "index.ts");

export type CliResult = { status: number; stdout: string; stderr: string };

/** see packages/cli/test/harness.ts (cliEnv): the ambient identity channels are
 * scrubbed, so a case that wants a caller pins `hostSession` instead. */
export function runCli(args: readonly string[], cwd: string, hostSession?: string): CliResult {
  const env = { ...process.env };
  delete env.MSTAR_HARNESS_DIR;
  delete env.MSTAR_CONTROL_ROOT;
  delete env.MSTAR_EXECUTION_IDENTITY;
  delete env.DSH_SESSION_ID;
  delete env.SDD_DIR;
  delete env.MSTAR_LEAF_SEAT;
  delete env.DSH_MSTAR_LEAF_SEAT;
  delete env.MSTAR_HOST_SESSION_ID;
  if (hostSession !== undefined) env.MSTAR_HOST_SESSION_ID = hostSession;
  try {
    const stdout = execFileSync(process.execPath, [CLI_ENTRY, ...args], {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

export type Envelope = {
  status: string;
  code: string;
  message: string;
  details?: Record<string, unknown>;
  data: Record<string, unknown>;
  next?: string[][];
};

export function envelope(stdout: string): Envelope {
  return JSON.parse(stdout);
}

export type Fixture = { root: string; scratch: string; harness: string; planFile: string; workflowId: string; planId?: string };

/** A throwaway Git checkout with its own ACTIVE store and one registerable plan document. */
export function fixtureStore(prefix: string, workflowId = "p-walk"): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  const scratch = mkdtempSync(path.join(tmpdir(), `${prefix}scratch-`));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  writeFixtureRepoId(root);
  const harness = path.join(root, ".mstar");
  mkdirSync(path.join(harness, "plans"), { recursive: true });
  const planFile = path.join(harness, "plans", `${workflowId}.md`);
  writeFileSync(planFile, planFrontMatter(workflowId, "# Walk plan\n\nbody\n"));
  const initialized = envelope(runCli(["store", "init", "--harness", harness], scratch).stdout);
  if (initialized.status !== "ok") throw new Error(`fixture store init refused: ${initialized.code}`);
  return { root, scratch, harness, planFile, workflowId };
}

export function cleanupFixture(fixture: Fixture): void {
  rmSync(fixture.scratch, { recursive: true, force: true });
  rmSync(fixture.root, { recursive: true, force: true });
}

export function registerFixtureWorkflow(fixture: Fixture, session: string, operation = `op-register-${fixture.workflowId}`): Envelope {
  const registered = envelope(
    runCli([
      "plan", "run",
      "--plan-file", fixture.planFile,
      "--branch-work", "feature/walk",
      "--branch-base", "main",
      "--branch-target", "main",
      "--session-id", session,
      "--operation", operation,
      "--harness", fixture.harness,
    ], fixture.root).stdout,
  );
  if (registered.status !== "ok") throw new Error(`fixture registration refused: ${registered.code}`);
  return registered;
}

export function sessionRef(registered: Envelope): string {
  const binding = registered.data.binding as { data?: unknown } | undefined;
  return "exec-session-v1:" + Buffer.from(JSON.stringify(binding?.data), "utf8").toString("base64url");
}

export interface Tokens {
  root: string;
  workflow: string;
  plan: string;
}

/** see packages/commands/src/families/status.ts (status.validate): the root token
 * and each workflow token are published at data.token and data.workflows[].token,
 * each plan token at data.authority.workflows[].planTokens[<planId>]. */
export function readTokens(fixture: Fixture): Tokens {
  const read = envelope(runCli(["status", "validate"], fixture.root).stdout);
  if (read.status !== "ok") throw new Error(`fixture status read refused: ${read.code}`);
  const workflows = read.data.workflows as Array<{ id: string; token: string }>;
  const workflow = workflows.find((entry) => entry.id === fixture.workflowId)?.token;
  const authority = read.data.authority as { workflows: Array<{ planTokens: Record<string, string> }> };
  const plan = authority.workflows[0]?.planTokens[fixture.workflowId];
  if (workflow === undefined || plan === undefined) throw new Error("the fixture store published no workflow/plan token");
  return { root: read.data.token as string, workflow, plan };
}

/** see docs/specs/architecture/agent-navigation.md — The placeholders every published command in this plan uses, plus one written attestation. */
/**
 * One recovery is a CHAIN of argv: the manifest an `--out` step writes is the one a
 * later `--manifest` step applies. `memo` carries those resolved paths across the
 * chain, so a caller executing argv one at a time keeps them consistent.
 */
export function fillHoles(
  argv: readonly string[],
  fixture: Fixture,
  extra: Record<string, string> = {},
  memo?: Map<string, string>,
): string[] {
  const attestation = path.join(fixture.root, "recovery-attestation.json");
  writeFileSync(attestation, JSON.stringify({
    version: 1,
    attestedAt: "2026-12-01T00:00:00Z",
    operator: { actor: "fixture-operator", authorizationRef: "op-walk-recovery" },
    consumers: [],
    stoppedSessions: [{ sessionId: "walk-holder", host: "local", state: "stopped" }],
  }));
  const jsonFile = (name: string, value: unknown): string => {
    const file = path.join(fixture.scratch, name);
    writeFileSync(file, JSON.stringify(value));
    return file;
  };
  const progress = JSON.stringify({ status: "InProgress", summary: "walkthrough", evidence_paths: [] });
  const outDir = path.join(fixture.scratch, "recovery-out");
  mkdirSync(outDir, { recursive: true });
  const textFile = (name: string, text: string): string => {
    const file = path.join(fixture.scratch, name);
    writeFileSync(file, text);
    return file;
  };
  const qcReport = textFile("recovery-qc-report.md", "---\nreport_kind: qc\nreviewer: qc-specialist\nreviewer_index: 0\nplan_id: " + fixture.workflowId + "\nverdict: Approve\ngenerated_at: 2026-09-14\n---\n\n**Verdict**: Approve\n");
  const qcConsolidated = textFile("recovery-qc-consolidated.md", "# Consolidated QC\n\n**Verdict**: Approve\n");
  const acceptanceReport = textFile("recovery-acceptance.md", "# PM Acceptance\n\nDecision: pass\n");
  const evidenceFile = jsonFile("recovery-evidence.json", {
    reason: "walkthrough", references: ["walkthrough"], alignmentRef: "pm-acceptance",
    qc: { decision: "Approve", reports: [qcReport], consolidated: qcConsolidated },
    acceptance: { gate: "pm-acceptance", decision: "pass", report: acceptanceReport },
  });
  let gitHead = "0".repeat(40);
  try {
    gitHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fixture.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    try {
      execFileSync("git", ["-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "commit", "-q", "--allow-empty", "-m", "fixture base"], { cwd: fixture.root, stdio: "ignore" });
      gitHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fixture.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { /* see docs/specs/architecture/agent-navigation.md — no git fact available */ }
  }
  const deliveryLayerRef = `iteration-stack/${fixture.workflowId}/s01`;
  const replacementLayerRef = `iteration-stack/${fixture.workflowId}/s02`;
  if (argv.includes("<ref>")) {
    try { execFileSync("git", ["update-ref", `refs/heads/${replacementLayerRef}`, gitHead], { cwd: fixture.root, stdio: "ignore" }); } catch { /* see docs/specs/architecture/agent-navigation.md — the fixture head remains the ref fact */ }
  }
  let absoluteManifest = jsonFile("recovery-manifest.json", {});
  if (argv.includes("<absolute-manifest.json>")) {
    // see docs/specs/architecture/collaboration-authority.md — this build's reviewed-migration recovery takes a reviewed manifest; discovery preview is retired.
    absoluteManifest = jsonFile("recovery-migration-manifest.json", {
      version: 1,
      controlRoot: fixture.harness,
      sources: [],
      sourceSetDigest: "",
      mappings: [],
      unresolved: [],
      vocabulary: {
        lifecycle: { open: "open", resolved: "resolved", waived: "waived", "wont-fix": "waived", superseded: "superseded", duplicate: "duplicate" },
        severity: { critical: "critical", high: "high", medium: "medium", low: "low", warning: "low", nit: "nit" },
        kind: "review-obligation",
      },
      retirement: { registers: [] },
      blocksApply: false,
    });
  }
  let baseSha = gitHead;
  let resultSha = gitHead;
  if (argv.some((token) => token.startsWith("<delivery-"))) {
    try {
      writeFileSync(path.join(fixture.root, "delivery-fixture.txt"), `delivery ${Date.now()}\n`);
      execFileSync("git", ["add", "delivery-fixture.txt"], { cwd: fixture.root, stdio: "ignore" });
      execFileSync("git", ["-c", "user.email=fixture@example.test", "-c", "user.name=Fixture", "commit", "-q", "-m", "delivery fixture"], { cwd: fixture.root, stdio: "ignore" });
      resultSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fixture.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      execFileSync("git", ["update-ref", `refs/heads/${deliveryLayerRef}`, resultSha], { cwd: fixture.root, stdio: "ignore" });
    } catch { /* see docs/specs/architecture/agent-navigation.md — keep the already-resolved fixture head */ }
  }
  // see docs/specs/architecture/agent-navigation.md — A recovery argv names the harness it repairs; when that harness published a
  // collaboration binding, its store id is the only id that argv may carry.
  const harnessAt = (candidate: string | undefined): string | undefined => {
    if (candidate === undefined || candidate === "" || !candidate.startsWith("/")) return undefined;
    try {
      const binding = JSON.parse(readFileSync(path.join(candidate, "collaboration-binding.json"), "utf8")) as Record<string, unknown>;
      const id = typeof binding.storeId === "string" ? binding.storeId : binding.store_id;
      return typeof id === "string" && id !== "" ? id : undefined;
    } catch { return undefined; }
  };
  // see docs/specs/architecture/agent-navigation.md — Only the fixture's own published binding is authoritative here: a probe that
  // isolates HOME would otherwise read another store's generation.
  const argvHarness = argv.indexOf("--harness") >= 0 ? argv[argv.indexOf("--harness") + 1] : undefined;
  const storeId = harnessAt(argvHarness) ?? harnessAt(fixture.harness) ?? "<store-id>";
  const planId = fixture.planId ?? fixture.workflowId ?? "plan-a";
  // see docs/specs/architecture/agent-navigation.md — The control harness must live OUTSIDE the feature checkout it gates, so the
  // context names a sibling directory of the fixture root as its feature worktree.
  const sddDir = path.join(fixture.harness, "sdd", planId);
  mkdirSync(sddDir, { recursive: true });
  const featureCwd = path.join(fixture.scratch, "feature");
  mkdirSync(featureCwd, { recursive: true });
  const sddContext = jsonFile("recovery-context.json", {
    planId,
    controlHarnessRoot: fixture.harness,
    featureCwd,
    workingBranch: "feature/walk",
    planFile: fixture.planFile,
    sddDir,
  });
  const bodyFile = textFile("recovery-body.md", "review body\n");
  const completionFile = jsonFile("recovery-completion.json", { qc: { decision: "Approve", reports: [] }, acceptance: { gate: "pm-acceptance", decision: "pass" } });
  const resultsFile = jsonFile("recovery-results.json", []);
  // see docs/specs/architecture/agent-navigation.md — A settle argv names the operation the plan actually recorded; the fixture
  // reads that from the checkpoint the refusal was raised on.
  const recordedOperation = (): { id: string; task: string } | undefined => {
    try {
      const checkpoint = JSON.parse(readFileSync(path.join(sddDir, "resume-checkpoint.json"), "utf8")) as {
        operation?: { id?: unknown; task?: unknown; phase?: unknown };
      };
      const operation = checkpoint.operation;
      if (operation === null || operation === undefined || operation.phase !== "started") return undefined;
      if (typeof operation.id !== "string" || operation.id === "") return undefined;
      const task = typeof operation.task === "number" ? String(operation.task) : undefined;
      return task === undefined ? undefined : { id: operation.id, task };
    } catch { return undefined; }
  };
  let freshSeq = 0;
  let holder = "walk-holder";
  if (argv.includes("<holder>")) {
    try {
      const read = envelope(runCli(["status", "validate", "--harness", fixture.harness], fixture.root).stdout);
      const workflows = Array.isArray(read.data.workflows) ? read.data.workflows as Array<Record<string, unknown>> : [];
      const entry = workflows.find((workflow) => workflow.id === fixture.workflowId) ?? workflows[0];
      const coordinator = entry?.coordinator !== null && typeof entry?.coordinator === "object" ? (entry.coordinator as Record<string, unknown>).sessionId : undefined;
      if (typeof coordinator === "string" && coordinator !== "") holder = coordinator;
    } catch { /* see docs/specs/architecture/agent-navigation.md — fallback to the shared fixture session */ }
  }
  const needsWorktree = argv.some((token) => token === "<absolute-path>" || token === "<worktree-path>");
  let worktreePath = fixture.root;
  if (needsWorktree) {
    worktreePath = path.join(fixture.scratch, "recovery-worktree");
    if (!existsSync(worktreePath)) {
      try {
        execFileSync("git", ["worktree", "add", "-q", "-b", "feature/walk", worktreePath], { cwd: fixture.root, stdio: "ignore" });
      } catch {
        execFileSync("git", ["worktree", "add", "-q", worktreePath, "feature/walk"], { cwd: fixture.root, stdio: "ignore" });
      }
    }
  }
  const slots: Record<string, string> = {
    "<workflow-id>": fixture.workflowId,
    "<plan-id>": planId,
    "<plan-file>": fixture.planFile,
    "<text>": "walkthrough",
    "<title>": "walkthrough",
    "<id>": "op-continuation",
    "<key>": "walk-key",
    "<new-operation-id>": "op-continuation",
    "<operation-id>": recordedOperation()?.id ?? "op-continuation",
    "<new-session-id>": "walk-replacement",
    "<absolute-attestation.json>": attestation,
    "<holder-session-id>": holder,
    "<this-session-id>": "walk-holder",
    "<ref>": replacementLayerRef,
    "<sha>": gitHead,
    "<absolute-manifest.json>": absoluteManifest,
    "<absolute-plan.md>": fixture.planFile,
    "<absolute-evidence.json>": evidenceFile,
    "<holder>": holder,
    "<delivery-base-sha>": baseSha,
    "<delivery-result-sha>": resultSha,
    "<delivery-layer-ref>": deliveryLayerRef,
    "<name>": "fixture-operator",
    "<issue-id>": "I-000001",
    "<issue-revision>": "1",
    "<disposition>": "resolved",
    "<session-id>": "walk-holder",
    "<harness>": fixture.harness,
    "<project>": "proj-a",
    "<project-id>": "proj-a",
    "<branch>": "feature/walk",
    "<branch-base>": "main",
    "<branch-target>": "main",
    "<path>": fixture.root,
    "<repo-root>": fixture.root,
    "<worktree-path>": worktreePath,
    "<absolute-path>": worktreePath,
    "<purpose>": "review",
    "<expect>": "1",
    "<pr-number>": "1",
    "<operator>": "fixture-operator",
    "<provider>": "linear",
    "<command>": "status validate",
    "<audit-kind>": "secret-scan",
    "<json>": JSON.stringify({ schema: "mstar.review/v1", verdict: "ship it", summary_md: "ok", findings: [] }),
    "<json-progress-object>": progress,
    "<json-array>": JSON.stringify([{ title: "residual finding", kind: "bug", severity: "high", impact: "unfixed", acceptance: "fixed", sourceIdentity: "qc/review.md", rootCauseKey: "missing-guard", acceptanceKey: "guard-present", occurrenceKey: "occ-walkthrough", sourceKind: "qc", location: "packages/commands/src/families/plan.ts:1", observedBehavior: "visible", evidence: ["stack"], discoveredAt: "2026-09-18T10:00:00.000Z" }]),
    "<absolute-json>": jsonFile("recovery.json", { compound: { outcome: "created" } }),
    "<manifest>": absoluteManifest,
    "<absolute-compass.json>": jsonFile("recovery-compass.json", {}),
    "<findings-file>": jsonFile("recovery-findings.json", []),
    "<out-dir>": outDir,
    "<store-id>": storeId,
    "<new-store-id>": storeId,
    "<context>": sddContext,
    "<absolute-context.json>": sddContext,
    "<task>": recordedOperation()?.task ?? "1",
    // see docs/specs/architecture/agent-navigation.md — A launch target is a path the child starts in, so it must sit inside the
    // context's feature worktree, not the control checkout.
    "<target>": featureCwd,
    "<kind>": "launch",
    "<commit>": gitHead,
    "<progress>": path.join(fixture.scratch, "progress.md"),
    "<file>": fixture.planFile,
    "<body-file>": bodyFile,
    "<completion-file>": completionFile,
    "<results-file>": resultsFile,
    "<adopt-pair>": "I-000001=I-000001",
    "<new-project-id>": "proj-fixture",
    "<remote-project>": "remote-fixture",
    "<register-operation-id>": "op-continuation",
    "<bind-operation-id>": "op-continuation",
    "<provider-issue-id>": "rem-0001",
    "<working-branch>": "feature/walk",
    "<preserve-branch>": "preserve/walk",
    "<recorded-head>": gitHead,
    "<run-id>": "run-fixture",
    "<input>": jsonFile("recovery-input.json", { version: 1, batch: { version: 1, entries: [] } }),
    "<diff-file>": textFile("recovery.diff", ""),
    "<reviews-dir>": fixture.scratch,
    "<attestation>": attestation,
    "<pr>": "1",
    "<new-harness>": fixture.harness,
    "<fresh-path>": fixture.root,
    "<abs>": fixture.root,
    "<mstarc>": path.join(fixture.root, ".mstarc"),
    "<fixed-mstarc>": path.join(fixture.root, ".mstarc"),
    "<base>": gitHead,
    "<session-ref>": "walk-holder",
    "<token>": "token-fixture",
    "<intent-id>": "op-continuation",
    "<migration.json>": absoluteManifest,
    "<value>": "1",
    "<boolean>": "true",
    "<unknown>": "unknown",
    "<never>": "never",
    "<placeholder>": "value",
    ...extra,
  };
  // see docs/specs/architecture/agent-navigation.md — A recovery names a DESTINATION (`--out`, `--manifest`) that must not already
  // hold the refused artifact, so those positions take a fresh path rather than a
  // shared one: repeating the same `--out` is what a backup refusal forbids.
  // A create-only destination must not exist yet: the recovery publishes it, so
  // the fixture hands it a fresh FILE path inside a fresh directory.
  const destinations = new Set(["--out"]);
  // see docs/specs/architecture/agent-navigation.md — One recovery is one sequence: the manifest a later `--manifest` names is the
  // one the earlier `--out` step in the SAME chain just planned.
  const chain = memo ?? new Map<string, string>();
  let prior = "";
  // see docs/specs/architecture/agent-navigation.md — A published next[] names the program (`mstar ...`); the CLI entry takes the
  // arguments after it. Both forms resolve to the same runnable tokens.
  const words = argv[0] === "mstar" ? argv.slice(1) : [...argv];
  return words.map((token) => {
    const previous = prior;
    prior = token;
    if (!/^<[^<>]+>$/.test(token)) return slots[token] ?? token;
    if (destinations.has(previous)) {
      freshSeq += 1;
      const dir = path.join(fixture.scratch, `recovery-destination-${freshSeq}`);
      mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "manifest.json");
      chain.set(token, file);
      // see docs/specs/architecture/agent-navigation.md — One recovery plans a manifest and then applies THAT manifest: both names
      // resolve to the single path this chain wrote, never to two different files.
      chain.set("<out>", file);
      chain.set("<manifest>", file);
      return file;
    }
    return chain.get(token) ?? slots[token] ?? token;
  });
}
