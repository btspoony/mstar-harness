import { createHash } from "node:crypto";
import { openStore, type StoreContext, type StoreDb, type StoreHandle } from "../kernel/store-db.js";
import { DocumentError, getDocument, listDocuments, type DocumentDetail, type DocumentFailure } from "../kernel/documents.js";
import type { StoreRootKind } from "../kernel/store-roots.js";
import { isPlainObject } from "../kernel/coordination-primitives.js";
import { parseDocumentFrontmatter } from "../kernel/document-frontmatter.js";
import { validateCompassFrontmatter } from "../domains/workflow/iteration.js";
import { readExecutionState, type ExecutionState } from "../domains/workflow/execution-store.js";
import { rowPlanId, validatePlanRow, validateWorkflowEntry } from "../domains/workflow/status.js";
import { resolveCurrentAuthority } from "../kernel/uow.js";
import {
  deliveryBranchOf,
  LEGACY_WORKTREE_PATH_CODE,
  validateIntegrationMergeLease,
  validateWorkflowSnapshot,
  WORKFLOW_LIFECYCLE_STATUSES,
  WORKFLOW_LIFECYCLE_TYPES,
  WORKFLOW_TERMINAL_STATUSES,
} from "../domains/workflow/workflow.js";
/** Projection payload/format version (contract §5). A bump invalidates every
 * published generation: the refresh discards the old rows and rebuilds. */
export const PROJECTION_FORMAT_VERSION = 4;

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - Root execution source, resolved under the harness root. */

/** Freshness contract §6 exposes: the published generation is current, a
 * failed read retained an older one (stale), or nothing valid was ever
 * published (unavailable). */
export type ProjectionFreshness = "current" | "stale" | "unavailable";
export type ProjectionSourceState = "ok" | "missing" | "invalid" | "inaccessible";
export type ProjectionSourceKind = "root" | "workflow" | "compass";

/**
 * One named source diagnostic (contract §6: only the source key, the reason
 * token and a safe message -- never file content, never a credential/session
 * payload). `reason` is the source state for a failed read, `changed-during-read`
 * when the observed bytes moved while the capture was being validated, or
 * `source-changing` when the source set itself moved before publication.
 */
export type SourceDiagnostic = { sourceKey: string; reason: string; message: string };

/** Read disclosure for one projected source -- mirrors `projection_sources`
 * (no absolute path: the stored/ reported location is the root + relative). */
export type ProjectionSourceDigest = {
  sourceKey: string;
  kind: ProjectionSourceKind;
  rootKind: StoreRootKind;
  relativePath: string;
  sha256: string | null;
  state: ProjectionSourceState;
  diagnostic: string | null;
  declared: boolean;
};

export type ProjectedWorkflow = {
  id: string;
  type: string;
  status: string;
  phase: string | null;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: string | null;
  branchBase: string | null;
  branchSource: string | null;
  branchTarget: string | null;
  /** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - True while the root active-workflow register still lists this workflow. */
  activeRegistration: boolean;
};

export type ProjectedPlan = {
  workflowId: string;
  planId: string;
  status: string | null;
  /** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The row's reported progress summary (`coordination.progress.summary`). */
  progress: string | null;
  /** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The workflow phase this row ran under -- the JSON has no per-row phase. */
  phase: string | null;
  doneAt: string | null;
  inputPinCommit: string | null;
};

export type ProjectedLease = {
  workflowId: string;
  planId: string | null;
  kind: "integration-merge";
  holder: string | null;
  worktreePath: string | null;
  expiresAt: string | null;
};

export type ProjectedCompass = {
  iterationId: string;
  summary: string | null;
  milestonesJson: string;
  /** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - Plan ids the compass frontmatter declares (the authored membership record). */
  plans: string[];
  startedAt: string | null;
  endedAt: string | null;
  status: string | null;
};

export type ProjectionRows = {
  workflows: ProjectedWorkflow[];
  plans: ProjectedPlan[];
  leases: ProjectedLease[];
  compasses: ProjectedCompass[];
};


/**
 * A validated read of the whole source set, taken outside any transaction.
 * `blocked` means at least one source problem makes this capture unpublishable;
 * `rows` then holds only the sources that were read cleanly.
 *
 * `executionRevision` is the execution store's own counter and the only CAS
 * this capture claims.
 */
export type ProjectionCapture = {
  formatVersion: number;
  executionRevision: number | null;
  sources: ProjectionSourceDigest[];
  rows: ProjectionRows;
  diagnostics: SourceDiagnostic[];
  sourceSetHash: string;
  blocked: boolean;
 
};

/** The projection metadata contract §6 exposes on every read. */
export type ProjectionMetadata = {
  generation: number | null;
  freshness: ProjectionFreshness;
  builtAt: string | null;
  checkedAt: string;
  diagnostics: SourceDiagnostic[];
};

/**
 * `refreshProjections` / `publishProjectionCapture` result: §6 metadata plus
 * the observed source digests and the keys that moved since the published
 * generation. `sourceSetHash`/`sources` describe the sources THIS attempt
 * read (equal to the published generation's only when the attempt published
 * or adopted it); `builtAt` is always the retained generation's build time,
 * so a stale report never claims a newer projection than the store holds.
 */
export type RefreshReport = ProjectionMetadata & {
  /** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - True when this call inserted a NEW generation row set. */
  published: boolean;
  sourceSetHash: string;
  sources: ProjectionSourceDigest[];
  changedKeys: string[];
};

export type ProjectionErrorCode =
  | "projection.schema-outdated"
  | "projection.invalid-capture"
  | "projection.source-stale";

export class ProjectionError extends Error {
  readonly code: ProjectionErrorCode;

  constructor(code: ProjectionErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "ProjectionError";
    this.code = code;
  }
}

// see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - ---------------------------------------------------------------------------
// Source discovery and reads
// ---------------------------------------------------------------------------


type SourceSpec = { sourceKey: string; kind: ProjectionSourceKind; rootKind: StoreRootKind; relativePath: string; declared: boolean };

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - Canonical source key: `<kind>:<root_kind>:<relative path>`. Stable across
 * refreshes and independent of where the root happens to be mounted. */
