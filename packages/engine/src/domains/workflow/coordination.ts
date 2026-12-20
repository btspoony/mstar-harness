/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
 * coordination.ts — the shared ACTIVE-route plan-operation surface.
 *
 * Pieces the ACTIVE execution authority (store.db) and the migration tooling
 * share without an ESM cycle: the closed plan-operation union, Git proof
 * machinery, execution-catalog pin family and evidence-area/path helpers.
 * The coordinated-artifact replacement surface is retired; file `status` and
 * `snapshot` kinds remain only for migration staging.
 * The FILE execution route is retired: the coordinator session envelope, the
 * file-route scope/read/mutate machinery and the Prepare show/amend/recover
 * verbs were deleted. Their byte-witness envelope reader lives in
 * `coordination-envelope.ts` for the migration side, and the coordinator
 * binding is written by `execution-session.ts`.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { type ValidationResult } from "../../kernel/core.js";
import {
  CoordinationError,
  PERSIST_PAYLOAD_CONTRACTS,
  canonicalTarget,
  isNonEmptyString,
  isPlainObject,
  persistPayloadContracts,
} from "../../kernel/coordination-primitives.js";
import {
  gitAncestry,
  gitIsAncestor,
  gitObjectExists,
  gitOutput,
  gitPatchId,
  gitRead,
} from "../../kernel/git-probe.js";
import {
  assertSafePathComponent,
  canonicalizeNearestExisting,
  resolvePlanDir,
  resolveProcessHarnessDir,
  resolveSddDir,
  resolveWorkflowDir,
} from "../../kernel/path.js";
import {
  StoreError,
  rowPlanIds,
  type CoordinationRole,
  type PlanCoordinationOperation,
  type CaptureInput,
  type WorkflowSnapshot,
} from "../../kernel/contracts.js";

import {
  type IntentContext,
  type RecoveryProblem,
  type ResolutionSource,
  type ResolutionWarning,
  type RootResolution,
  type TargetResolution,
} from "../../kernel/recovery-intent.js";
import {
  gitProof,
  deliveryDiverged,
  deliveryUnresolved,
  type EvidencePathRef,
  type DeliveryAnchors,
} from "./coordination-transitions.js";
import { readGitInputPin, verifyGitInputPin, type GitInputPin } from "./git-input-pin.js";
import {
  DERIVED_PHASE_CODE,
  consultDeliveryEvidence,
  deliveryBranchOf,
  readWorkflowSnapshot,
  stableJson,
} from "./workflow.js";

export {
  CoordinationError,
  PERSIST_PAYLOAD_CONTRACTS,
  gitIsAncestor,
  gitObjectExists,
  gitRead,
  persistPayloadContracts,
  resolveProcessHarnessDir,
  type CoordinationRole,
  type PlanCoordinationOperation,
  type CaptureInput,
};


const SNAPSHOT_FILE = "snapshot.json";
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


function invalidInput(message: string, details: Record<string, unknown> = {}): CoordinationError {
  return new CoordinationError("coordination.invalid-input", message, details);
}

/** The single mapping from a violated stored shape to the refusal vocabulary. */
export function assertViolationFree(violations: readonly { code: string; message: string }[], what: string): void {
  if (violations.length > 0) {
    throw new CoordinationError("coordination.invalid-input", "Stored workflow is invalid. Inspect it with mstar status validate.", {
      subject: what,
      violations: violations.map((entry) => entry.code),
      violation_messages: violations.map((entry) => entry.message),
    });
  }
}

function snapshotPathOf(harnessRoot: string, workflowId: string): string {
  return join(resolveWorkflowDir(harnessRoot, { harnessDir: harnessRoot }), workflowId, SNAPSHOT_FILE);
}

/** see docs/specs/architecture/store-authority.md
 * The canonical local store, pinned to `harnessRoot`. A remote/injected store
 * cannot serve this surface: every caller resolves paths from the same
 * FsStore path table, so a non-local store is refused rather than silently
 * writing somewhere else.
 */

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * § Process root
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md - `true` when `child` is `parent` or lives below it (both canonical). */
function isWithin(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : `${parent}${sep}`);
}

// see packages/engine/src/kernel/path.ts — resolveProcessHarnessDir moved to kernel/path.ts and re-exported above

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * § Intent resolution (S2): trusted root, associated target
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md
 * The process-root probe WITHOUT the hard Git verdict. `resolveProcessHarnessDir`
 * keeps refusing for callers that bring no root of their own; an engine
 * operation that already holds a trusted root must not be invalidated by a
 * Git fact it does not need (design R12/A24), so an unreadable main worktree is
 * reported as `unavailable` here instead of becoming a refusal.
 */
function probeProcessRoot(cwd: string): { root: string | null; unavailable: string | null } {
  try {
    return { root: resolveProcessHarnessDir(cwd), unavailable: null };
  } catch (error) {
    if (error instanceof CoordinationError && error.code === "coordination.not-in-git") {
      return { root: null, unavailable: error.message };
    }
    throw error;
  }
}

/** The durable root association an entry already holds: the control harness root
 * its own session envelope (or catalog binding) recorded. */
export type RootAssociation = Readonly<{ root: string; source: string }>;

/**
 * Resolve the TRUSTED control root of one sparse intent, in source order:
 *
 * 1. `context.controlRoot` — a root the caller explicitly holds. It is
 *    authoritative: it is never re-derived from Git, so a Git outage cannot
 *    invalidate it and no nested harness is guessed (R12/A24).
 * 2. `association` — the root the caller's identity already holds (its session
 *    envelope). Also Git-independent, but cross-checked against the process
 *    root when that probe answers: two durable statements that disagree are an
 *    unresolved conflict, never a silent pick (§3.3).
 * 3. The process probe from `context.cwd` — the only Git-dependent source, and
 *    the only one that can answer "no root".
 *
 * A root is never guessed and no candidate list is used to choose one. A Git
 * fact that cannot be read is a warning beside a resolved root, and an
 * unresolved component (with every source tried) when no root was established.
 */
export function resolveIntentRoot(context: IntentContext, association?: RootAssociation): RootResolution {
  const resolvedFrom: ResolutionSource[] = [];
  const warnings: ResolutionWarning[] = [];
  const cwd = resolve(context.cwd);
  if (isNonEmptyString(context.controlRoot)) {
    resolvedFrom.push({ path: "controlRoot", source: "intent.explicit" });
    return {
      ok: true,
      root: canonicalizeNearestExisting(resolve(cwd, context.controlRoot)),
      resolvedFrom,
      warnings,
    };
  }
  const associated =
    association === undefined
      ? null
      : { root: canonicalizeNearestExisting(association.root), source: association.source };
  if (associated !== null) resolvedFrom.push({ path: "controlRoot", source: associated.source });

  const probe = probeProcessRoot(cwd);
  if (probe.root !== null) {
    const probed = canonicalizeNearestExisting(probe.root);
    resolvedFrom.push({ path: "cwd", source: "harness.probe" });
    if (associated === null) return { ok: true, root: probed, resolvedFrom, warnings };
    if (probed !== associated.root) {
      return {
        ok: false,
        resolvedFrom,
        problem: {
          component: "root",
          path: "controlRoot",
          code: "coordination.scope-mismatch",
          sourcesTried: resolvedFrom.map((entry) => `${entry.path} (${entry.source})`),
          currentFacts: [
            `the durable association ${associated.source} names ${associated.root}`,
            `the process root of ${cwd} is ${probed}`,
          ],
          needed: "which control root this intent belongs to",
          withheldEffect:
            "the addressed lifecycle effect - two durable root statements disagree, so nothing was read or written",
          availableWork: [
            "run the call from inside the recorded control root (or a checkout of it)",
            "pass the trusted root explicitly (IntentContext.controlRoot) when the association is the intended one",
          ],
        },
      };
    }
    return { ok: true, root: associated.root, resolvedFrom, warnings };
  }
  if (associated !== null) {
    // see docs/specs/architecture/store-authority.md - The trusted root stands; an unreadable Git fact about the process
    // association is reported, not promoted to a refusal (R12/A24). A probe
    // that simply found no harness beside the association is not a warning —
    // there is nothing to compare, exactly as before.
    if (probe.unavailable !== null) {
      warnings.push({
        code: "coordination.git-unavailable",
        path: "cwd",
        message:
          `the process root of ${cwd} could not be established (${probe.unavailable}); this call proceeds on the ` +
          `trusted root ${associated.root} recorded by ${associated.source}`,
      });
    }
    resolvedFrom.push({
      path: "cwd",
      source: probe.unavailable === null ? "harness.probe.absent" : "harness.probe.unavailable",
    });
    return { ok: true, root: associated.root, resolvedFrom, warnings };
  }
  const problem: RecoveryProblem = {
    component: "root",
    path: "controlRoot",
    code: "coordination.harness-not-found",
    sourcesTried: [...resolvedFrom.map((entry) => `${entry.path} (${entry.source})`), "cwd (harness probe)"],
    currentFacts: [
      probe.unavailable ?? `${cwd} holds no resolvable control harness`,
      `${cwd} holds no durable root association for this call`,
    ],
    needed: "the control harness root this intent belongs to",
    withheldEffect: "the addressed lifecycle effect - resolution stopped before any root, workflow or store was read",
    availableWork: [
      "pass the trusted control root explicitly (IntentContext.controlRoot)",
      "run the call from inside the control harness's own main worktree",
    ],
  };
  return { ok: false, resolvedFrom, problem };
}

/** One target selection: what the caller stated, or what its identity already holds. */
export type TargetSelection = Readonly<{ workflowId?: string; planId?: string }>;

/** see docs/specs/architecture/store-authority.md
 * The workflow ids the TRUSTED root holds, in stable order — one listing of the
 * root's own workflow directory plus a snapshot existence check per entry. This
 * bounded read is the whole candidate set: no repository-wide scan and no
 * "most recent" ordering, so resolution can only ever list what it read.
 *
 * It is walked ONLY when the intent names no target at all, where the list IS
 * the answer (A22). A named target is validated against its own snapshot, so
 * naming a workflow never reads — or depends on reading — the other ones.
 */
function workflowIdsAt(root: string): string[] {
  const dir = resolveWorkflowDir(root, { harnessDir: root });
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, SNAPSHOT_FILE)))
    .map((entry) => entry.name)
    .sort();
}

/** see docs/specs/architecture/store-authority.md
 * The refusal of one unresolved TARGET component, in the standard shape: the
 * withheld effect is always the addressed lifecycle effect, and the caller is
 * told what is currently true and what to do next rather than handed a guess.
 */
function unresolvedTarget(input: {
  code: RecoveryProblem["code"];
  needed: string;
  resolvedFrom: ResolutionSource[];
  currentFacts: string[];
  availableWork: string[];
}): TargetResolution {
  return {
    ok: false,
    resolvedFrom: input.resolvedFrom,
    problem: {
      component: "target",
      path: "workflowId",
      code: input.code,
      sourcesTried: input.resolvedFrom.map((entry) => `${entry.path} (${entry.source})`),
      currentFacts: input.currentFacts,
      needed: input.needed,
      withheldEffect:
        "the addressed lifecycle effect - no target was guessed, so no workflow row, document or store was read for it",
      availableWork: input.availableWork,
    },
  };
}

/**
 * Resolve the ADDRESSED TARGET of one sparse intent against a trusted root, in
 * source order: the explicit `selection`, then the durable `association` the
 * caller's identity already holds (its session envelope or catalog link).
 *
 * A NAMED target is validated DIRECTLY against that one workflow's own
 * snapshot document, so resolving it reads only the addressed workflow and can
 * never depend on the root's other workflows. Only when neither source names a
 * workflow is the root's own workflow directory listed — and then the listing
 * is not a choice but the answer handed back: the candidate identities the
 * caller must select between. Resolution never picks the sole/most-recent
 * workflow without an association (contract § One resolver path, A22). A
 * selector the root does not hold — or a `planId` that is not a row of the
 * addressed workflow — is the same kind of unresolved component, reported from
 * the addressed workflow's own facts, never a silent fallback.
 */
export function resolveIntentTarget(input: {
  root: string;
  selection?: TargetSelection;
  association?: TargetSelection;
}): TargetResolution {
  const root = canonicalizeNearestExisting(input.root);
  const explicit = isNonEmptyString(input.selection?.workflowId) ? input.selection.workflowId : undefined;
  const associated = isNonEmptyString(input.association?.workflowId) ? input.association.workflowId : undefined;
  const workflowId = explicit ?? associated;

  if (workflowId === undefined) {
    // see docs/specs/architecture/store-authority.md - Nothing names a workflow: the root's own candidate identities are the
    // whole answer, listed for the caller to select between (never chosen from).
    const listed: ResolutionSource = { path: "workflowId", source: "workflows.dir" };
    const candidates = workflowIdsAt(root);
    return unresolvedTarget({
      code: "coordination.invalid-input",
      needed: "which workflow this intent addresses",
      resolvedFrom: [listed],
      currentFacts:
        candidates.length === 0
          ? [`${root} holds no workflow`]
          : candidates.map((id) => `workflow ${id} exists at ${root}`),
      availableWork: [
        ...(candidates.length === 0 ? ["register or select the work this intent addresses"] : []),
        ...candidates.map((id) => `address workflow ${id} explicitly`),
      ],
    });
  }

  const source: ResolutionSource =
    explicit !== undefined
      ? { path: "workflowId", source: "intent.explicit" }
      : { path: "workflowId", source: "target.association" };
  const resolvedFrom: ResolutionSource[] = [source];
  const id = safePlanId(workflowId, "workflowId");
  // see docs/specs/architecture/store-authority.md - The addressed workflow's own snapshot is the only existence fact needed:
  // one bounded check of the named workflow, never a listing of its siblings.
  const snapshotFile = snapshotPathOf(root, id);
  if (!existsSync(snapshotFile)) {
    return unresolvedTarget({
      code: "coordination.workflow-not-found",
      needed: `the addressed workflow ${id}`,
      resolvedFrom,
      currentFacts: [`${root} holds no workflow ${id}`],
      availableWork: ["address a workflow this control root holds", "register or select the work this intent addresses"],
    });
  }

  const explicitPlan = isNonEmptyString(input.selection?.planId) ? input.selection.planId : undefined;
  const associatedPlan = isNonEmptyString(input.association?.planId) ? input.association.planId : undefined;
  const planId = explicitPlan ?? associatedPlan;
  if (planId === undefined) return { ok: true, workflowId: id, resolvedFrom };
  const plan = safePlanId(planId, "planId");
  resolvedFrom.push({ path: "planId", source: explicitPlan !== undefined ? "intent.explicit" : "target.association" });
  // see docs/specs/architecture/store-authority.md - The addressed workflow's own row set is the bounded fact read that confirms
  // the plan id: one snapshot, never a scan of other workflows.
  const snapshot = readSnapshot(dirname(snapshotFile));
  if (!snapshot.plans.some((row) => rowPlanIds(row).includes(plan))) {
    return unresolvedTarget({
      code: "coordination.plan-not-found",
      needed: `the addressed plan ${plan} of workflow ${id}`,
      resolvedFrom,
      currentFacts: [`workflow ${id} exists at ${root}`, `workflow ${id} holds no plan row ${plan}`],
      availableWork: [`address a plan row of workflow ${id}`],
    });
  }
  return { ok: true, workflowId: id, planId: plan, resolvedFrom };
}

/** see docs/specs/architecture/store-authority.md - `true` when `planId` is safe to use as a single path component. */
function safePlanId(planId: string, where: string): string {
  try {
    assertSafePathComponent(planId, where);
  } catch (error) {
    throw invalidInput("The supplied path component is unsafe. Correct the caller input and inspect the target workflow with mstar status validate.", {
      plan_id: planId, where, cause: errorMessage(error),
    });
  }
  return planId;
}

/** see docs/specs/architecture/store-authority.md - The canonical snapshot payload, for the callers that need no phase fact. */
function readSnapshot(dir: string): WorkflowSnapshot {
  return readSnapshotWithPhase(dir).snapshot;
}

/** see docs/specs/architecture/store-authority.md
 * The canonical snapshot read plus the ONE phase fact a consumer cannot
 * re-derive from the payload alone: whether the label it carries was DERIVED by
 * the reader (`deriveLifecyclePhase`, E06a/R3) rather than declared by the
 * document. The reader reports that through its own diagnostic, so a caller
 * that must persist the repair knows the label was absent without duplicating
 * the derivation rule.
 */
function readSnapshotWithPhase(dir: string): { snapshot: WorkflowSnapshot; phaseDerived: boolean } {
  const snapshotPath = join(dir, SNAPSHOT_FILE);
  if (!existsSync(snapshotPath)) {
    throw new CoordinationError("coordination.workflow-not-found", "Workflow snapshot was not found. Inspect the harness with mstar status validate.", {
      path: snapshotPath,
    });
  }
  try {
    const read = readWorkflowSnapshot(dir);
    return { snapshot: read.snapshot, phaseDerived: read.diagnostics.some((entry) => entry.code === DERIVED_PHASE_CODE) };
  } catch (error) {
    // see docs/specs/architecture/store-authority.md - The authority verdict is the store's own typed refusal — an ACTIVE
    // execution authority retires this file reader, and an unreadable store
    // cannot be re-read. Relabelling it `coordination.store` would drop the
    // actual cause (contract: a capability failure reports its own code), so it
    // is re-thrown verbatim; only a genuinely unusable document is wrapped.
    if (error instanceof StoreError) throw error;
    throw new CoordinationError(
      "coordination.store",
      "Workflow snapshot is unreadable or invalid. Inspect the harness with mstar status validate.",
      { path: snapshotPath, cause: errorMessage(error) },
    );
  }
}

/** Stable refusal code for a frozen Git input the checkout no longer proves. */
export const EXECUTION_PIN_CONFLICT_CODE = "execution.input-pin-conflict";

/** Raised when a frozen Git input cannot be proven before a consumer uses it. */
export class ExecutionPinConflictError extends Error {
  readonly code = EXECUTION_PIN_CONFLICT_CODE;
  readonly details: Record<string, unknown>;

  constructor(message: string, details: Record<string, unknown> = {}) {
    super(`[${EXECUTION_PIN_CONFLICT_CODE}] ${message}`);
    this.name = "ExecutionPinConflictError";
    this.details = details;
  }
}

/** The frozen Git input a stored `input_pin_json` column holds, or `null`. */
export function readExecutionInputPin(json: string | null | undefined): GitInputPin | null {
  return readGitInputPin(json);
}

/**
 * Refuse when the checkout no longer proves a frozen input: the commit must be
 * available and every input must still hash to its recorded SHA-256 at that
 * commit. Consumers call this before they use the input; the working tree is
 * never consulted, so an edited document or a later commit keeps a valid pin
 * valid.
 */
export function assertExecutionInputPin(root: string, pin: GitInputPin): void {
  const check = verifyGitInputPin(root, pin);
  if (check.state === "ok") return;
  const detail = check.state === "commit-unavailable"
    ? `frozen commit ${check.commit} is not available in this checkout; fetch the commit or restore its objects before consuming the input`
    : `frozen bytes changed (${check.changed.join(", ") || "none"}) or disappeared (${check.missing.join(", ") || "none"}) since the pin was taken`;
  throw new ExecutionPinConflictError(`the frozen Git input cannot be proven at ${root}: ${detail}`, {
    root,
    pin,
    check,
  });
}

const FROZEN_ROW_FIELDS: readonly string[] = ["id", "plan_id", "title", "file"];
const FROZEN_METADATA_FIELDS: readonly string[] = ["primary_spec", "spec_refs", "iteration_compass", "iteration_refs"];

/**
 * The frozen execution-input selection one plan row carries (contract §1):
 * `plan_id` plus the row's id/title/file and its metadata document references,
 * and nothing else. This is the single definition of the selection: the DB
 * authority of the execution store seals exactly this object as a plan's
 * `execution_inputs.input_json`, so the stored selection and the hash below can
 * never describe different bytes.
 */
export function executionInputSelection(row: unknown, planId: string): Record<string, unknown> {
  const selection: Record<string, unknown> = { plan_id: planId };
  if (isPlainObject(row)) {
    const metadata = isPlainObject(row.metadata) ? row.metadata : {};
    for (const key of FROZEN_ROW_FIELDS) {
      if (row[key] !== undefined) selection[key] = row[key];
    }
    for (const key of FROZEN_METADATA_FIELDS) {
      if (metadata[key] !== undefined) selection[key] = metadata[key];
    }
  }
  return selection;
}