function sourceKeyOf(kind: ProjectionSourceKind, rootKind: StoreRootKind, relativePath: string): string {
  return `${kind}:${rootKind}:${relativePath}`;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

async function readExecutionRevision(context: StoreContext): Promise<number | null> {
  const handle = await openStore(context, "read");
  try {
    const row = handle.db.prepare("select revision from store_meta where id = 1").get() as { revision?: unknown } | undefined;
    return typeof row?.revision === "number" ? row.revision : null;
  } finally {
    handle.close();
  }
}

function iterationOf(path: string): string {
  const parts = path.split("/");
  return parts.length < 2 ? "" : (parts[parts.length - 2] as string);
}

// see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - ---------------------------------------------------------------------------
// Derived rows (shared validators/parsers, no forks)
// ---------------------------------------------------------------------------

/**
 * Snapshot read acceptance mirrors the canonical reader's one permitted
 * migration diagnostic: a v1 `control_worktree_path` alias is accepted while
 * every other violation refuses the source.
 * see docs/specs/architecture/store-authority.md
 */
/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - Body text of a `## <heading>` section (up to the next `##` heading). */
function sectionText(body: string, heading: string): string | null {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${heading}\\s*$`).test(line));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s+/.test(line));
  const text = (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
  return text === "" ? null : text;
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - First non-heading paragraph of a document body -- the compass narrative summary. */
function firstParagraph(body: string): string | null {
  for (const block of body.split(/\r?\n\s*\r?\n/)) {
    const text = block
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
      .join(" ");
    if (text !== "") return text;
  }
  return null;
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - Milestone rows of a compass `## Milestones` markdown table. */
function parseMilestoneTable(body: string): Array<{ milestone: string; target: string | null; status: string | null }> {
  const section = sectionText(body, "Milestones");
  if (section === null) return [];
  const rows: Array<{ milestone: string; target: string | null; status: string | null }> = [];
  for (const line of section.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length < 2) continue;
    if (cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue;
    if (cells[0]?.toLowerCase() === "milestone") continue;
    if (cells[0] === undefined || cells[0] === "") continue;
    rows.push({
      milestone: cells[0],
      target: cells[1] === undefined || cells[1] === "" ? null : cells[1],
      status: cells[2] === undefined || cells[2] === "" ? null : cells[2],
    });
  }
  return rows;
}

function deriveCompass(iterationId: string, document: DocumentDetail): ProjectedCompass | { diagnostic: string } {
  let frontmatter: Record<string, unknown>;
  try {
    frontmatter = parseDocumentFrontmatter(document.frontmatterText, document.path, "flat");
  } catch {
    return { diagnostic: "invalid: compass frontmatter is not parseable" };
  }
  const gate = validateCompassFrontmatter(frontmatter);
  if (!gate.ok) return { diagnostic: `invalid: ${gate.violations.map((violation) => violation.code).join(", ")}` };
  const body = document.body;
  return {
    iterationId,
    summary: firstParagraph(body),
    milestonesJson: JSON.stringify(parseMilestoneTable(body)),
    // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The authored membership record: the frontmatter validator already admits
    // the string-array member, so the non-empty strings are the declared ids.
    plans: Array.isArray(frontmatter.plans)
      ? frontmatter.plans.filter((plan): plan is string => typeof plan === "string" && plan !== "")
      : [],
    startedAt: text(frontmatter.start_date),
    endedAt: text(frontmatter.end_date),
    status: text(frontmatter.status),
  };
}

// see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------



/**
 * Read, validate and fingerprint the whole source set without writing
 * anything. Source I/O happens here, outside publication's transaction; the
 * fingerprint is recorded provenance, not a publication re-verification gate.
 * A compass is discovered under the iterations root AND read through each
 * actively registered iteration's recorded `compass_ref`, which may name a file
 * that root does not walk.
 */
export async function captureProjectionSources(context: StoreContext): Promise<ProjectionCapture> {
  // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The ACTIVE execution DB is the only execution-SOURCE authority; the retired
  // file route is gone, so an authority that cannot be established refuses out
  // of `resolveCurrentAuthority` instead of falling back to leftover JSON.
  await resolveCurrentAuthority(context);
  return captureExecutionProjectionSources(context);
}
function safeExecutionAuthorityError(error: unknown): string {
  const name = error instanceof Error ? error.constructor.name : "UnknownError";
  const safeName = /^[A-Za-z_$][A-Za-z0-9_$]{0,79}$/.test(name) ? name : "UnknownError";
  return `execution authority unreadable (${safeName})`;
}

async function captureExecutionProjectionSources(context: StoreContext): Promise<ProjectionCapture> {
  const capturedExecutionRevision = await readExecutionRevision(context);
  let servedGraph: ExecutionState;
  try {
    servedGraph = (await readExecutionState(context)).data;
  } catch (error) {
    const sourceKey = sourceKeyOf("root", "harness", "execution/registry");
    const message = safeExecutionAuthorityError(error);
    const sources: ProjectionSourceDigest[] = [];
    const rows: ProjectionRows = { workflows: [], plans: [], leases: [], compasses: [] };
    return {
      formatVersion: PROJECTION_FORMAT_VERSION,
      executionRevision: capturedExecutionRevision,
      sources,
      rows,
      diagnostics: [{ sourceKey, reason: "invalid", message }],
      sourceSetHash: computeSourceSetHash(sources),
      blocked: true,
    };
  }
  const handle = await openStore(context, "read");
  try {
    const db = handle.db;
    const sources: ProjectionSourceDigest[] = [];
    const diagnostics: SourceDiagnostic[] = [];
    const rows: ProjectionRows = { workflows: [], plans: [], leases: [], compasses: [] };
    const recordInvalid = (sourceSpec: SourceSpec, content: string, message: string, readState: "ok" | "invalid" = "ok"): void => {
      const sha256 = readState === "invalid" ? null : createHash("sha256").update(content, "utf8").digest("hex");
      sources.push({ sourceKey: sourceSpec.sourceKey, kind: sourceSpec.kind, rootKind: sourceSpec.rootKind, relativePath: sourceSpec.relativePath, sha256, state: "invalid", diagnostic: message, declared: true });
      diagnostics.push({ sourceKey: sourceSpec.sourceKey, reason: "invalid", message });
    };
    const record = (sourceSpec: SourceSpec, content: string, shaText = content): void => {
      const sha256 = createHash("sha256").update(shaText, "utf8").digest("hex");
      sources.push({ sourceKey: sourceSpec.sourceKey, kind: sourceSpec.kind, rootKind: sourceSpec.rootKind, relativePath: sourceSpec.relativePath, sha256, state: "ok", diagnostic: null, declared: sourceSpec.declared });
    };
    const spec = (kind: ProjectionSourceKind, rel: string): SourceSpec => ({
      sourceKey: sourceKeyOf(kind, "harness", rel), kind, rootKind: "harness", relativePath: rel, declared: true,
    });
    const registry = db.prepare("select workflow_id, entry_json from execution_registry order by workflow_id").all() as Array<{ workflow_id: string; entry_json: string }>;
    const registrySpec = spec("root", "execution/registry");
    const malformedRegistryJson = registry.some((item) => {
      try {
        JSON.parse(item.entry_json);
        return false;
      } catch {
        return true;
      }
    });
    const invalidRegistryEntry = registry.find((item) => {
      try {
        const entry: unknown = JSON.parse(item.entry_json);
        return !isPlainObject(entry) || entry.id !== item.workflow_id || !validateWorkflowEntry(entry).ok;
      } catch {
        return false;
      }
    });
    if (malformedRegistryJson) recordInvalid(registrySpec, JSON.stringify(registry), "invalid: execution registry contains malformed entry JSON", "invalid");
    else if (invalidRegistryEntry) recordInvalid(registrySpec, JSON.stringify(registry), "invalid: execution registry contains mismatched or domain-invalid entry JSON");
    else record(registrySpec, JSON.stringify(registry));
    const graphWorkflows = servedGraph.workflows;
    const servedWorkflowIds = graphWorkflows.map((workflow) => workflow.state.id);
    const registryIds = new Set(servedWorkflowIds);
    const servedWorkflowById = new Map(graphWorkflows.map((workflow) => [workflow.state.id, workflow]));
    const workflows = servedWorkflowIds.length === 0
      ? []
      : selectWhereIn<{ workflow_id: string; state_json: string }>(
          db,
          (placeholders) => `select workflow_id, state_json from execution_workflows where workflow_id in (${placeholders}) order by workflow_id`,
          servedWorkflowIds,
          (id) => [id],
        );
    const workflowIds = new Set(workflows.map((item) => item.workflow_id));
    // One header check for BOTH arms: a workflow header owns no `plans` rows and
    // no `integration_merge_lease`, so the validator gets the header-only
    // document; a field the header lacks is optional in the schema and stays absent.
    // see docs/specs/architecture/store-authority.md
    const headerViolations = (state: Record<string, unknown>) =>
      validateWorkflowSnapshot({ ...state, plans: [] }).violations
        .filter((violation) => violation.code !== LEGACY_WORKTREE_PATH_CODE);
    for (const item of registry) {
      if (!workflowIds.has(item.workflow_id)) {
        const sourceKey = sourceKeyOf("root", "harness", "execution/registry");
        diagnostics.push({ sourceKey, reason: "invalid", message: `invalid: registry membership has no workflow row (${item.workflow_id})` });
      }
    }
    for (const item of workflows) {
      const workflowSpec = spec("workflow", `execution/workflows/${item.workflow_id}`);
      let state: unknown;
      try { state = JSON.parse(item.state_json); } catch {
        recordInvalid(workflowSpec, item.state_json, "invalid: workflow state is not valid JSON", "invalid");
        continue;
      }
      if (!isPlainObject(state) || state.id !== item.workflow_id || !WORKFLOW_LIFECYCLE_TYPES.includes(state.type as never) || !WORKFLOW_LIFECYCLE_STATUSES.includes(state.status as never)) {
        recordInvalid(workflowSpec, item.state_json, "invalid: workflow state has an invalid object, type, or status");
        continue;
      }
      const servedWorkflow = servedWorkflowById.get(item.workflow_id);
      if (!servedWorkflow) {
        recordInvalid(workflowSpec, item.state_json, "invalid: served workflow is missing from the execution authority graph");
        continue;
      }
      const projectionState = servedWorkflow.state;
      const workflowErrors = headerViolations(projectionState);
      if (workflowErrors.length > 0) {
        recordInvalid(workflowSpec, item.state_json, `invalid: workflow state failed validation (${workflowErrors.map((violation) => violation.code).join(", ")})`);
        continue;
      }
      record(workflowSpec, item.state_json);
      const branch = isPlainObject(projectionState.branch) ? projectionState.branch : {};
      rows.workflows.push({
        id: item.workflow_id, type: projectionState.type as ProjectedWorkflow["type"], status: projectionState.status as string,
        phase: text(projectionState.phase), startedAt: text(projectionState.started_at), endedAt: text(projectionState.ended_at), updatedAt: text(projectionState.updated_at),
        // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The projected `branch_source` column carries the DELIVERY branch under
        // whatever spelling the row uses (`deliveryBranchOf` is the one resolver);
        // the column and DTO field names stay as they are, so the projection
        // schema is unchanged. `branch_base` now fills for a plan too (the branch
        // the workflow was created from).
        branchBase: text(branch.base), branchSource: text(deliveryBranchOf(branch)), branchTarget: text(branch.target),
        activeRegistration: registryIds.has(item.workflow_id),
      });
    }
    const workflowPhases = new Map(rows.workflows.map((workflow) => [workflow.id, workflow.phase]));
    // C3: a TERMINAL iteration workflow joins the projection even though it has
    // left the active registry — the served graph lists it in
    // `terminalUnregistered`/`terminalAdoptions`, and the iteration views must
    // still find its workflow row to answer the execution state. Terminal PLAN
    // workflows do not widen the projection, so the workflows list keeps its
    // active-registration membership.
    //
    // Retention: EVERY historical terminal header is read and projected — no
    // pruning rule and no depth knob. The cost is linear in the store's whole
    // terminal history, paid by every refresh that reads it; that growth is an
    // accepted limit, not a defect to bound here. See
    // docs/adr/implemented/architecture/2026-11-12-low-sweep-accepted-limits.md
    const terminalGraphIds = [
      ...(servedGraph.terminalUnregistered ?? []),
      ...(servedGraph.terminalAdoptions ?? []),
    ].map((entry) => entry.id);
    const terminalHeaders =
      terminalGraphIds.length === 0
        ? []
        : selectWhereIn<{ workflow_id: string; state_json: string }>(
            db,
            (placeholders) => `select workflow_id, state_json from execution_workflows where workflow_id in (${placeholders}) order by workflow_id`,
            terminalGraphIds,
            (id) => [id],
          );
    for (const item of terminalHeaders) {
      const workflowSpec = spec("workflow", `execution/workflows/${item.workflow_id}`);
      let state: unknown;
      try { state = JSON.parse(item.state_json); } catch {
        recordInvalid(workflowSpec, item.state_json, "invalid: terminal workflow state is not valid JSON", "invalid");
        continue;
      }
      if (
        !isPlainObject(state) ||
        state.id !== item.workflow_id ||
        state.type !== "iteration" ||
        state.status !== "completed" && state.status !== "stopped" && state.status !== "failed"
      ) {
        // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - Not a terminal iteration (or unreadable): the projection stays
        // registry-only for it, exactly as before.
        if (!isPlainObject(state) || state.type === "iteration") {
          recordInvalid(workflowSpec, item.state_json, "invalid: terminal workflow state has an invalid object, type, or status");
        }
        continue;
      }
      // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The SAME header check the active arm applies (I-000911): a corrupt
      // terminal branch or timestamp is recorded invalid instead of projecting.
      // Nothing is dropped for being old — the active-only fields the check
      // would need are fields a terminal header never had, and the schema makes
      // them optional, so a row written before they existed still passes.
      const terminalErrors = headerViolations(state);
      if (terminalErrors.length > 0) {
        recordInvalid(workflowSpec, item.state_json, `invalid: terminal workflow state failed validation (${terminalErrors.map((violation) => violation.code).join(", ")})`);
        continue;
      }
      record(workflowSpec, item.state_json);
      const branch = isPlainObject(state.branch) ? state.branch : {};
      rows.workflows.push({
        id: item.workflow_id, type: "iteration", status: state.status as string,
        phase: text(state.phase), startedAt: text(state.started_at), endedAt: text(state.ended_at), updatedAt: text(state.updated_at),
        branchBase: text(branch.base), branchSource: text(deliveryBranchOf(branch)), branchTarget: text(branch.target),
        activeRegistration: false,
      });
    }
    const servedPlanIdsByWorkflow = new Map(graphWorkflows.map((workflow) => [workflow.state.id, new Set(workflow.plans.map((plan) => plan.plan.id))]));
    const servedIntegrationLeaseIds = new Set(graphWorkflows.filter((workflow) => workflow.integrationLease !== null).map((workflow) => workflow.state.id));
    const plans = servedWorkflowIds.length === 0
      ? []
      : selectWhereIn<{ workflow_id: string; plan_id: string; revision: number; state_json: string; coordination_json: string }>(
          db,
          (placeholders) => `select workflow_id, plan_id, revision, state_json, coordination_json from execution_plans where workflow_id in (${placeholders}) order by workflow_id, plan_id`,
          servedWorkflowIds,
          (id) => [id],
        );
    for (const row of plans) {
      if (!servedPlanIdsByWorkflow.get(row.workflow_id)?.has(row.plan_id)) continue;
      const sourceSpec = spec("workflow", `execution/plans/${row.workflow_id}/${row.plan_id}`);
      let state: unknown;
      let coordination: unknown;
      try {
        state = JSON.parse(row.state_json);
        coordination = JSON.parse(row.coordination_json);
      } catch {
        recordInvalid(sourceSpec, `${row.state_json}\u0000${row.coordination_json}`, "invalid: plan state or coordination is not valid JSON", "invalid");
        continue;
      }
      const plan = isPlainObject(state) ? { ...state, coordination } : state;
      const validation = validatePlanRow(plan);
      if (!isPlainObject(coordination) || !validation.ok) {
        const codes = validation.violations.map((item) => item.code);
        recordInvalid(sourceSpec, `${row.state_json}\u0000${row.coordination_json}`, `invalid: plan state or coordination failed validation${codes.length ? ` (${codes.join(", ")})` : ""}`);
        continue;
      }
      const planState = state as Record<string, unknown>;
      const planId = rowPlanId(planState);
      if (!planId || planId !== row.plan_id) {
        recordInvalid(sourceSpec, `${row.state_json}\u0000${row.coordination_json}`, "invalid: plan state id does not match its execution_plans key");
        continue;
      }
      const authorityPlanView = servedWorkflowById.get(row.workflow_id)?.plans.find((view) => view.plan.id === row.plan_id);
      if (!authorityPlanView) {
        recordInvalid(sourceSpec, `${row.state_json}\u0000${row.coordination_json}`, "invalid: served plan is missing from the execution authority graph");
        continue;
      }
      const inputPinCommit = authorityPlanView.frozenInput?.commit ?? null;
      record(sourceSpec, `${row.state_json}\u0000${row.coordination_json}`, `${row.state_json}\u0000${row.coordination_json}`);
      const mappedCoordination = authorityPlanView.coordination;
      const progressSummary = isPlainObject(mappedCoordination) && isPlainObject(mappedCoordination.progress) ? mappedCoordination.progress.summary : null;
      rows.plans.push({ workflowId: row.workflow_id, planId, status: text(authorityPlanView.plan.status), progress: text(progressSummary), phase: workflowPhases.get(row.workflow_id) ?? null, doneAt: text(authorityPlanView.plan.done_at), inputPinCommit });
    }
    const registeredIterations = new Set(
      rows.workflows
        .filter((workflow) => workflow.type === "iteration" && workflow.activeRegistration)
        .map((workflow) => workflow.id),
    );
    const terminalIterations = new Set(
      rows.workflows
        .filter(
          (workflow) =>
            workflow.type === "iteration" &&
            !workflow.activeRegistration &&
            (WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(workflow.status),
        )
        .map((workflow) => workflow.id),
    );
    const historicalIteration = (iterationId: string, lifecycle: string | undefined): boolean =>
      !registeredIterations.has(iterationId) &&
      (lifecycle === "archived" || lifecycle === "superseded" || terminalIterations.has(iterationId));
    const compassRootKind: StoreRootKind = "iterations";
    const compassFailures: DocumentFailure[] = [];
    const compassDocuments = listDocuments(context, {
      rootKinds: ["iterations"],
      onFailure: (failure) => compassFailures.push(failure),
    });
    for (const failure of compassFailures) {
      const sourceKey = sourceKeyOf("compass", compassRootKind, failure.path);
      const message = `${failure.code}: ${failure.message}`;
      sources.push({ sourceKey, kind: "compass", rootKind: compassRootKind, relativePath: failure.path, sha256: null, state: "inaccessible", diagnostic: message, declared: true });
      diagnostics.push({ sourceKey, reason: "inaccessible", message });
    }
    // see docs/knowledge/architecture-patterns/stored-authority-pointer-traps.md
    const registeredCompassRefs = new Map<string, string>();
    for (const iterationId of registeredIterations) {
      const compassRef = text(servedWorkflowById.get(iterationId)?.state.compass_ref);
      if (compassRef !== null) registeredCompassRefs.set(iterationId, compassRef);
    }
    const discoveredCompassPaths = new Set<string>();
    const discoveredCompasses: ProjectedCompass[] = [];
    for (const document of compassDocuments) {
      if (document.documentKind !== "compass") continue;
      const iterationId = document.iterationId ?? iterationOf(document.path);
      discoveredCompassPaths.add(document.path);
      const sourceKey = sourceKeyOf("compass", compassRootKind, document.path);
      const baseSource = { sourceKey, kind: "compass" as const, rootKind: compassRootKind, relativePath: document.path, declared: true };
      let detail: DocumentDetail;
      try {
        detail = getDocument(context, { rootKind: document.rootKind, path: document.path });
      } catch (error) {
        if (error instanceof DocumentError && error.code === "document.missing" && historicalIteration(iterationId, document.lifecycle)) continue;
        const code = error instanceof DocumentError ? error.code : "document.unreadable";
        const diagnostic = `${code}: ${error instanceof Error ? error.message : String(error)}`;
        sources.push({ ...baseSource, sha256: document.sha256, state: "inaccessible", diagnostic });
        diagnostics.push({ sourceKey, reason: "inaccessible", message: diagnostic });
        continue;
      }
      const parsed = deriveCompass(iterationId, detail);
      if ("diagnostic" in parsed) {
        sources.push({ ...baseSource, sha256: detail.sha256, state: "invalid", diagnostic: parsed.diagnostic });
        diagnostics.push({ sourceKey, reason: "invalid", message: parsed.diagnostic });
        continue;
      }
      discoveredCompasses.push(parsed);
      sources.push({ ...baseSource, sha256: detail.sha256, state: "ok", diagnostic: null });
    }
    const registeredCompasses: ProjectedCompass[] = [];
    for (const [iterationId, compassRef] of registeredCompassRefs) {
      const sourceKey = sourceKeyOf("compass", compassRootKind, compassRef);
      const baseSource = { sourceKey, kind: "compass" as const, rootKind: compassRootKind, relativePath: compassRef, declared: true };
      let detail: DocumentDetail;
      try {
        detail = getDocument(context, { rootKind: compassRootKind, path: compassRef, declared: true });
      } catch (error) {
        const code = error instanceof DocumentError ? error.code : "document.unreadable";
        const diagnostic = `${code}: ${error instanceof Error ? error.message : String(error)}`;
        sources.push({ ...baseSource, sha256: null, state: "inaccessible", diagnostic });
        diagnostics.push({ sourceKey, reason: "inaccessible", message: diagnostic });
        continue;
      }
      if (detail.iterationId !== iterationId) {
        const diagnostic = `invalid: the registered compass declares ${detail.iterationId ?? "no iteration_id"}, not ${iterationId}`;
        sources.push({ ...baseSource, sha256: detail.sha256, state: "invalid", diagnostic });
        diagnostics.push({ sourceKey, reason: "invalid", message: diagnostic });
        continue;
      }
      const parsed = deriveCompass(iterationId, detail);
      if ("diagnostic" in parsed) {
        sources.push({ ...baseSource, sha256: detail.sha256, state: "invalid", diagnostic: parsed.diagnostic });
        diagnostics.push({ sourceKey, reason: "invalid", message: parsed.diagnostic });
        continue;
      }
      registeredCompasses.push(parsed);
      if (!discoveredCompassPaths.has(detail.path)) {
        sources.push({ ...baseSource, sha256: detail.sha256, state: "ok", diagnostic: null });
      }
    }
    rows.compasses.push(
      ...registeredCompasses,
      ...discoveredCompasses.filter((compass) => !registeredCompassRefs.has(compass.iterationId)),
    );
    const integrationLeases = servedWorkflowIds.length === 0
      ? []
      : selectWhereIn<{ workflow_id: string; lease_json: string }>(
          db,
          (placeholders) => `select workflow_id, lease_json from execution_integration_leases where workflow_id in (${placeholders}) order by workflow_id`,
          servedWorkflowIds,
          (id) => [id],
        );
    for (const row of integrationLeases) {
      if (!servedIntegrationLeaseIds.has(row.workflow_id)) continue;
      const leaseSpec = spec("workflow", `execution/integration-leases/${row.workflow_id}`);
      let value: unknown;
      try { value = JSON.parse(row.lease_json); } catch {
        recordInvalid(leaseSpec, row.lease_json, "invalid: integration lease is not valid JSON", "invalid");
        continue;
      }
      const validation = validateIntegrationMergeLease(value);
      if (!isPlainObject(value) || !validation.ok) {
        recordInvalid(leaseSpec, row.lease_json, `invalid: integration lease failed validation (${validation.violations.map((item) => item.code).join(", ")})`);
        continue;
      }
      const servedLease = servedWorkflowById.get(row.workflow_id)?.integrationLease;
      const mappedLease = servedLease;
      if (!mappedLease) continue;
      record(leaseSpec, row.lease_json);
      rows.leases.push({ workflowId: row.workflow_id, planId: text(mappedLease.plan_id) ?? "", kind: "integration-merge", holder: text(mappedLease.holder), worktreePath: null, expiresAt: text(mappedLease.expires_at) });
    }
    sources.sort((a,b) => a.sourceKey.localeCompare(b.sourceKey));
    const sourceSetHash = computeSourceSetHash(sources);
    return { formatVersion: PROJECTION_FORMAT_VERSION, executionRevision: capturedExecutionRevision, sources, rows, diagnostics, sourceSetHash, blocked: diagnostics.length > 0 };
  } finally {
    handle.close();
  }
}

function computeSourceSetHash(sources: ProjectionSourceDigest[]): string {
  const tuples = sources
    .map((source) => [source.sourceKey, source.state, source.sha256 ?? "-"].join("\u0000"))
    .sort();
  const payload = [
    `projection-format:${PROJECTION_FORMAT_VERSION}`,
    ...tuples,
  ].join("\n");
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

// see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - ---------------------------------------------------------------------------
// Publication
// ---------------------------------------------------------------------------

type ProjectionMetaRow = {
  generation: number | null;
  formatVersion: number;
  sourceSetHash: string | null;
  builtAt: string | null;
  checkedAt: string;
  freshness: ProjectionFreshness;
};

type SourceFingerprint = { sourceKey: string; state: string; sha256: string | null };

type Movement = { keys: readonly string[] };
type PublishAttempt = { kind: "report"; report: RefreshReport } | { kind: "source-stale"; movement: Movement };
const PROJECTION_TABLES: readonly string[] = [
  "projection_sources",
  "projection_workflows",
  "projection_plans",
  "projection_leases",
  "projection_compasses",
];



function assertProjectionTables(handle: StoreHandle): void {
  const row = handle.db
    .prepare("select count(*) as n from sqlite_master where type = 'table' and name = 'projection_meta'")
    .get() as { n?: number } | undefined;
  if (!row?.n) {
    throw new ProjectionError(
      "projection.schema-outdated",
      `The store at schema version ${handle.schemaVersion} has no projection tables (the fresh execution schema creates them). ` +
        `A store written by an earlier generation is never upgraded \u2014 recover work items from Git and collaboration, ` +
        `then initialize a fresh execution store; nothing was projected.`,
    );
  }
}

function readProjectionMeta(db: StoreDb): ProjectionMetaRow {
  const row = db
    .prepare(
      "select generation, format_version, source_set_hash, built_at, checked_at, freshness from projection_meta where id = 1",
    )
    .get() as Record<string, unknown> | undefined;
  if (row === undefined) {
    throw new ProjectionError("projection.schema-outdated", "projection_meta has no current row; the store schema is incomplete");
  }
  const freshness = text(row.freshness);
  return {
    generation: typeof row.generation === "number" ? row.generation : null,
    formatVersion: typeof row.format_version === "number" ? row.format_version : 0,
    sourceSetHash: text(row.source_set_hash),
    builtAt: text(row.built_at),
    checkedAt: text(row.checked_at) ?? "",
    freshness: freshness === "current" || freshness === "stale" || freshness === "unavailable" ? freshness : "unavailable",
  };
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md
 * A format/version upgrade invalidates the published generation (contract §5:
 * old rows are never reinterpreted as authority). The projection tables are
 * the only discardable ones, so the whole generation is dropped here and the
 * store reports `unavailable` until a clean capture publishes again.
 */
function ensureProjectionFormat(db: StoreDb): ProjectionMetaRow {
  const meta = readProjectionMeta(db);
  if (meta.formatVersion === PROJECTION_FORMAT_VERSION) return meta;
  for (const table of PROJECTION_TABLES) db.exec(`delete from ${table}`);
  db.prepare(
    "update projection_meta set generation = null, format_version = ?, source_set_hash = null, built_at = null, " +
      "freshness = 'unavailable', last_error_json = null where id = 1",
  ).run(PROJECTION_FORMAT_VERSION);
  return readProjectionMeta(db);
}

function readPublishedFingerprints(db: StoreDb, generation: number | null): SourceFingerprint[] {
  if (generation === null) return [];
  return (
    db
      .prepare("select source_key, state, sha256 from projection_sources where generation = ? order by source_key asc")
      .all(generation) as Array<Record<string, unknown>>
  ).map((row) => ({
    sourceKey: text(row.source_key) ?? "",
    state: text(row.state) ?? "",
    sha256: text(row.sha256),
  }));
}

function changedSourceKeys(previous: SourceFingerprint[], next: ProjectionSourceDigest[]): string[] {
  const fingerprint = (entry: { state: string; sha256: string | null }): string => `${entry.state}\u0000${entry.sha256 ?? "-"}`;
  const before = new Map(previous.map((entry) => [entry.sourceKey, fingerprint(entry)]));
  const after = new Map(next.map((entry) => [entry.sourceKey, fingerprint(entry)]));
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((key) => before.get(key) !== after.get(key)).sort();
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md
 * The §5 projected tables plus how a capture renders their rows, keyed by the
 * STORED column name: the same values `insertGeneration` inserts. The stored
 * half of an output comparison is read back through this same shape, so a
 * digest mismatch is exactly "the published bytes are not the bytes a rebuild
 * would write".
 */
const PROJECTION_RENDERS: ReadonlyArray<{
  table: string;
  primaryKey: readonly string[];
  captureRows: (capture: ProjectionCapture) => Array<Record<string, unknown>>;
}> = [
  {
    table: "projection_sources",
    primaryKey: ["source_key"],
    captureRows: (capture) =>
      capture.sources.map((source) => ({
        source_key: source.sourceKey,
        kind: source.kind,
        root_kind: source.rootKind,
        relative_path: source.relativePath,
        sha256: source.sha256,
        state: source.state,
        diagnostic: source.diagnostic,
      })),
  },
  {
    table: "projection_workflows",
    primaryKey: ["id"],
    captureRows: (capture) =>
      capture.rows.workflows.map((workflow) => ({
        id: workflow.id,
        type: workflow.type,
        status: workflow.status,
        phase: workflow.phase,
        started_at: workflow.startedAt,
        ended_at: workflow.endedAt,
        updated_at: workflow.updatedAt,
        branch_base: workflow.branchBase,
        branch_source: workflow.branchSource,
        branch_integration: null,
        branch_target: workflow.branchTarget,
        active_registration: workflow.activeRegistration ? 1 : 0,
      })),
  },
  {
    table: "projection_plans",
    primaryKey: ["workflow_id", "plan_id"],
    captureRows: (capture) =>
      capture.rows.plans.map((plan) => ({
        workflow_id: plan.workflowId,
        plan_id: plan.planId,
        status: plan.status,
        progress: plan.progress,
        phase: plan.phase,
        done_at: plan.doneAt,
        input_pin_commit: plan.inputPinCommit,
      })),
  },
  {
    table: "projection_leases",
    primaryKey: ["workflow_id", "plan_id", "kind"],
    captureRows: (capture) =>
      capture.rows.leases.map((lease) => ({
        workflow_id: lease.workflowId,
        plan_id: lease.planId,
        kind: lease.kind,
        holder: lease.holder,
        worktree_path: lease.worktreePath,
        expires_at: lease.expiresAt,
      })),
  },
  {
    table: "projection_compasses",
    primaryKey: ["iteration_id"],
    captureRows: (capture) =>
      capture.rows.compasses.map((compass) => ({
        iteration_id: compass.iterationId,
        summary: compass.summary,
        milestones_json: compass.milestonesJson,
        plans_json: JSON.stringify(compass.plans),
        started_at: compass.startedAt,
        ended_at: compass.endedAt,
        status: compass.status,
      })),
  },
];

type ProjectionRenderSpec = (typeof PROJECTION_RENDERS)[number];
type RenderedTable = { table: string; columns: readonly string[]; rows: unknown[][] };

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - One table's columns in schema order, minus the generation key, read from the
 * schema: a column a migration adds is covered automatically, and a capture
 * mapper that cannot fill it renders the unrendered sentinel (never `undefined`,
 * which JSON would flatten onto a stored NULL) so the mismatch rebuilds. */
function renderedColumns(db: StoreDb, table: string): string[] {
  return (db.prepare(`pragma table_info(${table})`).all() as Array<Record<string, unknown>>)
    .map((column) => String(column.name))
    .filter((name) => name !== "generation");
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md
 * The canonical bytes of every §5 table for ONE row source (the rows a capture
 * would write, or the rows stored for a published generation): schema column
 * order, rows in primary-key order under one comparator applied on both sides,
 * so the two sources serialize identically exactly when they hold the same
 * bytes — independent of SQLite collation and of insertion order.
 */
function projectionRenders(
  db: StoreDb,
  rowsOf: (spec: ProjectionRenderSpec, columns: readonly string[]) => Array<Record<string, unknown>>,
): RenderedTable[] {
  return PROJECTION_RENDERS.map((spec) => {
    const columns = renderedColumns(db, spec.table);
    const rows = rowsOf(spec, columns).map((row) =>
      columns.map((column) => (column in row ? row[column] : "\u0000unrendered")),
    );
    const keyIndexes = spec.primaryKey.map((key) => columns.indexOf(key));
    rows.sort((left, right) => {
      for (const index of keyIndexes) {
        const a = String(left[index]);
        const b = String(right[index]);
        if (a !== b) return a < b ? -1 : 1;
      }
      return 0;
    });
    return { table: spec.table, columns, rows };
  });
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The published output's identity: SHA-256 over the canonical byte render. */
function renderedDigest(tables: RenderedTable[]): string {
  return createHash("sha256").update(JSON.stringify(tables), "utf8").digest("hex");
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The render of the rows this capture would write (the expected bytes). */
function captureRenders(db: StoreDb, capture: ProjectionCapture): RenderedTable[] {
  return projectionRenders(db, (spec) => spec.captureRows(capture));
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The render of the rows actually stored for one published generation. */
function storedRenders(db: StoreDb, generation: number): RenderedTable[] {
  return projectionRenders(
    db,
    (spec, columns) =>
      db.prepare(`select ${columns.join(", ")} from ${spec.table} where generation = ?`).all(generation) as Array<
        Record<string, unknown>
      >,
  );
}

function insertGeneration(db: StoreDb, generation: number, capture: ProjectionCapture): void {
  const sourceStatement = db.prepare(
    "insert into projection_sources(generation, source_key, kind, root_kind, relative_path, sha256, state, diagnostic) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const source of capture.sources) {
    sourceStatement.run(
      generation,
      source.sourceKey,
      source.kind,
      source.rootKind,
      source.relativePath,
      source.sha256,
      source.state,
      source.diagnostic,
    );
  }
  const workflowStatement = db.prepare(
    "insert into projection_workflows(generation, id, type, status, phase, started_at, ended_at, updated_at, " +
      "branch_base, branch_source, branch_target, active_registration) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const workflow of capture.rows.workflows) {
    workflowStatement.run(
      generation,
      workflow.id,
      workflow.type,
      workflow.status,
      workflow.phase,
      workflow.startedAt,
      workflow.endedAt,
      workflow.updatedAt,
      workflow.branchBase,
      workflow.branchSource,
      workflow.branchTarget,
      workflow.activeRegistration ? 1 : 0,
    );
  }
  const planStatement = db.prepare(
    "insert into projection_plans(generation, workflow_id, plan_id, status, progress, phase, done_at, input_pin_commit) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const plan of capture.rows.plans) {
    planStatement.run(
      generation,
      plan.workflowId,
      plan.planId,
      plan.status,
      plan.progress,
      plan.phase,
      plan.doneAt,
      plan.inputPinCommit,
    );
  }
  const leaseStatement = db.prepare(
    "insert into projection_leases(generation, workflow_id, plan_id, kind, holder, worktree_path, expires_at) values (?, ?, ?, ?, ?, ?, ?)",
  );
  for (const lease of capture.rows.leases) {
    leaseStatement.run(
      generation,
      lease.workflowId,
      lease.planId,
      lease.kind,
      lease.holder,
      lease.worktreePath,
      lease.expiresAt,
    );
  }
  const compassStatement = db.prepare(
    "insert into projection_compasses(generation, iteration_id, summary, milestones_json, plans_json, started_at, ended_at, status) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const compass of capture.rows.compasses) {
    compassStatement.run(
      generation,
      compass.iterationId,
      compass.summary,
      compass.milestonesJson,
      JSON.stringify(compass.plans),
      compass.startedAt,
      compass.endedAt,
      compass.status,
    );
  }

}

function reportOf(
  metadata: ProjectionMetadata,
  capture: ProjectionCapture,
  changedKeys: string[],
  published: boolean,
): RefreshReport {
  return {
    ...metadata,
    published,
    sourceSetHash: capture.sourceSetHash,
    sources: capture.sources,
    changedKeys,
  };
}

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md
 * Record a failed capture's health WITHOUT touching the last good generation:
 * only `checked_at`, `freshness` and `last_error_json` move, so `built_at` and
 * the published rows keep describing the last honest read.
 */
function recordRetainedHealth(
  db: StoreDb,
  capture: ProjectionCapture,
  movement: Movement | null,
  attempts: number,
  transactionOpen = false,
): RefreshReport {
  const checkedAt = new Date().toISOString();
  if (!transactionOpen) db.exec("begin immediate");
  try {
    const meta = ensureProjectionFormat(db);
    const diagnostics = [...capture.diagnostics, ...movementDiagnostics(movement, attempts)];
    const freshness: ProjectionFreshness = meta.generation === null ? "unavailable" : "stale";
    const changedKeys = capture.blocked && capture.sources.length === 0
      ? []
      : changedSourceKeys(readPublishedFingerprints(db, meta.generation), capture.sources);
    db.prepare("update projection_meta set checked_at = ?, freshness = ?, last_error_json = ? where id = 1").run(
      checkedAt,
      freshness,
      JSON.stringify({
        code: freshness === "unavailable" ? "projection.unavailable" : "projection.stale",
        message:
          freshness === "unavailable"
            ? "No projection generation has ever been published and this refresh could not read a coherent source set; the store reports unavailable instead of zero active work."
            : "At least one declared projection source failed; the last good generation was retained unchanged.",
        sources: diagnostics,
      }),
    );
    if (!transactionOpen) db.exec("commit");
    return reportOf(
      { generation: meta.generation, freshness, builtAt: meta.builtAt, checkedAt, diagnostics },
      capture,
      changedKeys,
      false,
    );
  } catch (error) {
    if (!transactionOpen) {
      try {
        db.exec("rollback");
      } catch {
        // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - connection-level failure during rollback -- nothing was committed
      }
    }
    throw error;
  }
}

function movementDiagnostics(movement: Movement | null, attempts: number): SourceDiagnostic[] {
  if (movement === null) return [];
  return movement.keys.map((sourceKey) => ({
    sourceKey,
    reason: "source-changing",
    message: `the execution authority or numeric store revision moved while publishing (${attempts} capture attempt(s)); capture again against current authority`,
  }));
}

/**
 * Insert the replacement generation and flip the current one inside ONE short
 * write transaction. The execution revision is checked inside that transaction
 * because the projected rows are rendered from it.
 *
 * An unchanged source set over a published generation that still holds exactly
 * the rows this capture would write is adopted without a write: the recorded
 * fingerprint is only the cheap first cut, and the full-row output digest is
 * what authorizes the skip — a partially deleted table or a wrong stored value
 * is rebuilt instead of served. The identity is the §5 source fingerprint plus
 * the §5 row render, which cover every input the derived rows are rendered from
 * (shortcut: the frozen input pin is re-selected in the same transaction that
 * rewrites the plan row, itself a source. upgrade: select the pin on its own,
 * if one ever moves alone).
 */
function publishGeneration(db: StoreDb, capture: ProjectionCapture, transactionOpen = false): RefreshReport {
  const checkedAt = new Date().toISOString();
  if (!transactionOpen) db.exec("begin immediate");
  try {
    const meta = ensureProjectionFormat(db);
    if (
      meta.generation !== null &&
      meta.sourceSetHash === capture.sourceSetHash &&
      renderedDigest(storedRenders(db, meta.generation)) === renderedDigest(captureRenders(db, capture))
    ) {
      const healthCurrent = meta.freshness === "current";
      if (!healthCurrent) {
        // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - The output is current; only a retained stale health row must move.
        db.prepare("update projection_meta set checked_at = ?, freshness = 'current', last_error_json = null where id = 1").run(
          checkedAt,
        );
      }
      if (!transactionOpen) db.exec("commit");
      return reportOf(
        {
          generation: meta.generation,
          freshness: "current",
          builtAt: meta.builtAt,
          checkedAt: healthCurrent ? meta.checkedAt : checkedAt,
          diagnostics: [],
        },
        capture,
        [],
        false,
      );
    }
    const previous = readPublishedFingerprints(db, meta.generation);
    const changedKeys = changedSourceKeys(previous, capture.sources);
 
    const generation = (meta.generation ?? 0) + 1;
    for (const table of PROJECTION_TABLES) db.exec(`delete from ${table}`);
    insertGeneration(db, generation, capture);
    db.prepare(
      "update projection_meta set generation = ?, format_version = ?, source_set_hash = ?, built_at = ?, checked_at = ?, " +
        "freshness = 'current', last_error_json = null where id = 1",
    ).run(generation, capture.formatVersion, capture.sourceSetHash, checkedAt, checkedAt);
    if (!transactionOpen) db.exec("commit");
    return reportOf(
      { generation, freshness: "current", builtAt: checkedAt, checkedAt, diagnostics: [] },
      capture,
      changedKeys,
      true,
    );
  } catch (error) {
    if (!transactionOpen) {
      try {
        db.exec("rollback");
      } catch {
        // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - connection-level failure during rollback -- the last good rows survive
      }
    }
    throw error;
  }
}

function assertCaptureShape(capture: ProjectionCapture): void {
  const invalid = (message: string): never => {
    throw new ProjectionError("projection.invalid-capture", message);
  };
  if (!isPlainObject(capture)) invalid("capture must be an object");
  if (capture.formatVersion !== PROJECTION_FORMAT_VERSION) {
    invalid(`capture format version ${String(capture.formatVersion)} is not ${PROJECTION_FORMAT_VERSION}`);
  }
  if (!Array.isArray(capture.sources) || !Array.isArray(capture.diagnostics)) {
    invalid("capture must carry sources and diagnostics arrays");
  }
  if (!isPlainObject(capture.rows)) invalid("capture must carry projected rows");
  const executionRevision = capture.executionRevision;
  if (executionRevision !== null && (typeof executionRevision !== "number" || !Number.isSafeInteger(executionRevision) || executionRevision < 0)) {
    invalid("capture.executionRevision must be a nonnegative integer or null");
  }
  if (typeof capture.sourceSetHash !== "string" || !/^[0-9a-f]{64}$/.test(capture.sourceSetHash)) {
    invalid("capture.sourceSetHash must be a SHA-256 hex digest");
  }
 
  if (capture.blocked && capture.diagnostics.length === 0) {
    invalid("a blocked capture must name the diagnostic that blocked it");
  }
}

const PROJECTION_IN_BATCH = 500;

/** see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - `select ... where col in (...)` over a possibly large served-id set, chunked
 * to stay under SQLite's bind-variable limit; result rows are concatenated in
 * chunk order (callers re-sort or key by id, never by query order). */
function selectWhereIn<T>(db: StoreDb, sql: (placeholders: string) => string, ids: readonly string[], params: (id: string) => unknown[]): T[] {
  const rows: T[] = [];
  for (let start = 0; start < ids.length; start += PROJECTION_IN_BATCH) {
    const chunk = ids.slice(start, start + PROJECTION_IN_BATCH);
    const statement = db.prepare(sql(chunk.map(() => "?").join(",")));
    rows.push(...(statement.all(...chunk.flatMap(params)) as T[]));
  }
  return rows;
}

async function attemptPublication(context: StoreContext, capture: ProjectionCapture, attempts: number): Promise<PublishAttempt> {
  const handle = await openStore(context, "write");
  const db = handle.db;
  try {
    assertProjectionTables(handle);
    db.exec("begin immediate");
    const executionMetaTable = db
      .prepare("select count(*) as n from sqlite_master where type = 'table' and name = 'execution_meta'")
      .get() as { n?: number } | undefined;
    if (executionMetaTable?.n) {
      const authorityRow = db.prepare("select authority_state from execution_meta where id = 1").get() as
        | { authority_state?: unknown }
        | undefined;
      if (authorityRow?.authority_state !== "active") {
        db.exec("rollback");
        return { kind: "source-stale", movement: { keys: ["root:harness:execution/authority"] } };
      }
    }
    if (capture.executionRevision !== null) {
      const storeRevision = db.prepare("select revision from store_meta where id = 1").get() as { revision: number };
      if (storeRevision.revision !== capture.executionRevision) {
        db.exec("rollback");
        return { kind: "source-stale", movement: { keys: ["root:harness:execution/store-revision"] } };
      }
    }
    const report = capture.blocked
      ? recordRetainedHealth(db, capture, null, attempts, true)
      : publishGeneration(db, capture, true);
    db.exec("commit");
    return { kind: "report", report };
  } catch (error) {
    try { db.exec("rollback"); } catch { /* see docs/knowledge/architecture-patterns/active-authority-projection-capture.md - transaction may already be closed */ }
    throw error;
  } finally {
    handle.close();
  }
}

/**
 * Publish one explicitly captured source snapshot. Its recorded content
 * digests do not gate publication; the execution revision still does.
 */
export async function publishProjectionCapture(context: StoreContext, capture: ProjectionCapture): Promise<RefreshReport> {
  assertCaptureShape(capture);
  const attempt = await attemptPublication(context, capture, 1);
  if (attempt.kind === "source-stale") {
    throw new ProjectionError(
      "projection.source-stale",
      "The execution authority or numeric store revision moved after capture. Nothing was published; capture again before publishing.",
    );
  }
  return attempt.report;
}

function documentSourceSet(capture: ProjectionCapture): string {
  return JSON.stringify(
    capture.sources.filter((source) => source.kind === "compass").map((source) => [source.sourceKey, source.sha256, source.state]),
  );
}

/**
 * Re-read the corpus right before publication and take the newer answer when
 * the document source set moved. Publishing the older set would report
 * `current` while omitting a document that exists.
 *
 * simplify: the confirmation is a read before the commit, not an atomic fence;
 * a write landing between the two can still be missed until the next refresh
 * sees it (accepted TOCTOU limit, bounded by the next projection read).
 * upgrade: publication moves into a single transaction over the corpus read.
 */
async function confirmDocumentSources(context: StoreContext, capture: ProjectionCapture): Promise<ProjectionCapture> {
  const confirmed = await captureProjectionSources(context);
  return documentSourceSet(confirmed) === documentSourceSet(capture) ? capture : confirmed;
}

/**
 * Capture, publish, and retry once if the execution revision moved.
 * Content digests never make a capture stale. Source problems are represented
 * in the report; unusable stores remain visible to the caller.
 */
export async function refreshProjections(context: StoreContext, hooks: { beforePublish?(attempt: number): void | Promise<void> } = {}): Promise<RefreshReport> {
  let capture = await captureProjectionSources(context);
  await hooks.beforePublish?.(1);
  capture = await confirmDocumentSources(context, capture);
  let attempt = await attemptPublication(context, capture, 1);
  if (attempt.kind === "source-stale") {
    capture = await captureProjectionSources(context);
    await hooks.beforePublish?.(2);
    capture = await confirmDocumentSources(context, capture);
    attempt = await attemptPublication(context, capture, 2);
    if (attempt.kind === "source-stale") {
      const handle = await openStore(context, "write");
      try {
        assertProjectionTables(handle);
        return recordRetainedHealth(handle.db, capture, attempt.movement, 2);
      } finally {
        handle.close();
      }
    }
  }
  return attempt.report;
}