/**
 * The selection half of the frozen execution input: sha256 over the selected
 * row fields and document references only. `status`, `progress`, task/QC/acceptance
 * fields, leases and track branches are execution authority and deliberately not
 * hashed, so reporting progress never invalidates the selection. Git blob bytes
 * are pinned separately by `GitInputPin`.
 */
export function executionInputHash(row: unknown, planId: string): string {
  return createHash("sha256").update(stableJson(executionInputSelection(row, planId)), "utf8").digest("hex");
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * § Plan-area evidence checks (shared with the ACTIVE route)
 * ------------------------------------------------------------------------ */

/**
 * §D the two areas a plan's own evidence may live in: `{PLAN_DIR}` and
 * `{SDD_DIR}/<plan-id>`, derived from the harness configuration and plan identity.
 */
export function planAreaRoots(harnessRoot: string, planId: string): string[] {
  return [
    canonicalizeNearestExisting(resolvePlanDir(harnessRoot)),
    canonicalizeNearestExisting(resolveSddDir(harnessRoot, planId)),
  ];
}

/**
 * Absolute, existing evidence inside one plan's own plan/SDD area. Both
 * transports derive their areas from the addressed plan and harness layout.
 *
 * Each submitted value arrives with the payload field that carried it, so a
 * refusal names the member to correct instead of leaving the caller to guess
 * which of `qc.reports[]` / `qc.consolidated` / `acceptance.report` / `evidence_paths[]`
 * is wrong. The offending field, its value and the allowed roots are carried in
 * the details AND repeated in the message, because a caller reads the message
 * first. The message advertises no command (Rule #341 class 4 forbids a command
 * inside a message carrying runtime values); the transports' recovery channel
 * names the verb that inspects the plan scope.
 */
export function assertEvidenceInsidePlanArea(roots: readonly string[], refs: readonly EvidencePathRef[]): void {
  const allowed = roots.join(" or ");
  for (const { field, path } of refs) {
    const details = { field, value: path, allowed: roots };
    if (!isAbsolute(path)) {
      // reachability: manual — the message must name the runtime field, its value and the runtime roots, so no statically provable command can live in it; the transport recovery channel names plan show
      throw invalidInput(
        `Evidence value in ${field} is not an absolute path: ${JSON.stringify(path)}; evidence must be an absolute path inside ${allowed}`,
        details,
      );
    }
    const abs = canonicalizeNearestExisting(path);
    if (!roots.some((root) => isWithin(root, abs))) {
      // reachability: manual — the message must name the runtime field, its value and the runtime roots, so no statically provable command can live in it; the transport recovery channel names plan show
      throw new CoordinationError(
        "coordination.path-mismatch",
        `Evidence value in ${field} is outside the plan area: ${JSON.stringify(abs)}; evidence must be an absolute path inside ${allowed}`,
        { ...details, value: abs },
      );
    }
    if (!existsSync(abs)) {
      // reachability: manual — the message must name the runtime field, its value and the runtime roots, so no statically provable command can live in it; the transport recovery channel names plan show
      throw new CoordinationError(
        "coordination.invalid-input",
        `Evidence value in ${field} does not exist: ${JSON.stringify(abs)}; record the evidence inside ${allowed} first`,
        { ...details, value: abs },
      );
    }
  }
}

/** see docs/specs/architecture/store-authority.md - A full Git object id (40- or 64-hex); abbreviations are never expanded. */
const GIT_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** see docs/specs/architecture/store-authority.md - In-flight Git operations: a checkout holding one is never proof. */
const UNFINISHED_GIT_OPERATIONS: ReadonlyArray<readonly [string, string]> = [
  ["MERGE_HEAD", "merge"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase"],
];

export type GitCheckout = { head: string; clean: boolean; operation: string | undefined };

// see packages/engine/src/kernel/git-probe.ts — gitPipe/gitRead/gitObjectExists/gitIsAncestor/gitPatchId moved to kernel/git-probe.ts

/** see docs/specs/architecture/store-authority.md - `undefined` when `path` is not a readable Git worktree. */
function gitCheckout(path: string): GitCheckout | undefined {
  const head = gitRead(path, ["rev-parse", "HEAD"]);
  if (head === undefined || !GIT_OBJECT_ID.test(head)) return undefined;
  const dirty = gitRead(path, ["status", "--porcelain"]);
  if (dirty === undefined) return undefined;
  let operation: string | undefined;
  for (const [marker, label] of UNFINISHED_GIT_OPERATIONS) {
    const markerPath = gitRead(path, ["rev-parse", "--git-path", marker]);
    if (markerPath !== undefined && markerPath.length > 0 && existsSync(resolve(path, markerPath))) {
      operation = label;
      break;
    }
  }
  return { head, clean: dirty.length === 0, operation };
}

/** Current Git identity, not a seal of repository or document bytes. */
export type GitProofWitness = Readonly<{
  repository: string;
  refusal: "coordination.git-proof" | "coordination.delivery-diverged";
  gitDir: string;
  commonDir: string;
  gitIdentity: readonly [number, number];
  commonIdentity: readonly [number, number];
  head: string;
  ref: string | null;
}>;

function gitDirectoryIdentity(path: string): readonly [number, number] {
  const stat = statSync(path);
  return [Number(stat.dev), Number(stat.ino)];
}

function currentGitHead(gitDir: string, commonDir: string): { head: string; ref: string | null } {
  const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
  if (!head.startsWith("ref: ")) return { head, ref: null };
  const ref = head.slice(5);
  for (const root of [gitDir, commonDir]) {
    const path = join(root, ref);
    if (existsSync(path)) return { head: readFileSync(path, "utf8").trim(), ref };
  }
  const packed = join(commonDir, "packed-refs");
  const entry = existsSync(packed)
    ? readFileSync(packed, "utf8").split("\n").find((line) => line.split(" ")[1] === ref)
    : undefined;
  return { head: entry?.split(" ")[0] ?? "", ref };
}

/** Capture identity before SQLite ownership; no document contents are retained. */
export function captureGitProofWitness(
  cwd: string,
  refusal: GitProofWitness["refusal"] = "coordination.git-proof",
): GitProofWitness {
  const repository = canonicalTarget(resolve(cwd));
  const gitDir = gitRead(repository, ["rev-parse", "--absolute-git-dir"]);
  const common = gitRead(repository, ["rev-parse", "--git-common-dir"]);
  const head = gitRead(repository, ["rev-parse", "HEAD"]);
  if (gitDir === undefined || common === undefined || head === undefined) {
    throw new CoordinationError(refusal, "Cannot read the Git checkout. Inspect registered scope with mstar plan status. Pass the plan id registered in the workflow row.", { repository });
  }
  const commonDir = canonicalTarget(resolve(repository, common));
  const current = currentGitHead(gitDir, commonDir);
  if (current.head !== head) {
    throw new CoordinationError(refusal, "Git HEAD changed between reads. Inspect registered scope with mstar plan status. Pass the plan id registered in the workflow row.", { repository, expected: head, actual: current.head });
  }
  return {
    repository, refusal, gitDir, commonDir,
    gitIdentity: gitDirectoryIdentity(gitDir),
    commonIdentity: gitDirectoryIdentity(commonDir),
    head, ref: current.ref,
  };
}

/** Verify checkout identity, branch, HEAD and unfinished operations, never file hashes. */
export function revalidateGitProofWitness(witness: GitProofWitness): void {
  let current: ReturnType<typeof currentGitHead>;
  try {
    const routing = gitRead(witness.repository, [
      "--no-optional-locks", "rev-parse", "--path-format=absolute", "--absolute-git-dir", "--git-common-dir",
    ])?.split("\n");
    if (routing?.length !== 2 ||
        canonicalTarget(routing[0]!) !== canonicalTarget(witness.gitDir) ||
        canonicalTarget(routing[1]!) !== witness.commonDir) {
      throw new CoordinationError(
        witness.refusal,
        "Git checkout routing changed. Inspect source registration with mstar plan status. Pass the plan id registered in the workflow row.",
        { repository: witness.repository },
      );
    }
    const gitIdentity = gitDirectoryIdentity(witness.gitDir);
    const commonIdentity = gitDirectoryIdentity(witness.commonDir);
    current = currentGitHead(witness.gitDir, witness.commonDir);
    if (
      gitIdentity[0] === witness.gitIdentity[0] && gitIdentity[1] === witness.gitIdentity[1] &&
      commonIdentity[0] === witness.commonIdentity[0] && commonIdentity[1] === witness.commonIdentity[1] &&
      current.ref === witness.ref && current.head === witness.head &&
      gitRead(witness.repository, ["--no-optional-locks", "status", "--porcelain"]) === "" &&
      !UNFINISHED_GIT_OPERATIONS.some(([marker]) =>
        existsSync(join(witness.gitDir, marker)) || existsSync(join(witness.commonDir, marker)))
    ) return;
  } catch (error) {
    if (error instanceof CoordinationError) throw error;
    throw new CoordinationError(witness.refusal, "Cannot re-read Git identity. Inspect source registration with mstar plan status. Pass the plan id registered in the workflow row.", { repository: witness.repository });
  }
  throw new CoordinationError(
    witness.refusal,
    "Git checkout identity, branch, HEAD, cleanliness, or operation state changed. Inspect source registration with mstar plan status. Pass the plan id registered in the workflow row.",
    { repository: witness.repository, expected: witness.head, actual: current.head },
  );
}



/**
 * Feature-side proof (spec §D): the pinned commit is what the recorded plan
 * worktree has checked out, the worktree is clean, and no Git operation is
 * half-finished. Required at handoff, accept and integration-start. The
 * worktree is the persisted plan scope — never an evidence field — so both
 * transports hand this rule the scope their own authority records. A null pin
 * means the caller derives the source commit FROM this checkout and skips the
 * comparison; the returned checkout is that observation either way.
 */
export function assertFeatureCheckout(worktreePath: string, sourceSha: string | null, what: string, planId: string): GitCheckout {
  const checkout = gitCheckout(worktreePath);
  if (checkout === undefined) {
    throw new CoordinationError(
      "coordination.not-in-git",
      "The recorded plan worktree is not a readable Git worktree. Its registered scope is available with mstar plan status. Pass the plan id registered in the workflow row.",
      { plan_id: planId, worktree_path: worktreePath },
    );
  }
  if (checkout.operation !== undefined) {
    throw gitProof(
      "The plan worktree has an unfinished Git operation. Restore the recorded plan worktree, finish or abort its Git operation, then retry.",
      { plan_id: planId, operation: checkout.operation },
    );
  }
  if (!checkout.clean) {
    throw gitProof("The plan worktree has uncommitted changes. Restore the recorded plan worktree to a clean state before retrying.", {
      plan_id: planId,
      head: checkout.head,
    });
  }
  if (sourceSha !== null && checkout.head !== sourceSha) {
    throw gitProof(
      "The plan worktree HEAD does not match the pinned source. Restore the pinned commit before retrying.",
      { plan_id: planId, expected: sourceSha, actual: checkout.head },
    );
  }
  return checkout;
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * §4f the delivery merge proof — run once, by the terminal close
 * ------------------------------------------------------------------------ */

/** see docs/specs/architecture/store-authority.md
 * The commit a branch names in one checkout. The TARGET side is resolved
 * remote-first: a provider merge lands in the remote, and `git fetch` advances
 * `refs/remotes/origin/<branch>` without touching a stale local head, so a
 * local-first order would keep refusing after the very recovery the refusal
 * names. The DELIVERY branch stays local-first: its tip is what the plan's own
 * checkout works on. A branch with neither ref is unresolved — a delivery
 * branch deleted at merge time is exactly the case the recorded provider
 * commit exists for.
 *
 * Exported so a close-side proof (the accepted-snapshot repair) resolves the
 * SAME target ref this rule does, instead of a second local-first policy.
 */
export function deliveryRef(cwd: string, branch: string, remoteFirst: boolean): string | undefined {
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
  // §4f — callers hand the ALREADY-normalized branch name: both close routes
  // strip the qualified `refs/heads/<name>` / `refs/remotes/origin/<name>`
  // record form exactly once. Stripping here too would turn a legitimate
  // nested branch name (`refs/heads/refs/heads/x` names the branch literally
  // called `refs/heads/x`) into the unrelated short branch `x`, and a merge
  // into that branch would satisfy the proof without ever reaching the
  // recorded target.
  const local = `refs/heads/${branch}`;
  const remote = `refs/remotes/origin/${branch}`;
  for (const ref of remoteFirst ? [remote, local] : [local, remote]) {
    const sha = gitRead(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (sha !== undefined && sha !== "") return sha;
  }
  return undefined;
}

/**
 * §4f the completion evidence rule the terminal close runs: the pure
 * consultation (`consultDeliveryEvidence`) plus, for a `development` delivery,
 * the merge proof read from local Git. The read-only Phase-6 gate reads the
 * stored terminal facts instead, so the proof belongs to the close, once —
 * routine cleanup of the checkout it used cannot turn a passing lifecycle into
 * a refusal.
 *
 * The proof runs only after the pure rule accepted the evidence, and it reads
 * the repository one of the plan rows' own recorded checkouts belongs to:
 *
 * 1. the target anchor is the fetched `refs/remotes/origin/<branch.target>`,
 *    else the local `refs/heads/<branch.target>` — remote-first, because a
 *    provider merge lands there and `git fetch` advances it while a local head
 *    may stay stale;
 * 2. an ancestor delivery branch tip (`branch.work`, local ref first) proves a
 *    merge commit or fast-forward;
 * 3. otherwise every commit in `fork..tip` patch-equivalent upstream
 *    (`git cherry <target> <tip>` all `-`) proves a rebase, or a squash of one
 *    delivery commit, with no recorded value — but only while `<target>..<tip>`
 *    holds no merge commit, which `git cherry` never reports;
 * 4. otherwise a recorded `delivery.merge.commit` proves a squash when it exists
 *    as a commit, is an ancestor of the target, AND carries the delivery's own
 *    diff: `git patch-id --stable` of `<commit>^..<commit>` equals that of
 *    `fork..tip` (`fork` = `git merge-base <target> <tip>`);
 * 5. otherwise a recorded `delivery.merge.commits` list proves the delivery when
 *    every listed commit exists and is an ancestor of the target, and the LAST
 *    one carries the delivery's changed paths: for every path
 *    `git diff --name-only <fork> <tip>` names, that commit's content equals the
 *    tip's. Several landings are an aggregate no single patch id shows, so the
 *    paths are compared instead; paths the delivery never changed prove nothing.
 *
 * Reachability alone is NOT proof. The fork point of an unmerged delivery is an
 * ancestor of the target too, so "some ancestor was recorded" is exactly the
 * unverifiable attestation this rule replaced.
 *
 * The engine never queries a provider. A missing/unreadable recorded checkout
 * or an unresolved target ref stays a hard `PHASE6_DELIVERY_MERGE_UNPROVEN`
 * because the truth is unobservable. When the checkout and target ref are
 * readable, a non-matching proof is the squash or post-completion landing case:
 * it soft-lands as the advisory `delivery.merge-unverified-locally` warning
 * naming the target branch and observed HEAD SHA instead of refusing the close.
 */
export type DeliveryMergeWarning = ResolutionWarning & Readonly<{
  details: Readonly<{ target_branch: string; observed_head_sha: string; workflow_id: string }>;
}>;

/**
 * Result of the completed-close delivery proof: hard violations refuse, and
 * advisory merge-proof warnings let the completed close proceed.
 */
export type DeliveryEvidenceVerification = Readonly<{
  violations: ValidationResult[];
  warnings: DeliveryMergeWarning[];
}>;

type DeliveryProofOutcome =
  | { kind: "proven" }
  | { kind: "hard"; violations: ValidationResult[] }
  | { kind: "unproven"; violations: ValidationResult[]; targetBranch: string; observedHeadSha: string };

function mergeUnverifiedWarning(
  workflowId: string,
  targetBranch: string,
  observedHeadSha: string,
  violations: readonly ValidationResult[],
): DeliveryMergeWarning {
  return {
    code: "delivery.merge-unverified-locally",
    message:
      `Workflow '${workflowId}' could not verify its delivery merge locally: target branch ${targetBranch} is observed at HEAD ` +
      `${observedHeadSha}, and the completed close proceeds with this advisory (${violations.map((entry) => entry.message).join("; ")})`,
    details: { target_branch: targetBranch, observed_head_sha: observedHeadSha, workflow_id: workflowId },
  };
}

export function verifyDeliveryEvidence(snapshot: WorkflowSnapshot): DeliveryEvidenceVerification {
  const violations = consultDeliveryEvidence(snapshot);
  if (violations.length > 0) return { violations, warnings: [] };
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f —
  // a `development` plan proves its delivery branch reached the target; an
  // iteration proves the chain top of its delivery line reached the target.
  const proof: DeliveryProofOutcome = snapshot.type === "plan"
    ? (snapshot.delivery_kind === "development" ? deliveryMergeViolations(snapshot) : { kind: "proven" })
    : (snapshot.type === "iteration" ? iterationDeliveryViolations(snapshot) : { kind: "proven" });
  if (proof.kind === "proven") return { violations: [], warnings: [] };
  if (proof.kind === "hard") {
    return {
      violations: proof.violations.map((entry) => entry.code === "PHASE6_DELIVERY_MERGE_UNPROVEN"
        ? deliverableRepair(entry, snapshot)
        : entry),
      warnings: [],
    };
  }
  const workflowId = isNonEmptyString(snapshot.id) ? snapshot.id : "<unknown>";
  return {
    violations: [],
    warnings: [mergeUnverifiedWarning(workflowId, proof.targetBranch, proof.observedHeadSha, proof.violations)],
  };
}

/**
 * Whether the accepted-snapshot repair can act on this workflow at all: an
 * iteration that runs, carries a delivery head ref/sha and has a readable
 * recorded checkout. The command layer never infers the admissible repair —
 * it reads `snapshotRepairAdmissibility` through the refusal details below.
 * see packages/engine/src/application/execution-workflow.ts (readDeliverySnapshotEvidence)
 */
export function snapshotRepairSupported(snapshot: WorkflowSnapshot): boolean {
  const delivery = isPlainObject(snapshot.delivery) ? snapshot.delivery : undefined;
  return snapshot.type === "iteration" && snapshot.status === "running"
    && isNonEmptyString(delivery?.head_ref) && isNonEmptyString(delivery?.head_sha)
    && readableDirectory(snapshot.delivery_worktree_path);
}

/**
 * Whether the ordinary accepted-snapshot repair or the rewritten-layer recovery
 * is admissible for this refusal. The descendant route needs a preserved floor
 * whose layer tip still contains it; the rewrite route needs the tip to have
 * rewritten that accepted snapshot away while proving the tip itself landed.
 */
export function snapshotRepairAdmissibility(snapshot: WorkflowSnapshot): { descendant: boolean; rewritten: boolean } {
  const none = { descendant: false, rewritten: false };
  if (!snapshotRepairSupported(snapshot)) return none;
  const workflowId = isNonEmptyString(snapshot.id) ? snapshot.id : "<unknown>";
  const delivery = isPlainObject(snapshot.delivery) ? snapshot.delivery : {};
  const branch = isPlainObject(snapshot.branch) ? snapshot.branch : {};
  const checkout = snapshot.delivery_worktree_path;
  if (!isNonEmptyString(checkout) || !isNonEmptyString(delivery.head_ref) || !isNonEmptyString(delivery.head_sha)) return none;
  const deliveryBranch = shortBranchName(delivery.head_ref);
  const targetBranch = isNonEmptyString(branch.target) ? shortBranchName(branch.target) : undefined;
  if (targetBranch === undefined) return none;
  const floor = isPlainObject(delivery.accepted_floor) ? delivery.accepted_floor : undefined;
  const floorPresent = delivery.accepted_floor !== undefined;
  const floorComplete = floor !== undefined && isNonEmptyString(floor.head_ref) && isNonEmptyString(floor.head_sha);
  if (floorPresent && !floorComplete) return none;
  const accepted = floorComplete ? floor.head_sha! : delivery.head_sha;
  const tip = localLayerRefCommit(checkout, deliveryBranch);
  const target = deliveryRef(checkout, targetBranch, true);
  if (tip === undefined || target === undefined) return none;
  const containsAccepted = gitAncestry(checkout, accepted, tip);
  if (containsAccepted === undefined) return none;
  if (containsAccepted) return { descendant: floorComplete, rewritten: false };
  if (tip === accepted) return none;
  const baseSha = isNonEmptyString(delivery.base_sha) ? delivery.base_sha : undefined;
  const branchBase = isNonEmptyString(branch.base) ? branch.base : undefined;
  if (baseSha !== undefined) {
    if (!gitObjectExists(checkout, baseSha) || baseSha === tip || !gitIsAncestor(checkout, baseSha, tip)) return none;
  }
  const violations = proveLandedDelivery({
    workflowId,
    checkout,
    deliveryBranch,
    targetBranch,
    target,
    accepted: tip,
    baseSha,
    branchBase,
  });
  return { descendant: false, rewritten: violations.length === 0 };
}

function readableDirectory(path: string | undefined): boolean {
  if (!isNonEmptyString(path)) return false;
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** see packages/commands/src/families/workflow.impl.ts (workflowRefusedNext gates on these booleans) — the refusal names only the repair the engine proved admissible. */
function deliverableRepair(entry: ValidationResult, snapshot: WorkflowSnapshot): ValidationResult {
  const { descendant, rewritten } = snapshotRepairAdmissibility(snapshot);
  if (!descendant && !rewritten) {
    return { ...entry, snapshot_repair_supported: false, snapshot_rewrite_supported: false };
  }
  // reachability: manual — the sentence names the repair verb; the operator replaces the accepted snapshot and retries the close
  const repair = descendant
    ? " If the accepted close snapshot itself was replaced after acceptance, repair it first: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>."
    : " If the delivery line was rewritten after acceptance, recover it first: mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>.";
  return {
    ...entry,
    snapshot_repair_supported: descendant,
    snapshot_rewrite_supported: rewritten,
    fix: `${entry.fix ?? ""}${repair}`.trim(),
  };
}

function mergeUnproven(message: string, fix: string): ValidationResult[] {
  return [{ ok: false, severity: "high", code: "PHASE6_DELIVERY_MERGE_UNPROVEN", message, fix }];
}

// see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f
/**
 * The one place that turns recorded rows into the checkout and the resolved
 * target commit a delivery proof reads. Every route shares it, so the plan and
 * iteration proofs can never disagree about where they look:
 *
 * - the recorded checkouts are the plan rows' own `metadata.worktree_path`,
 *   with `extraCheckouts` ahead of them (the iteration route leads with its
 *   recorded integration checkout — see
 *   skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f);
 * - the target ref is resolved remote-first inside each of them, because a
 *   provider merge lands in the remote (see `deliveryRef`);
 * - a recorded checkout repointed at a different clone, where neither ref
 *   exists, is not the authority: the first one that resolves the target ref
 *   is, and the first readable one is only the fallback that names the refusal.
 *
 * `wording` is the route's own vocabulary, so each refusal names a recovery its
 * lifecycle can actually perform (an iteration can record no delivery payload).
 */
function deliveryCheckoutOf(
  snapshot: WorkflowSnapshot,
  workflowId: string,
  deliveryBranch: string,
  targetBranch: string,
  wording: DeliveryProofWording,
  extraCheckouts: readonly string[] = [],
): { checkout: string; target: string } | { violations: ValidationResult[] } {
  const recorded = (snapshot.plans ?? [])
    .map((row) => (isPlainObject(row.metadata) ? row.metadata.worktree_path : undefined))
    .filter((path): path is string => isNonEmptyString(path));
  const candidates = [...extraCheckouts, ...recorded].filter(isAbsolute);
  const readable = candidates.filter((path) => existsSync(path));
  if (readable.length === 0) {
    return {
      violations: mergeUnproven(
        candidates.length === 0
          ? `Workflow '${workflowId}' records no ${wording.checkout}, so the delivery merge cannot be proven: ${deliveryBranch} must be contained in ${targetBranch} in a recorded checkout`
          : `Workflow '${workflowId}' records checkout(s) ${candidates.join(", ")}, none of which is a readable checkout, so the delivery merge cannot be proven`,
        candidates.length === 0
          ? `Create a checkout of ${deliveryBranch} and record it on a plan row (metadata.worktree_path), then retry the close; if the merge was a squash or rebase, ${wording.record}.`
          : `Rebuild the recorded checkout with 'git worktree add ${candidates[0]} ${deliveryBranch}', then retry the close; if the merge was a squash or rebase, ${wording.record}.`,
      ),
    };
  }
  const checkouts = readable.filter((path) => gitRead(path, ["rev-parse", "--show-toplevel"]) !== undefined);
  if (checkouts.length === 0) {
    return {
      violations: mergeUnproven(
        `Workflow '${workflowId}' cannot prove its delivery merge: ${readable[0]} is not a readable Git checkout`,
        `Rebuild or repair the recorded checkout so it is a readable Git worktree, then retry the close; if the merge was a squash or rebase, ${wording.record}.`,
      ),
    };
  }
  const resolving = checkouts
    .map((path) => ({ path, target: deliveryRef(path, targetBranch, true) }))
    .find((candidate) => candidate.target !== undefined);
  const checkout = resolving?.path ?? checkouts[0]!;
  const target = resolving?.target;
  if (target === undefined) {
    return {
      violations: mergeUnproven(
        `Workflow '${workflowId}' cannot prove its delivery merge: the ${wording.checkout} ${checkout} has neither refs/remotes/origin/${targetBranch} nor refs/heads/${targetBranch}, so ${deliveryBranch} has no ref to be an ancestor of`,
        `Fetch the target branch into the ${wording.checkout}, then retry the close${wording.targetTail}`,
      ),
    };
  }
  return { checkout, target };
}

/** Route vocabulary for `deliveryCheckoutOf`'s refusals — see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f. */
type DeliveryProofWording = Readonly<{
  /** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the route's own recovery step, named after "if the merge was a squash or rebase". */
  record: string;
  /** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — how the missing-target-ref recovery names the recorded checkout. */
  checkout: string;
  /** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — what that recovery says about a recorded commit substituting for the target ref. */
  targetTail: string;
}>;

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a recorded `refs/heads/<name>` or `refs/remotes/origin/<name>` anchor names the same branch Git spells short. */
export function shortBranchName(branch: string): string {
  return branch.replace(/^refs\/(heads|remotes\/origin)\//, "");
}

function nulSeparated(output: Buffer): string[] {
  const text = output.toString("utf8");
  return text === "" ? [] : text.split("\0").filter((path) => path !== "");
}

function deliveryMergeViolations(snapshot: WorkflowSnapshot): DeliveryProofOutcome {
  const workflowId = isNonEmptyString(snapshot.id) ? snapshot.id : "<unknown>";
  const branch = isPlainObject(snapshot.branch) ? snapshot.branch : {};
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
  // §4f — the pure consultation proved both branch anchors; the merge member
  // stays OPTIONAL, so the proof below reads it defensively.
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md
  // §4f — a qualified `refs/heads/<name>` record names the same branch; strip
  // once so every message and ref composition reads the short name.
  const deliveryBranch = shortBranchName(deliveryBranchOf(branch) as string);
  const targetBranch = shortBranchName(branch.target as string);
  const record = `record the provider merge/squash commit with 'mstar workflow evidence --workflow ${workflowId} --file <absolute-json>' using {"merge":{"commit":"<full commit id>"}}, or {"merge":{"commits":["<first squash>","<last squash>"]}} in landing order when the delivery landed as several squashes`;
  const base = deliveryCheckoutOf(snapshot, workflowId, deliveryBranch, targetBranch, {
    record,
    checkout: "plan checkout",
    targetTail: "; a recorded merge commit cannot substitute for the missing target ref.",
  });
  if ("violations" in base) return { kind: "hard", violations: base.violations };
  const { checkout, target } = base;
  const hardMerge = (message: string): DeliveryProofOutcome => ({
    kind: "hard",
    violations: mergeUnproven(
      `Workflow '${workflowId}' cannot prove its delivery merge: ${message}`,
      `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the merge was a squash or rebase, ${record}.`,
    ),
  });
  // see docs/specs/architecture/store-authority.md - A merge commit or fast-forward: the delivery tip is itself upstream.
  const tip = deliveryRef(checkout, deliveryBranch, false);
  if (tip !== undefined) {
    const containsTip = gitAncestry(checkout, tip, target);
    if (containsTip === undefined) {
      return hardMerge(`history between ${deliveryBranch} tip ${tip} and ${targetBranch} (${target}) could not be read in ${checkout}`);
    }
    if (containsTip) return { kind: "proven" };
  }

  const recordedMerge = isPlainObject(snapshot.delivery) && isPlainObject(snapshot.delivery.merge) ? snapshot.delivery.merge : undefined;
  const recordedCommit = isNonEmptyString(recordedMerge?.commit) ? recordedMerge.commit : undefined;
  const recordedCommits = Array.isArray(recordedMerge?.commits)
    ? recordedMerge.commits.filter((commit): commit is string => isNonEmptyString(commit))
    : undefined;
  // see docs/specs/architecture/store-authority.md - The delivery's own diff is what any association is measured against, so a
  // delivery branch with no surviving ref leaves nothing to associate.
  const fork = tip === undefined ? undefined : gitRead(checkout, ["merge-base", target, tip]);
  const deliveryPatch = tip === undefined || fork === undefined ? undefined : gitPatchId(checkout, fork, tip);
  const unproven: string[] = [];

  // see docs/specs/architecture/store-authority.md - A merge-free rebase (or a squash of one delivery commit) needs no recorded
  // value: every delivery commit keeps its patch id, so `git cherry` marks each
  // one `-`.
  if (tip === undefined) {
    unproven.push(`${deliveryBranch} has no ref in ${checkout}, so its commits cannot be associated with ${targetBranch}`);
  } else if (fork === undefined || deliveryPatch === undefined) {
    return hardMerge(`${deliveryBranch} tip ${tip} shares no readable diff with ${targetBranch} (${target}) in ${checkout}`);
  } else {
    const cherry = gitRead(checkout, ["cherry", target, tip]);
    if (cherry === undefined) {
      return hardMerge(`${fork}..${tip} could not be read in ${checkout}, so its commits cannot be compared with ${targetBranch} (${target})`);
    }
    if (cherry !== "" && cherry.split("\n").every((line) => line.startsWith("-"))) {
      // `git cherry` omits merge commits, so an all-`-` result proves only a
      // merge-free delivery history — see
      // skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f;
      // a merge-bearing history falls through to the recorded-commit proof.
      const merges = gitRead(checkout, ["rev-list", "--merges", `${target}..${tip}`]);
      if (merges === undefined) {
        return hardMerge(`${target}..${tip} could not be read in ${checkout}, so the all-equivalent 'git cherry' result cannot be trusted as a merge-free proof`);
      }
      if (merges === "") return { kind: "proven" };
      unproven.push(
        `${deliveryBranch} tip ${tip} is not contained in ${targetBranch} (${target}), and its history carries merge commits in ${target}..${tip} that 'git cherry' does not report`,
      );
    } else {
      unproven.push(
        cherry === ""
          ? `${fork}..${tip} carries no commit to associate with ${targetBranch} (${target})`
          : `${deliveryBranch} tip ${tip} is not contained in ${targetBranch} (${target}), and ${cherry.split("\n").filter((line) => !line.startsWith("-")).length} of ${fork}..${tip}'s commits have no patch-equivalent commit there`,
      );
    }
  }

  // see docs/specs/architecture/store-authority.md - A recorded squash proves the delivery only by carrying its content.
  if (recordedCommit === undefined && recordedCommits === undefined) {
    unproven.push("no delivery.merge.commit is recorded");
  } else if (recordedCommit !== undefined) {
    if (!gitObjectExists(checkout, recordedCommit)) {
      unproven.push(`the workflow records delivery.merge.commit ${recordedCommit}, which is not a commit in the plan checkout ${checkout}`);
    } else {
      const recordedOnTarget = gitAncestry(checkout, recordedCommit, target);
      if (recordedOnTarget === undefined) {
        return hardMerge(`history between recorded delivery.merge.commit ${recordedCommit} and ${targetBranch} (${target}) could not be read in ${checkout}`);
      }
      if (!recordedOnTarget) {
        unproven.push(`the recorded delivery.merge.commit ${recordedCommit} is not contained in ${targetBranch} (${target})`);
      } else if (tip === undefined || fork === undefined || deliveryPatch === undefined) {
        unproven.push(
          `the recorded delivery.merge.commit ${recordedCommit} cannot be associated: ${deliveryBranch} supplies no delivery diff in ${checkout} to compare it with`,
        );
      } else {
        const mergedPatch = gitPatchId(checkout, `${recordedCommit}^`, recordedCommit);
        if (mergedPatch !== undefined && mergedPatch === deliveryPatch) return { kind: "proven" };
        unproven.push(
          mergedPatch === undefined
            ? `the recorded delivery.merge.commit ${recordedCommit} has no readable diff in ${checkout}`
            : `the recorded delivery.merge.commit ${recordedCommit} is an ancestor of ${targetBranch} (${target}) but carries different content (patch id ${mergedPatch}) than the delivery ${fork}..${tip} (patch id ${deliveryPatch})`,
        );
      }
    }
  } else if (recordedCommits !== undefined) {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — several recorded
    // commits are the aggregate: no single squash carries the whole delivery diff,
    // so the proof reads the paths the delivery changed (`fork..tip`) and requires
    // the LAST recorded commit to carry them.
    // see docs/specs/architecture/store-authority.md - Every recorded commit must have landed: a
    // listed commit that is absent, or outside the target, made no landing to aggregate.
    const causes: string[] = [];
    for (const [index, commit] of recordedCommits.entries()) {
      if (!gitObjectExists(checkout, commit)) {
        causes.push(`the workflow records delivery.merge.commits[${index}] ${commit}, which is not a commit in the plan checkout ${checkout}`);
      } else {
        const commitOnTarget = gitAncestry(checkout, commit, target);
        if (commitOnTarget === undefined) {
          return hardMerge(`history between recorded delivery.merge.commits[${index}] ${commit} and ${targetBranch} (${target}) could not be read in ${checkout}`);
        }
        if (!commitOnTarget) {
          causes.push(`the recorded delivery.merge.commits[${index}] ${commit} is not contained in ${targetBranch} (${target})`);
        }
      }
    }
    const last = recordedCommits[recordedCommits.length - 1]!;
    if (causes.length > 0) {
      unproven.push(...causes);
    } else if (tip === undefined || fork === undefined) {
      unproven.push(
        `the recorded delivery.merge.commits cannot be associated: ${deliveryBranch} supplies no delivery diff in ${checkout} to compare them with`,
      );
    } else {
      // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the aggregate is per PATH,
      // not per commit: the last landing carries the delivery tip's final content for
      // every path the delivery changed, and unrelated paths prove nothing.
      // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — NUL-separated and never
      // trimmed on either side: Git does not quote an ordinary space, so a name such as ` delivery.txt ` is a real
      // path and the boundary whitespace is data, not padding.
      const changed = gitOutput(checkout, ["diff", "--name-only", "-z", "--no-renames", fork, tip]);
      const differs = gitOutput(checkout, ["diff", "--name-only", "-z", "--no-renames", last, tip]);
      if (changed === undefined || differs === undefined) {
        return hardMerge(
          `the recorded delivery.merge.commits cannot be associated: the delivery's changed paths could not be read in ${checkout}, so whether ${last} carries them is unknown`,
        );
      } else {
        const atTip = new Set(nulSeparated(changed));
        const missed = [...new Set(nulSeparated(differs).filter((path) => atTip.has(path)))].sort();
        if (missed.length === 0) return { kind: "proven" };
        const listed = missed.length <= 5 ? missed.join(", ") : `${missed.slice(0, 5).join(", ")} and ${missed.length - 5} more`;
        unproven.push(
          `the last recorded delivery.merge.commits[${recordedCommits.length - 1}] ${last} is contained in ${targetBranch} (${target}) but does not carry the delivery's changed paths: ${listed} differ between it and the delivery tip ${tip}`,
        );
      }
    }
  }

  return {
    kind: "unproven",
    violations: mergeUnproven(
      `Workflow '${workflowId}' cannot prove its delivery merge: ${unproven.join("; ")}`,
      `Fetch the target branch into the plan checkout and retry the close; if ${deliveryBranch} has no ref there, restore or fetch refs/heads/${deliveryBranch} first, then ${record}. A recorded commit must carry the delivery's own diff \u2014 with several recorded commits the last one must carry every path the delivery changed \u2014 and a squash that resolved conflicts differently has no local proof \u2014 record that outcome instead with 'mstar workflow resume --workflow ${workflowId} --status stopped --reason <why>'.`,
    ),
    targetBranch,
    observedHeadSha: target,
  };
}

/**
 * see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f —
 * the iteration delivery proof: the chain TOP of the delivery line is on
 * the target. An iteration's delivery line is `delivery.head_ref` — the latest
 * layer ref, the serial integration point every landed layer sits below — so
 * one ancestry read answers "did the whole chain land" without the engine
 * authoring a per-layer inventory it cannot derive.
 *
 * An ancestor tip proves it directly. Otherwise one of three content routes
 * does: a non-merge target first-parent commit from the fork carrying the tip's
 * exact tree (a provider squash); the tip carrying the current target's exact
 * tree (a reconciliation merge); or a normal merge landing whose target contains
 * the accepted snapshot. Every content route also requires the accepted
 * snapshot's CONTENT on the target — each path `acceptedFork..accepted` changed
 * carries the same blob/mode at the target tip, and a deleted path is absent —
 * so independent target work is allowed while a delivery that deleted or changed
 * a delivered path refuses. A chain top with none of these associations is the
 * honest answer that the chain is still open, so the close refuses while the
 * iteration stays `running` and a partially merged stack discloses only what did
 * land.
 */

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the commit a registered branch anchor names in this checkout. */
function registeredBaseCommit(checkout: string, base: string): string | undefined {
  const short = base.replace(/^refs\/heads\//, "").replace(/^refs\/remotes\/origin\//, "");
  for (const ref of [`refs/heads/${short}`, `refs/remotes/origin/${short}`, base]) {
    const commit = gitRead(checkout, ["rev-parse", "--verify", `${ref}^{commit}`]);
    if (commit !== undefined && commit !== "") return commit;
  }
  return undefined;
}

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — one path the accepted range changed, as Git named it (no rename detection). */
function acceptedRangeEntries(
  checkout: string,
  from: string,
  to: string,
): Array<{ status: string; path: string }> | undefined {
  const out = gitRead(checkout, ["diff", "--name-status", "-z", "--no-renames", from, to]);
  if (out === undefined) return undefined;
  const parts = out.split("\0");
  const entries: Array<{ status: string; path: string }> = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const status = parts[index]!;
    if (status === "") continue;
    entries.push({ status: status.slice(0, 1), path: parts[index + 1]! });
  }
  return entries;
}

/** see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the tree entry one commit carries at a path: its mode and object id. */
function treeEntryAt(checkout: string, commit: string, path: string): { mode: string; object: string } | undefined {
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — literal pathspecs: a delivered path such as `app/[id]/page.tsx` is a file name, not a glob.
  const out = gitRead(checkout, ["--literal-pathspecs", "ls-tree", "-z", commit, "--", path]);
  if (out === undefined || out === "") return undefined;
  const tab = out.indexOf("\t");
  if (tab < 0) return undefined;
  const [mode, type, object] = out.slice(0, tab).split(" ");
  if (mode === undefined || object === undefined) return undefined;
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a gitlink names a commit object; comparing its id still makes a submodule change content.
  if (type !== "blob" && type !== "commit") return undefined;
  return { mode, object };
}

function iterationDeliveryViolations(snapshot: WorkflowSnapshot): DeliveryProofOutcome {
  const workflowId = isNonEmptyString(snapshot.id) ? snapshot.id : "<unknown>";
  const branch = isPlainObject(snapshot.branch) ? snapshot.branch : {};
  const delivery = isPlainObject(snapshot.delivery) ? snapshot.delivery : {};
  const deliveryBranch = isNonEmptyString(delivery.head_ref) ? shortBranchName(delivery.head_ref) : undefined;
  const targetBranch = isNonEmptyString(branch.target) ? shortBranchName(branch.target) : undefined;
  const stopped = `record that outcome instead with 'mstar workflow resume --workflow ${workflowId} --status stopped --reason <why>'`;
  if (deliveryBranch === undefined || targetBranch === undefined) {
    const missing = deliveryBranch === undefined ? "delivery.head_ref" : "branch.target";
    return {
      kind: "hard",
      violations: mergeUnproven(
        `Workflow '${workflowId}' cannot prove its delivery merge: the iteration records no ${missing}, so its delivery line has no tip to prove against a target`,
        `A terminal close of an iteration proves its delivery line landed, which needs both the delivery head ref and the target anchor; if the close is genuinely unprovable, ${stopped}.`,
      ),
    };
  }
  // The iteration's own checkout authority is its recorded delivery worktree;
  // plan-row worktrees are only the fallback once it is gone —
  // routine post-Done cleanup removes them (see
  // skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f).
  const base = deliveryCheckoutOf(
    snapshot,
    workflowId,
    deliveryBranch,
    targetBranch,
    {
      record: `an unprovable close is recorded with 'mstar workflow resume --workflow ${workflowId} --status stopped --reason <why>'`,
      checkout: "recorded checkout",
      targetTail: `; a terminal close proves the chain top itself, so ${stopped}.`,
    },
    isNonEmptyString(snapshot.delivery_worktree_path) ? [snapshot.delivery_worktree_path] : [],
  );
  if ("violations" in base) return { kind: "hard", violations: base.violations };
  const { checkout, target } = base;
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a recorded
  // close delta keeps the pre-delta accepted head as `accepted_floor`; the terminal
  // proof measures THAT snapshot. A present floor is authoritative: a malformed or
  // missing head_sha fails closed here instead of falling back to the current head.
  const floor = isPlainObject(delivery.accepted_floor) ? delivery.accepted_floor : undefined;
  const accepted = floor === undefined
    ? (isNonEmptyString(delivery.head_sha) ? delivery.head_sha : undefined)
    : (isNonEmptyString(floor.head_sha) ? floor.head_sha : undefined);
  if (accepted === undefined) {
    return {
      kind: "hard",
      violations: mergeUnproven(
        `Workflow '${workflowId}' cannot prove its delivery merge: the delivery line ${deliveryBranch} records no accepted delivery result (delivery.head_sha), so its landed chain cannot be measured`,
        `An accepted layer records the result it published; if this store predates that fact, land the delivery line again through a verified advance or record the close as stopped with 'mstar workflow resume --workflow ${workflowId} --status stopped --reason <why>'.`,
      ),
    };
  }
  const proof = proveLandedDeliveryOutcome({
    workflowId,
    checkout,
    deliveryBranch,
    targetBranch,
    target,
    accepted,
    baseSha: isNonEmptyString(delivery.base_sha) ? delivery.base_sha : undefined,
    branchBase: isNonEmptyString(branch.base) ? branch.base : undefined,
  });
  if (proof.kind === "unproven") {
    return { kind: "unproven", violations: proof.violations, targetBranch, observedHeadSha: target };
  }
  return proof;
}

/**
 * The shared §4f landed-snapshot proof: the delivery line tip contains the
 * accepted snapshot and either sits on the target or connects to it through
 * the direct-ancestor, same-tree, normal-merge, first-parent squash or
 * delivery content routes. Both the terminal close and the rewrite recovery
 * call this one function, so a candidate the recovery accepts is the same
 * candidate the close later proves.
 */
export function proveLandedDelivery(input: {
  workflowId: string;
  checkout: string;
  deliveryBranch: string;
  targetBranch: string;
  target: string;
  accepted: string;
  baseSha?: string;
  branchBase?: string;
}): ValidationResult[] {
  const outcome = proveLandedDeliveryOutcome(input);
  return outcome.kind === "proven" ? [] : outcome.violations;
}

function proveLandedDeliveryOutcome(input: {
  workflowId: string;
  checkout: string;
  deliveryBranch: string;
  targetBranch: string;
  target: string;
  accepted: string;
  baseSha?: string;
  branchBase?: string;
}): DeliveryProofOutcome {
  const { workflowId, checkout, deliveryBranch, targetBranch, target, accepted, baseSha, branchBase } = input;
  const stopped = `record that outcome instead with 'mstar workflow resume --workflow ${workflowId} --status stopped --reason <why>'`;
  const unproven = (message: string, fix: string): DeliveryProofOutcome => ({
    kind: "unproven",
    violations: mergeUnproven(message, fix),
    targetBranch,
    observedHeadSha: target,
  });
  const hard = (message: string, fix: string): DeliveryProofOutcome => ({
    kind: "hard",
    violations: mergeUnproven(message, fix),
  });
  const tip = localLayerRefCommit(checkout, deliveryBranch);
  if (tip === undefined) {
    return unproven(
      `Workflow '${workflowId}' cannot prove its delivery merge: the delivery line ${deliveryBranch} has no local ref in ${checkout}, so its chain top cannot be shown to be on ${targetBranch} (${target})`,
      `Restore the delivery head ref local to the recorded checkout, then retry the close.`,
    );
  }
  const containsAccepted = gitAncestry(checkout, accepted, tip);
  if (containsAccepted === undefined) {
    return hard(
      `Workflow '${workflowId}' cannot prove its delivery merge: Git could not read the delivery line ${deliveryBranch} history between ${accepted} and tip ${tip} in ${checkout}, so whether the tip still contains the accepted layer is unknown`,
      `Fetch ${deliveryBranch} with its full history into ${checkout}, verify Git can read it, then retry; if the history is genuinely gone, ${stopped}.`,
    );
  }
  if (!containsAccepted) {
    return unproven(
      `Workflow '${workflowId}' cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} no longer contains the accepted delivery result ${accepted}, so the head ref was rewound past an accepted layer`,
      `Advance ${deliveryBranch} to a commit that contains ${accepted}, or record the close as stopped with 'mstar workflow resume --workflow ${workflowId} --status stopped --reason <why>'.`,
    );
  }
  const tipOnTarget = gitAncestry(checkout, tip, target);
  if (tipOnTarget === undefined) {
    return hard(
      `Workflow '${workflowId}' cannot prove its delivery merge: history between ${deliveryBranch} tip ${tip} and ${targetBranch} (${target}) could not be read in ${checkout}`,
      `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stopped}.`,
    );
  }
  if (tipOnTarget) return { kind: "proven" };
  const targetTree = gitRead(checkout, ["rev-parse", `${target}^{tree}`]);
  const tipTree = gitRead(checkout, ["rev-parse", `${tip}^{tree}`]);
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a recorded
  // base pin is authoritative: when it does not resolve in the checkout the delivered range
  // cannot be measured, so the close fails closed instead of using a weaker base or fallback.
  const pinnedBaseDeclared = isNonEmptyString(baseSha);
  const pinnedBase = pinnedBaseDeclared
    ? gitRead(checkout, ["rev-parse", "--verify", `${baseSha}^{commit}`])
    : undefined;
  const pinnedBaseUnresolved = pinnedBaseDeclared && pinnedBase === undefined;
  if (pinnedBaseUnresolved) {
    return hard(
      `Workflow '${workflowId}' cannot prove its delivery merge: the recorded delivery.base_sha pin ${String(baseSha)} does not resolve to a commit in ${checkout}, so the delivered range cannot be measured`,
      `Restore or fetch the pinned base commit into the recorded checkout, or repair the recorded delivery state, then retry; if the chain genuinely cannot land, ${stopped}.`,
    );
  }
  const acceptedTreeForRoute = gitRead(checkout, ["rev-parse", `${accepted}^{tree}`]);
  if (targetTree === undefined || tipTree === undefined || acceptedTreeForRoute === undefined) {
    return hard(
      `Workflow '${workflowId}' cannot prove its delivery merge: Git could not read the commit tree for ${deliveryBranch} tip ${tip}, accepted layer ${accepted}, or ${targetBranch} (${target}) in ${checkout}`,
      `Fetch the target and delivery refs into ${checkout}, verify Git can read their objects, then retry; if the chain genuinely cannot land, ${stopped}.`,
    );
  }
  const unreadableContent = (): DeliveryProofOutcome =>
    hard(
      `Workflow '${workflowId}' cannot prove its delivery merge: Git could not read the accepted delivery range between ${accepted} and ${targetBranch} (${target}) in ${checkout}, so whether the delivered paths are carried is unknown`,
      `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stopped}.`,
    );
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — route (d)
  // needs the delivered content itself, not an ancestry cheap positive: when the accepted
  // snapshot is already an ancestor of the target, its delivered range is taken from its
  // first parent. Every changed path must be carried at the target tip; a deleted path is
  // absent. This closes a merge that later deleted a delivered path.
  const acceptedContentOnTarget = (): "carried" | "dropped" | "unreadable" => {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the
    // delivered range is everything the delivery line added since its base, so every layer is
    // checked. A pinned delivery.base_sha is authoritative; a moving branch.base ref that has
    // already swallowed accepted collapses the range and proves nothing.
    let entries: Array<{ status: string; path: string }> | undefined;
    if (pinnedBase !== undefined) {
      const pinFork = gitRead(checkout, ["merge-base", pinnedBase, accepted]);
      if (pinFork === undefined) return "unreadable";
      if (pinFork === accepted && pinnedBase !== accepted) return "dropped";
      entries = acceptedRangeEntries(checkout, pinFork, accepted);
      if (entries === undefined) return "unreadable";
    } else if (isNonEmptyString(branchBase)) {
      const resolvedBase = registeredBaseCommit(checkout, branchBase);
      if (resolvedBase !== undefined) {
        const baseFork = gitRead(checkout, ["merge-base", resolvedBase, accepted]);
        if (baseFork === undefined) return "unreadable";
        if (baseFork === accepted && resolvedBase !== accepted) return "dropped";
        entries = acceptedRangeEntries(checkout, baseFork, accepted);
        if (entries === undefined) return "unreadable";
      }
    }
    if (entries === undefined) {
      const acceptedFork = gitRead(checkout, ["merge-base", target, accepted]);
      if (acceptedFork === undefined) return "unreadable";
      if (acceptedFork !== accepted) {
        entries = acceptedRangeEntries(checkout, acceptedFork, accepted);
      } else {
        const parents = gitRead(checkout, ["rev-list", "--parents", "-n", "1", accepted])?.trim().split(/\s+/);
        if (parents === undefined) return "unreadable";
        entries = parents.length < 2 ? [] : acceptedRangeEntries(checkout, parents[1]!, accepted);
      }
    }
    if (entries === undefined) return "unreadable";
    for (const entry of entries) {
      const carried = treeEntryAt(checkout, target, entry.path);
      if (entry.status === "D") {
        if (carried !== undefined) return "dropped";
        continue;
      }
      const delivered = treeEntryAt(checkout, accepted, entry.path);
      if (delivered === undefined || carried === undefined) return "dropped";
      if (carried.mode !== delivered.mode || carried.object !== delivered.object) return "dropped";
    }
    return "carried";
  };
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the tip
  // carries the CURRENT target's exact tree (a reconciliation merge or a recorded
  // same-tree successor); a side branch sharing that tree has no target ancestor and
  // is not this delivery's landing.
  const targetAncestorOfTip = gitAncestry(checkout, target, tip);
  if (targetAncestorOfTip === undefined) {
    return hard(
      `Workflow '${workflowId}' cannot prove its delivery merge: history between ${targetBranch} (${target}) and ${deliveryBranch} tip ${tip} could not be read in ${checkout}`,
      `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stopped}.`,
    );
  }
  if (targetTree === tipTree && targetAncestorOfTip) {
    const content = acceptedContentOnTarget();
    if (content === "carried") return { kind: "proven" };
    if (content === "unreadable") return unreadableContent();
    return unproven(
      `Workflow '${workflowId}' cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} carries ${targetBranch} (${target})'s exact tree, but the accepted delivery content is not carried by ${targetBranch}, so the delivered paths were dropped`,
      `Restore the accepted delivery content on ${targetBranch} and land it again through the provider, then retry; if the chain genuinely cannot land, ${stopped}.`,
    );
  }
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — a normal
  // merge landing: the tip carries the accepted snapshot, the target strictly contains that
  // snapshot, and the target carries every delivered path, so independent target work before
  // the landing still closes, with or without a recorded same-tree successor.
  if (accepted !== target && acceptedTreeForRoute === tipTree) {
    const acceptedOnTarget = gitAncestry(checkout, accepted, target);
    if (acceptedOnTarget === undefined) {
      return hard(
        `Workflow '${workflowId}' cannot prove its delivery merge: history between accepted layer ${accepted} and ${targetBranch} (${target}) could not be read in ${checkout}`,
        `Fetch ${deliveryBranch} and ${targetBranch} with their full history into ${checkout}, verify Git can read them, then retry; if the chain genuinely cannot land, ${stopped}.`,
      );
    }
    if (acceptedOnTarget) {
      const content = acceptedContentOnTarget();
      if (content === "carried") return { kind: "proven" };
      if (content === "unreadable") return unreadableContent();
    }
  }
  const fork = gitRead(checkout, ["merge-base", target, tip]);
  // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — only a
  // mainline commit can carry the squash: a side branch's snapshot is not this delivery, and a
  // merge's tree aggregates its parents rather than one delivery.
  const candidates = fork === undefined
    ? undefined
    : gitRead(checkout, ["log", "--no-merges", "--first-parent", "--ancestry-path", "--format=%H %T", `${fork}..${target}`]);
  if (fork !== undefined && candidates !== undefined) {
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the range
    // above EXCLUDES the fork; a fork that is itself a non-merge first-parent commit
    // carrying the tip's tree is the already-landed snapshot and must count too.
    const forkParents = gitRead(checkout, ["rev-list", "--parents", "-n", "1", fork])?.trim().split(/\s+/);
    const forkTree = gitRead(checkout, ["rev-parse", `${fork}^{tree}`]);
    // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the fork
    // must be ON the target's first-parent line; reachability through a merged side branch is
    // not a landing. An unreadable chain fails closed.
    const firstParentChain = gitRead(checkout, ["rev-list", "--first-parent", target]);
    if (forkParents === undefined || forkTree === undefined || firstParentChain === undefined) {
      return hard(
        `Workflow '${workflowId}' cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} is not on ${targetBranch} (${target}), and the fork ${fork} or ${targetBranch}'s first-parent chain could not be read in ${checkout}, so the landed chain is unproven`,
        `Fetch the target and delivery refs into ${checkout}, verify Git can read their history, then retry; if the chain genuinely cannot land, ${stopped}.`,
      );
    }
    const forkOnFirstParent = firstParentChain.split("\n").includes(fork);
    const forkCarries = forkParents.length <= 2 && forkTree === tipTree && forkOnFirstParent;
    const carried = forkCarries || candidates.split("\n").some((line) => line.split(" ")[1] === tipTree);
    if (carried) {
      const content = acceptedContentOnTarget();
      if (content === "carried") return { kind: "proven" };
      if (content === "unreadable") return unreadableContent();
      return unproven(
        `Workflow '${workflowId}' cannot prove its delivery merge: a first-parent commit on ${targetBranch} (${target}) carries the delivery tip ${tip}'s exact tree, but the accepted delivery content is not carried at the ${targetBranch} tip, so the delivered paths were dropped`,
        `Restore the accepted delivery content on ${targetBranch} and land it again through the provider, then retry; if the chain genuinely cannot land, ${stopped}.`,
      );
    }
    return unproven(
      `Workflow '${workflowId}' cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} is not on ${targetBranch} (${target}), and no non-merge commit on ${targetBranch}'s first-parent line after the fork carries the same tree, so the iteration's landed chain is unproven`,
      `Land ${deliveryBranch} on ${targetBranch} through the provider and fetch the target into the recorded checkout (a merge/fast-forward ancestor, a squash commit with the delivery tip's exact tree, or a delivery tip whose tree equals the target and whose accepted content is carried at the target tip proves the close), then retry; if the chain genuinely cannot land, ${stopped}.`,
    );
  }
  return hard(
    `Workflow '${workflowId}' cannot prove its delivery merge: the delivery line ${deliveryBranch} tip ${tip} is not on ${targetBranch} (${target}), and its fork, delivery tree or target history could not be read in ${checkout}, so the landed chain is unproven`,
    `Fetch the target and delivery refs into ${checkout}, verify Git can read their history, then retry; if the chain genuinely cannot land, ${stopped}.`,
  );
}

/**
 * The workflow-owned layer ref spelling: the short `iteration-stack/<workflow-id>/sNN`
 * name, or its ONE permitted local qualified form `refs/heads/<same>`. Any other
 * spelling — a revision expression, a remote ref, a foreign branch — names no
 * layer this workflow owns and canonicalizes to `undefined`.
 */
export function canonicalLayerRef(workflowId: string, value: string): string | undefined {
  const prefix = "refs/heads/";
  if (value.startsWith("refs/") && !value.startsWith(prefix)) return undefined;
  const short = value.startsWith(prefix) ? value.slice(prefix.length) : value;
  const escaped = workflowId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^iteration-stack/${escaped}/s\\d+$`).test(short) ? short : undefined;
}

/** The exact commit one local layer ref names: an exact ref lookup, never a revision expression. */
export function localLayerRefCommit(path: string, layerRef: string): string | undefined {
  const oid = gitRead(path, ["show-ref", "--verify", "--hash", `refs/heads/${layerRef}`]);
  return oid === undefined || oid === "" ? undefined : oid;
}

/**
 * The recorded delivery worktree: a readable linked checkout, detached (never
 * on a branch), clean, and with HEAD exactly at the layer ref this completion
 * publishes. A branch-attached checkout is refused because a delivery workspace
 * carries no branch identity — the layer ref is the only ref that moves.
 */
export function assertDetachedDeliveryCheckout(anchors: DeliveryAnchors, subject: string, expectedHead: string): GitCheckout {
  const checkout = gitCheckout(anchors.worktreePath);
  if (checkout === undefined) {
    throw deliveryDiverged(
      `${subject} delivery worktree ${anchors.worktreePath} is not a readable Git worktree`,
      { subject, worktree_path: anchors.worktreePath },
    );
  }
  const attached = gitRead(anchors.worktreePath, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (attached !== undefined) {
    throw deliveryDiverged(
      `${subject} delivery worktree ${anchors.worktreePath} is on branch ${attached} \u2014 a delivery worktree is never branch-attached. Recreate it detached at the delivery head ref and retry.`,
      { subject, worktree_path: anchors.worktreePath, branch: attached },
    );
  }
  if (checkout.head !== expectedHead) {
    throw deliveryDiverged(
      `${subject} delivery worktree ${anchors.worktreePath} HEAD ${checkout.head} is not the layer ref commit ${expectedHead} \u2014 the merge and the layer ref it publishes must be the same commit`,
      { subject, worktree_path: anchors.worktreePath, head: checkout.head, expected: expectedHead },
    );
  }
  if (checkout.operation !== undefined || !checkout.clean) {
    throw deliveryUnresolved(
      `${subject} delivery worktree ${anchors.worktreePath} ${
        checkout.operation === undefined ? "has uncommitted changes" : `has an unfinished ${checkout.operation}`
      } \u2014 finish or abort it, then retry`,
      { subject, operation: checkout.operation, head: checkout.head },
    );
  }
  return checkout;
}

/* see docs/specs/architecture/store-authority.md - ------------------------------------------------------------------------ *
 * § Prepare amendment component identity (shared with the ACTIVE route)
 * ------------------------------------------------------------------------ */

/**
 * The `plan_parallelism` vocabulary is owned by the kernel contract
 * (`kernel/workflow-policy.ts`): the ACTIVE DB route, the file route and the
 * command transport's published enum all read that one tuple. Re-exported here
 * so the workflow domain's public surface keeps resolving it.
 */
export { PLAN_PARALLELISM_VALUES, type PlanParallelism } from "../../kernel/workflow-policy.js";

/**
 * The stable identity of one amendment component, as BOTH authority routes
 * report it (`recovery.applied`, `unresolved[].component`): the transports
 * consume ONE component vocabulary whether the effect was committed on the
 * supported file route or on the ACTIVE DB route (E08).
 */
export function prepareAmendmentComponent(
  kind: "append" | "correct-plan-file" | "delivery-worktree" | "execution-policy",
  value: string,
): string {
  return kind === "append" ? `append plan ${value}` : kind === "correct-plan-file" ? `correct-plan-file ${value}` : `${kind} ${value}`;
}

