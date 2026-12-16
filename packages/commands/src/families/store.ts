import { activationAttestationDocumentConstraints } from "../activation-attestation.js";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { activateStore, activationReceiptFor, appliedReceiptFor, applyStoreMigration, backupRepositoryStores, ensureCollaborationAuthority, assertDiscardLegacyApplicable, planLegacyRetirement, readLegacyRetirement, retireLegacyInputs, planStoreMigration, restoreCollaborationBackup, retireStoreSources } from "@mstar-harness/engine/application";
import type { LegacyRetirementRow, MigrationManifest, RepositoryBackupReceipt } from "@mstar-harness/engine/application";
import { abandonCompositeReservation } from "@mstar-harness/engine/application/issue";
import { activateCollaborationCutover, applyCollaborationCutover, planCollaborationCutover, admitRemoteBatchDocument, dispatchRemoteBatch, exportRemoteMigration, recordRemoteBatchReceipt, bindRemoteAuthority, ingestRemoteObservation, prepareRemoteAdoption, readRemoteStatus, bindRepositoryBinding, readRepositoryBinding } from "@mstar-harness/engine/collaboration";
import type { CutoverManifest } from "@mstar-harness/engine/collaboration";
import { classifyUnexpectedCommandError, StoreError, assertCollaborationUpgradeReady, clearSelectorObservation, initializeStore, openStore, storeDbPath, resolveProcessHarnessDir, adoptCollaborationBinding, upgradeExistingCollaborationStore, readRepoLinearBinding, resolveCollaborationLocation, resolveRepoRoot } from "@mstar-harness/engine/kernel";
import type { ActivationAttestation, StoreContext } from "@mstar-harness/engine/kernel";
import { SddScriptError } from "@mstar-harness/engine/kernel";
import { z } from "zod";
import { getStoreRemoteOutboxCommandDefinitions } from "./store-remote-outbox.js";
import {
  remoteAdoptionDocumentSchema,
  remoteBatchReceiptDocumentSchema,
  remoteBindDocumentSchema,
  remoteMigrationManifestSchema,
  remoteObserveDocumentSchema,
} from "../store-remote-documents.js";
import { resolveCliPath } from "../host-health.js";
import type { CommandDefinition, CommandEffect, CommandEnvelope, InvocationContext } from "../types.js";
import { commandEnvelopeSchema } from "../envelope.js";
import { refusalEnvelope } from "../envelope.js";
import { recoveryAction } from "../refusal-recovery.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";

const inputSchema = z.object({
  harness: z.string().optional(),
  apply: z.boolean().optional(),
  manifest: z.string().optional(),
  attestation: z.string().optional(),
  out: z.string().optional(),
  discardLegacy: z.boolean().optional(),
  backup: z.string().optional(),
  expectStore: z.union([z.string(), z.number()]).optional(),
  operator: z.string().optional(),
  input: z.string().optional(),
  provider: z.string().optional(),
  remoteProject: z.string().optional(),
  issue: z.string().optional(),
  operation: z.string().optional(),
  reason: z.string().optional(),
  migrationId: z.string().optional(),
  from: z.coerce.number().int().nonnegative().optional(),
  batch: z.string().optional(),
  next: z.boolean().optional(),
});
type StoreInput = z.infer<typeof inputSchema>;
const verbs = ["init", "upgrade", "migrate", "backup", "activate", "retire", "composite-abandon"] as const;
const collaborationVerbs = ["plan", "apply", "activate", "restore", "adopt", "bind", "show", "migrate-export", "withdraw"] as const;
const remoteVerbs = ["status", "bind", "observe", "adopt-issue", "migrate-admit", "migrate-dispatch", "migrate-receipt"] as const;

const optionFlags: Record<keyof StoreInput, string> = {
  harness: "--harness <path>", apply: "--apply", manifest: "--manifest <path>", attestation: "--attestation <absolute-json>", out: "--out <path>",
  discardLegacy: "--discard-legacy",
  backup: "--backup <path>",
  expectStore: "--expect-store <store-id>",
  operator: "--operator <name>",
  input: "--input <file|->",
  provider: "--provider <name>",
  remoteProject: "--remote-project <name-or-id>",
  issue: "--issue <provider-issue-id>",
  operation: "--operation <uuid>",
  reason: "--reason <text>",
  migrationId: "--migration-id <uuid>",
  from: "--from <index>",
  batch: "--batch <uuid>",
  next: "--next",
};

function ok(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}
function refused(id: string, error: unknown, context?: InvocationContext): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : `${id}.internal-error`;
  // This family owns the precise per-cause text below, so the shared registry see docs/specs/architecture/agent-navigation.md
  // must not pre-empt it with the aggregate step's sentence.
  const facts = engineErrorFacts(error, { registryFallback: false });
  const authorityAbsent = code === "collaboration.not-initialized" && (id === "store.backup" || id === "store.collaboration.restore");
  const routingDetails = {
    ...(facts.details ?? {}),
    ...(authorityAbsent ? { store_authority_absent: true } : {}),
  };
  const terminalRegistryAction = recoveryAction(code, routingDetails)?.kind === "terminal";
  if (!(error instanceof SddScriptError) && facts.code === undefined) {
    // The shared classifier owns the failure facts and the abort fact.
    // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
    if (context !== undefined) return unexpectedThrowFailure(id, error, context);
    return {
      version: 1, command: id, status: "error", code, exitCode: 1, message,
      ...(facts.details === undefined ? {} : { details: facts.details }),
      ...classifyUnexpectedCommandError({ command: id, error }),
    };
  }
  return error instanceof SddScriptError
    ? refusalEnvelope({ command: id, status: "usage", code: "usage", exitCode: 2, message })
    // see packages/commands/src/refusal-recovery.ts (resolveStep) — a refusal this
    // family filled from engine facts or its per-code map keeps that text, so its
    // details carry the marker the resolver defers on
    // reachability: manual — the repo-identity, cutover-not-quiescent, cutover-unconfirmed and not-initialized branches recover through runtime-selected store verbs, persisted-evidence inspection, or the collaboration-restore route whose required flags directly follow the registered verb name, so the action-word candidate scan cannot parse them; no single statically provable command covers these branches
    : refusalEnvelope({
      command: id,
      status: "refused",
      code,
      exitCode: 1,
      message,
      recovery: facts.recovery ?? (code === "linear.rebind-refused"
        ? "This repository already mirrors a different Linear project. Inspect the recorded binding with mstar store collaboration show --harness <abs>; bind the intended remote project in a repository configured for it instead. Nothing was changed."
        : code === "linear.revision-conflict"
          ? "The store moved since the revision you observed. Read it with mstar store collaboration show --harness <abs>, pass the current collaboration revision as --expect-store, and retry with a fresh --operation."
          : code === "linear.binding-invalid" || code === "linear.binding-incomplete" || code === "linear.mode-refused"
            ? "Correct the repository's .mstarc [linear] block (enabled=true, mode=mirror, workspace, team) or the named input, then retry mstar store collaboration bind --provider linear --remote-project <name-or-id> --operation <id> --harness <abs>."
            : code === "linear.provider-disabled"
              ? "Enable Linear in the repository's own .mstarc [linear] block (enabled=true, mode=mirror, workspace=<slug>, team=<key>), then retry mstar store collaboration bind --provider linear --remote-project <name-or-id> --operation <id> --harness <abs>."
              : code === "store.operation-conflict"
                ? "The --operation id was already used for a different request. Retry with a new operation id."
                : code === "store.not-active"
                  ? "The collaboration authority is not ACTIVE: initialize a fresh lane with mstar store init --harness <abs> or activate the staged lane, then retry mstar store collaboration bind --provider linear --remote-project <name-or-id> --operation <id> --harness <abs>."
                  : id === "store.init" && code === "remote.unavailable"
        ? "Store init never creates a remote cache: access to the canonical origin and the protected selector ref is the prerequisite, and the checkout is inspected with mstar harness paths. Then check mstar store collaboration remote status --harness <abs>, have the Host Agent verify the selected scope, complete the reviewed bind with mstar store collaboration remote bind --harness <abs> --input <file|->, and retry mstar store init --harness <abs>."
        : id === "store.init" && code === "collaboration.stale-binding"
        ? "Store init never creates or adopts an authority this checkout is not bound to: inspect the checkout with mstar harness paths and correct its origin or .mstarc mode. A remote checkout whose selector moved or whose binding is stale re-establishes its cache with mstar store collaboration remote bind --harness <abs> --input <file|->, then retries mstar store init --harness <abs>. A local or mirror checkout that holds no finalized binding for its own published authority adopts it with mstar store collaboration adopt --harness <abs> --expect-store <store-id>; a checkout that now resolves to another repository starts a new checkout instead."
        : code === "store.attestation-invalid"
        // The generated-attestation refusal: Bun is never an admissible attested
        // consumer, and the supported route is the installed Node CLI (or an
        // explicit document that overrides the generated one).
        ? "Rerun the same verb through the installed Node CLI: mstar store activate --manifest <path> --operator <name> for an activation, or mstar store collaboration activate --harness <abs> --manifest <path> --operator <name> --attestation <absolute-json> for a cutover activation."
        : code === "collaboration.mode-unavailable"
          ? "This checkout selects remote collaboration, where the provider is the authority: use the remote boundary (mstar store collaboration remote status|bind|observe) instead of this local-domain store verb."
          : code === "collaboration.repo-identity-unresolved" || code === "collaboration.mode-required" || code === "collaboration.mode-invalid"
            ? "Set the repository identity in the checkout's .mstarc — [collaboration] mode=local|mirror|remote (an absent mode selects local), plus repo_id=<lower-case-id> for a genuinely origin-less repository — then rerun the same store verb."
            : code === "collaboration.cutover-required" || code === "collaboration.cutover-conflict"
            ? "Run mstar store collaboration plan --harness <abs> --out <abs-manifest>, have the manifest reviewed, then apply and activate it with mstar store collaboration apply --harness <abs> --manifest <abs-manifest> and mstar store collaboration activate --harness <abs> --manifest <abs-manifest>. A source or target another activation owns is preserved, never overwritten."
            : code === "collaboration.cutover-not-quiescent"
              ? "Settle the pending mirror batches or composite reservations the refusal names with their own verbs, stop the remaining writers, then retry the same reviewed manifest."
              : code === "collaboration.cutover-unconfirmed"
                ? "Do not retry blindly and do not treat the source as unchanged: inspect the persisted fence record, the retained pre-fence image and the source's schema and tables, then recover from that verified evidence."
                : code === "collaboration.backup-incomplete"
                  ? "Take a new recovery point against an ACTIVE collaboration authority: mstar store backup --out <abs-manifest>. Settle any pending composite operation with its own verb first, because an image taken over an unsettled lane is not a backup."
                  : code === "collaboration.not-active"
                    ? "The collaboration authority is staged, not published: run mstar store collaboration activate --harness <abs> --manifest <abs> --operator <name> --attestation <abs-json> for its reviewed activation."
                    : code === "collaboration.not-initialized"
                      ? "This checkout has no collaboration authority yet: run mstar store init for a fresh scope, mstar store init --discard-legacy --harness <abs> to retire file-era inputs, or mstar store collaboration restore --backup <abs-manifest> for a verified backup."
                      : code === "collaboration.unreadable" || code === "collaboration.stale-binding"
                        ? "Resolve the scope again with mstar harness paths and correct the configured origin or .mstarc mode; a checkout that must bind an already published authority uses mstar store collaboration adopt --harness <abs> --expect-store <store-id>, and store init is never the binding route; a bound checkout is never retargeted by editing its mode."
        : code === "remote.selector-unavailable"
          ? "The protected selector ref could not be read from the canonical origin, so no selector was available to this command. Restore Git access to that origin and confirm the reviewed selector is published there as reviewed, then rerun the same store verb — for example mstar store init --harness <abs> or mstar harness paths."
        : code === "remote.unavailable" || code === "collaboration.observation-incomplete" || code === "collaboration.observation-stale"
          ? "Restore Git access to the canonical origin and the protected selector ref, then inspect mstar store collaboration remote status --harness <abs>; the Host Agent refreshes the scope and resubmits mstar store collaboration remote observe --input <file|->. A required read is never answered from local rows."
          : code === "migration.output-exists"
            ? "Choose a new absolute --out path: a migration manifest is create-only and never overwrites an existing file. The existing file is unchanged."
          : code === "remote.operation-conflict"
            ? "A recorded migration item already carries different content under this migration id. Restore the recorded content, or export the changed repository under a NEW --migration-id; only a provably-unsent abandoned attempt is re-admitted, and its window re-run is that retry."
          : code === "migration.publish-failed"
            ? "Resolve the named filesystem condition (permissions, space or a missing directory), then rerun the same migrate-export with the same --out; no temp file remains and any existing file is unchanged."
          : code === "remote.intent-not-found" || code === "remote.dispatch-refused"
            ? "An intent ahead of this batch is not dispatchable. Read it with mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>; settle an uncertain send with outbox-reconcile, a recorded fork with outbox-resolve, or a pre-send item with outbox-abandon, then rerun the same migrate-admit with the same --from."
          : code === "remote.input-invalid" || code === "remote.scope-mismatch" || code === "remote.denied" || code === "remote.revoked" || code === "remote.unsafe-fidelity"
              ? "Correct the document or the host's verified tenant/team/project scope, permissions and field fidelity, then resubmit mstar store collaboration remote bind|observe --input <file|-> for the checked selector commit and generation."
              : code === "store.runtime-unsupported"
          ? "This command needs a runtime that provides native node:sqlite: install or select Node.js >=24.18.0 on PATH, then rerun the store verb you invoked with the same options — mstar store init, mstar store upgrade --operator <name> --harness <control-root>, mstar store backup --out <path>, mstar store migrate --manifest <path> --apply, mstar store activate --manifest <path> --operator <name>, or mstar store retire --manifest <path>. An existing store is untouched by this refusal, so nothing needs repair first."
          : code === "store.schema-unsupported"
          // see packages/engine/src/kernel/store-db.ts — the engine names the generation and whether the store still holds
          // collaboration rows; this fallback runs only without a recovery sidecar, so it prescribes the
          // disposable-execution route rather than an impossible upgrade.
          ? "Preserve the store file. When the refusal says it still holds collaboration rows, publish them with the release that wrote the store and verify that handoff, then initialize a fresh execution store and recover work items from Git and collaboration; use a newer mstar release only when the refusal names this build as older than the store."
          : id === "store.init" && (message.includes("legacy execution state exists at ") || message.includes("legacy issue data exists at "))
          ? "Run mstar store init --discard-legacy --harness <control-root> for execution-only history; a tree holding an iterations README first needs the reviewed legacy-input retirement steps this diagnostic lists, each targeting the selected control root, then the same discard. File-era residual registers are not read or moved here: migrate them with 5.x or 6.0.0-rc.1 `mstar store migrate` before upgrading to 6.0.0-rc.2."
          : code === "store.already-exists"
            ? "Inspect the existing execution authority with mstar status validate; do not initialize an existing store and do not migrate it."
            : code === "store.created-handle-failed"
              ? "The named store is created, active and retained. Once the named condition clears, inspect it with mstar status validate; initialization is create-only."
              : code === "store.publication-barrier-failed"
                ? "The named store is published and retained, but this call could not synchronize its directory entry. Resolve the named platform/filesystem condition; the store stays published, and initialization is create-only."
              : code === "store.publication-failed"
                ? "No store was created at the named path. Resolve the named filesystem condition (permissions, space or hard-link support), then run mstar store init --harness <control-root>. Select a hard-link-capable filesystem before the attempt."
                : id === "store.init"
                  ? "Choose an empty harness root and run mstar store init."
                    : id === "store.upgrade"
                      ? "Correct the collaboration-lane state named by the upgrade diagnostic, then run mstar store upgrade --operator <name>."
                      : id === "store.migrate"
                        ? "File-era residual register auto-discovery is retired in 6.0: migrate them with 5.x or 6.0.0-rc.1 `mstar store migrate` before upgrading to 6.0.0-rc.2. Correct an already reviewed manifest named by the diagnostic, then run mstar store migrate --apply --manifest <path>."
                        : id === "store.backup"
                          ? "Choose a writable backup destination and confirm the active store is readable. Run mstar store backup."
                          : id === "store.activate"
                            ? "Align the migration manifest and activation state to the same verified store state. Run mstar store activate --manifest <path> --operator <name>."
                            : "Resolve the retirement preconditions and recorded activation evidence named by the diagnostic. Run mstar store retire."),
      // The remote family's shared code names the verb that refused it, so the recovery recipe
      // can route on it; without it a migrate-* refusal looks like a dispatch.
      // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
      details: {
        ...routingDetails,
        ...(terminalRegistryAction ? {} : { recovery_authoritative: true }),
        ...(id.startsWith("store.collaboration.remote.")
          ? { refused_verb: id.slice("store.collaboration.remote.".length) }
          : {}),
      },
    });
}

type LegacyWorkspaceInput = {
  kind: "status" | "workflow-snapshot" | "iteration-index";
  path: string;
  execution: boolean;
};

function legacyWorkspaceInputs(harnessDir: string): LegacyWorkspaceInput[] {
  const inputs: LegacyWorkspaceInput[] = [];
  const statusPath = path.join(harnessDir, "status.json");
  if (existsSync(statusPath)) inputs.push({ kind: "status", path: statusPath, execution: true });
  const workflowsDir = path.join(harnessDir, "workflows");
  if (existsSync(workflowsDir)) {
    for (const entry of readdirSync(workflowsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const snapshotPath = path.join(workflowsDir, entry.name, "snapshot.json");
      if (existsSync(snapshotPath)) inputs.push({ kind: "workflow-snapshot", path: snapshotPath, execution: true });
    }
  }
  const iterationsIndex = path.join(harnessDir, "iterations", "README.md");
  if (existsSync(iterationsIndex)) inputs.push({ kind: "iteration-index", path: iterationsIndex, execution: false });
  return inputs;
}

function findLegacyWorkspaceFact(harnessDir: string): string | null {
  const storePath = path.join(harnessDir, "store.db");
  if (existsSync(storePath)) return `a store already exists at ${storePath} — inspect it with mstar status validate instead of initializing`;
  const first = legacyWorkspaceInputs(harnessDir)[0];
  if (first === undefined) return null;
  if (!first.execution) return `legacy issue data exists at ${first.path} and prevents store initialization`;
  // Every step names the selected control root: the operator runs these for
  // exactly this checkout.
  // see packages/commands/src/families/status.ts
  const harness = `'${harnessDir.replace(/'/g, "'\\''")}'`;
  const ladder =
    `"mstar store migrate --harness ${harness} --out <path>", review the manifest, then ` +
    `"mstar store migrate --harness ${harness} --apply --manifest <path>", then ` +
    `"mstar store activate --harness ${harness} --manifest <path> --operator <name>"`;
  return (
    `legacy execution state exists at ${first.path} and prevents store initialization. For a fresh workspace, run ` +
    `"mstar harness init" then "mstar store init --harness ${harness}". Execution state is never imported: ` +
    `execution-only history is retired by "mstar store init --discard-legacy --harness ${harness}", and a tree that ` +
    `also holds an iterations README first needs the reviewed legacy-input retirement (${ladder}), ` +
    `then the same discard. File-era residual registers are migrated with 5.x or 6.0.0-rc.1 "mstar store migrate" ` +
    `before upgrading to 6.0.0-rc.2.`
  );
}

function legacyPreflightRefusal(detail: string, cause: unknown): StoreError {
  return Object.assign(
    new StoreError(
      "store.upgrade-state-changed",
      `the legacy-input preflight failed (${detail}: ${cause instanceof Error ? cause.message : String(cause)}); ` +
        `no execution store was created or changed.`,
      { reason: "discard-legacy-preflight-failed" },
    ),
    {
      recovery:
        "repair the legacy input layout (a readable workflows/ or iterations/ directory and readable input files), then rerun mstar store init --discard-legacy --harness <abs>. File-era residual registers are left untouched here; migrate them with 5.x or 6.0.0-rc.1 `mstar store migrate` before upgrading to 6.0.0-rc.2.",
    },
  );
}

/** Enumerate and readability-check every blocking legacy input. Runs BEFORE any
 * collaboration lane or store exists, so an unusable layout strands nothing.
 * see docs/specs/architecture/collaboration-authority.md */
function preflightLegacyInputs(harnessDir: string): LegacyWorkspaceInput[] {
  let inputs: LegacyWorkspaceInput[];
  try {
    inputs = legacyWorkspaceInputs(harnessDir);
  } catch (error) {
    throw legacyPreflightRefusal("the harness layout cannot be enumerated", error);
  }
  for (const input of inputs) {
    try {
      if (!statSync(input.path).isFile()) throw new Error("not a regular file");
      readFileSync(input.path);
    } catch (error) {
      throw legacyPreflightRefusal(`the legacy input ${input.path} is not a readable regular file`, error);
    }
  }
  return inputs;
}

/**
 * Plan the retirement destinations for already-preflighted inputs.
 * see docs/specs/architecture/collaboration-authority.md
 */
function planLegacyInputs(
  harnessDir: string,
  epoch: number,
  preflighted?: readonly LegacyWorkspaceInput[],
): Array<{ kind: LegacyWorkspaceInput["kind"]; fromPath: string; toPath: string }> {
  const root = path.join(harnessDir, "retired-legacy", String(epoch));
  const inputs = preflighted === undefined ? preflightLegacyInputs(harnessDir) : [...preflighted];
  return inputs.map((input) => {
    return {
      kind: input.kind,
      fromPath: input.path,
      toPath: path.join(root, path.relative(harnessDir, input.path)),
    };
  });
}

function contextOf(input: StoreInput, invocation: InvocationContext): StoreContext {
  const resolved = resolveProcessHarnessDir(invocation.cwd, input.harness);
  const harnessDir = resolved ?? (input.harness === undefined ? invocation.cwd : path.resolve(input.harness));
  return { harnessDir };
}
function absoluteFile(value: string, flag: string): string {
  if (!path.isAbsolute(value)) throw new SddScriptError(`${flag} must be an absolute path`, 2);
  return value;
}
function outputPath(value: string | undefined, cwd: string): string | undefined {
  return value === undefined ? undefined : resolveCliPath(value, cwd);
}
function publishReport(
  out: string | undefined,
  value: unknown,
): { out: string | null; reportError: { code: string; message: string } | null } {
  if (out === undefined) return { out: null, reportError: null };
  const target = path.resolve(out);
  let tmp: string | null = null;
  try {
    mkdirSync(path.dirname(target), { recursive: true });
    tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${randomUUID()}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    linkSync(tmp, target);
    return { out: target, reportError: null };
  } catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error ? String(error.code) : "";
    return {
      out: null,
      reportError: {
        code: "store.report-not-published",
        message:
          code === "EEXIST"
            ? `A file already exists at ${target}; a report is create-only and never overwrites an existing file. The operation itself completed as reported.`
            : `The report could not be published at ${target} (${error instanceof Error ? error.message : String(error)}). The operation itself completed as reported.`,
      },
    };
  } finally {
    if (tmp !== null) {
      try {
        rmSync(tmp, { force: true });
      } catch {
      }
    }
  }
}

function defaultBackupManifestPath(harnessDir: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return path.join(harnessDir, "archived", "recovery", `repository-${stamp}-${randomUUID().slice(0, 8)}.json`);
}
function jsonFile<T>(value: string, flag: string): T {
  // The absolute-path boundary is decided BEFORE the read: a relative value is
  // caller input, and its own diagnostic must not be masked by the I/O error
  // handling below.
  const absolute = absoluteFile(value, flag);
  let text: string;
  try { text = readFileSync(absolute, "utf8"); }
  catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : "";
    const kind = flag === "--attestation" ? "attestation" : "operator-file";
    const diagnosticCode = code === "ENOENT" ? `store.${kind}-missing` : `store.${kind}-unreadable`;
    throw Object.assign(new SddScriptError(`${flag} could not be read`, 2), { code: diagnosticCode });
  }
  try { return JSON.parse(text) as T; }
  catch { throw Object.assign(new SddScriptError(`${flag} is not valid JSON`, 2), { code: flag === "--attestation" ? "store.attestation-malformed" : "store.operator-file-malformed" }); }
}
function required(value: string | undefined, flag: string): string {
  if (value === undefined || value.trim() === "") throw new SddScriptError(`${flag} is required`, 2);
  return value;
}
function expectStoreRevision(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const revision = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new SddScriptError("--expect-store must be a non-negative integer collaboration store revision", 2);
  }
  return revision;
}
function requireInputs(input: StoreInput, fields: readonly (keyof StoreInput)[]): void {
  const missing = fields.filter((field) => typeof input[field] !== "string" || input[field]!.trim() === "");
  if (missing.length > 0) {
    throw new SddScriptError(`${missing.map((field) => `--${field}`).join(", ")} ${missing.length === 1 ? "is" : "are"} required`, 2);
  }
}

async function execute(id: string, input: StoreInput, invocation: InvocationContext): Promise<CommandEnvelope> {
  if (id.startsWith("store.collaboration.")) return executeCollaboration(id, input, invocation);
  try {
    const context = contextOf(input, invocation);
    switch (id) {
      case "store.init": {
        if (input.discardLegacy === true) {
          // Execution-only inputs (status.json and workflow snapshots) carry no
          // collaboration fact, so a bare tree may publish a FRESH collaboration
          // lane through the normal initializer and retire them. A tree holding a
          // project register or an iteration index is collaboration-bearing and
          // keeps the reviewed register-migration requirement: those rows are
          // never discarded.
          // Execution-only facts (status.json and workflow snapshots) carry no
          // collaboration data. They may publish a fresh lane, or reuse the
          // ACTIVE lane this checkout already has, with no register activation.
          // A store this same discard left staged is the retry anchor.
          // see docs/specs/architecture/collaboration-authority.md
          const storePresent = existsSync(storeDbPath(context));
          let stagedBootstrap = false;
          if (storePresent) {
            try {
              const staged = await openStore(context, "read");
              try {
                const marker = staged.db.prepare("select legacy_input_retirement from store_meta where id = 1").get() as
                  | { legacy_input_retirement?: unknown }
                  | undefined;
                stagedBootstrap =
                  staged.execution?.authorityState === "staged" && marker?.legacy_input_retirement === "started";
              } finally {
                staged.close();
              }
            } catch {
              // An unreadable store is the gate's refusal to make.
              // see docs/specs/architecture/collaboration-authority.md
              stagedBootstrap = false;
            }
          }
          let executionOnlyInputs = false;
          let preflighted: LegacyWorkspaceInput[] | null = null;
          if (!storePresent || stagedBootstrap) {
            // Every legacy input is enumerated and proven readable BEFORE any
            // lane is published, so a refused layout strands nothing.
            // see docs/specs/architecture/collaboration-authority.md
            preflighted = preflightLegacyInputs(context.harnessDir);
            // A retried bootstrap may have moved its last input already: the
            // staged store's own retirement ledger then records the original
            // facts, so an empty file set is not reclassified as a register
            // migration. Only execution-era kinds can come from that bootstrap.
            // see docs/specs/architecture/collaboration-authority.md
            const ledger = stagedBootstrap ? await readLegacyRetirement(context) : [];
            const executionOnlyKind = (kind: string): boolean =>
              kind === "status" || kind === "workflow-snapshot";
            executionOnlyInputs =
              (preflighted.length > 0 || ledger.length > 0) &&
              preflighted.every((entry) => entry.execution) &&
              ledger.every((row) => executionOnlyKind(row.kind));
          }
          let laneEpoch: number;
          let resumed: boolean;
          let needsPlan: boolean;
          if (executionOnlyInputs) {
            // A missing lane is published fresh here; an existing same-root
            // ACTIVE lane (for example one an earlier `store upgrade` published,
            // or the one this discard itself published) is reused. A lane staged
            // with register evidence, or bound elsewhere, still refuses from the
            // initializer.
            // see docs/specs/architecture/collaboration-authority.md
            ({ epoch: laneEpoch } = await ensureCollaborationAuthority(context));
            resumed = storePresent;
            // Plan from the CURRENT inputs, not the ledger count: a resumed
            // bootstrap must also retire an execution-era input that appeared
            // after the interrupted attempt. Recorded rows reconcile by ledger.
            // see packages/engine/src/application/store-activation.ts
            needsPlan = (preflighted ?? []).length > 0;
          } else {
            ({ epoch: laneEpoch, resumed, needsPlan } = await assertDiscardLegacyApplicable(context));
          }
          const plan = needsPlan ? planLegacyInputs(context.harnessDir, laneEpoch, preflighted ?? undefined) : null;
          const bootstrappedLane = executionOnlyInputs;
          const collaboration = await ensureCollaborationAuthority(context);
          const freshStore = !existsSync(storeDbPath(context));
          if (freshStore) {
            (await initializeStore(context, { authorityState: "staged", legacyInputRetirement: "started" })).close();
          }
          const root = path.join(context.harnessDir, "retired-legacy", String(laneEpoch));
          let discarded: LegacyRetirementRow[];
          try {
            // A resumed bootstrap may meet an execution-era input that appeared
            // after the interrupted attempt: record it in the same ledger before
            // retirement so the replay retires it too. Existing rows are left
            // untouched by the insert-or-ignore plan.
            // see packages/engine/src/application/store-activation.ts
            if (plan !== null && resumed) {
              await planLegacyRetirement(
                context,
                plan.map((entry) => ({
                  kind: entry.kind,
                  fromPath: entry.fromPath,
                  toPath: entry.toPath,
                  sha256: createHash("sha256").update(readFileSync(entry.fromPath)).digest("hex"),
                })),
              );
            }
            discarded = await retireLegacyInputs(context, root, plan);
          } catch (error) {
            // A retirement that failed before recording any ledger row leaves no
            // resume work only when the lane pre-existed: that zero-row store is
            // removed. When THIS attempt published the lane, the staged store and
            // its started marker are the retry anchor - removing them would strand
            // a lane no activation can publish.
            // see docs/specs/architecture/collaboration-authority.md
            if (freshStore && !bootstrappedLane) {
              let rows: LegacyRetirementRow[] | null = null;
              try {
                rows = await readLegacyRetirement(context);
              } catch {
                rows = null;
              }
              if (rows !== null && rows.length === 0) {
                const storePath = storeDbPath(context);
                for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(`${storePath}${suffix}`, { force: true });
              }
            }
            throw error;
          }
          const handle = await openStore(context, "read");
          try {
            return ok(id, {
              storeId: handle.storeId,
              epoch: handle.epoch,
              schemaVersion: handle.schemaVersion,
              authorityState: "active",
              collaboration: {
                repoKey: collaboration.repoKey,
                mode: collaboration.mode,
                storeId: collaboration.storeId,
                epoch: collaboration.epoch,
                state: collaboration.state,
              },
              discardedInputs: discarded.map((row) => ({
                kind: row.kind,
                from: row.fromPath,
                to: row.toPath,
                sha256: row.sha256,
              })),
              resumed,
              executionRowsRestored: 0,
            });
          } finally { handle.close(); }
        }
        const fact = findLegacyWorkspaceFact(context.harnessDir);
        if (fact !== null) throw new StoreError("store.already-exists", `${fact}. Nothing was created.`);
        const collaboration = await ensureCollaborationAuthority(context);
        const handle = await initializeStore(context);
        try {
          return ok(id, {
            storeId: handle.storeId,
            epoch: handle.epoch,
            schemaVersion: handle.schemaVersion,
            authorityState: "active",
            collaboration: {
              repoKey: collaboration.repoKey,
              mode: collaboration.mode,
              storeId: collaboration.storeId,
              epoch: collaboration.epoch,
              state: collaboration.state,
            },
          });
        } finally { handle.close(); }
      }
      case "store.upgrade": {
        // The collaboration schema ladder only: execution state is disposable
        // and is never upgraded or imported.
        // see docs/specs/architecture/store-authority.md
        requireInputs(input, ["operator"]);
        const operator = required(input.operator, "--operator");
        await assertCollaborationUpgradeReady(context);
        const collaborationUpgrade = await upgradeExistingCollaborationStore(context, operator);
        if (collaborationUpgrade !== null) {
          // The verified existing-lane path: the read gate above proved the lane
          // ACTIVE and current, and the upgrade (or its replay) already returned.
          // Never open the disposable execution store here - a lane beside an
          // earlier execution generation is not a reason to refuse, and the
          // combined-source safeguard belongs only to establishing a missing lane.
          // see packages/engine/src/kernel/collaboration-store.ts
          return ok(id, { authorityState: "active", collaboration: collaborationUpgrade });
        }
        const authority = await ensureCollaborationAuthority(context);
        return ok(id, { authorityState: authority.state });
      }
      case "store.backup": {
        const out = outputPath(input.out, invocation.cwd) ?? defaultBackupManifestPath(context.harnessDir);
        const manifest = absoluteFile(out, "--out");
        const receipt: RepositoryBackupReceipt = await backupRepositoryStores(context, { out: manifest });
        return ok(id, receipt);
      }
      case "store.migrate": {
        if (input.apply !== true && input.manifest !== undefined) throw new SddScriptError("--manifest is only meaningful with --apply", 2);
        if (input.apply === true) {
          const manifest = jsonFile<MigrationManifest>(required(input.manifest, "--manifest"), "--manifest");
          if (manifest === null || typeof manifest !== "object" || manifest.version === undefined) throw new SddScriptError("--manifest does not carry a MigrationManifest", 2);
          return ok(id, await applyStoreMigration(context, manifest));
        }
        const manifest = await planStoreMigration(context);
        const report = publishReport(outputPath(input.out, invocation.cwd), manifest);
        return ok(id, {
          controlRoot: manifest.controlRoot,
          sourceSetDigest: manifest.sourceSetDigest,
          sources: manifest.sources.map(({ project, relativePath, entryCount, sha256 }) => ({ project, relativePath, entryCount, sha256 })),
          mappings: manifest.mappings.length,
          unresolved: manifest.unresolved.length,
          blocksApply: manifest.blocksApply,
          manifestFile: report.out,
          reportError: report.reportError,
          nextStep: manifest.blocksApply ? "resolve the unresolved mappings in review, then re-preview" : "have the manifest reviewed, then apply with --apply --manifest <path>",
        });
      }
      case "store.activate": {
        // The generated attestation records the invoking operator, so
        // `--operator` is required; `--attestation <absolute-json>` stays an
        // optional 1:1 override of the generated document, never a merge.
        requireInputs(input, ["manifest", "operator"]);
        const manifest = jsonFile<MigrationManifest>(required(input.manifest, "--manifest"), "--manifest");
        const attestation = input.attestation === undefined ? undefined : jsonFile<ActivationAttestation>(input.attestation, "--attestation");
        const applied = await appliedReceiptFor(context, manifest);
        const receipt = await activateStore(context, applied, attestation, {}, { operator: required(input.operator, "--operator") });
        const report = publishReport(outputPath(input.out, invocation.cwd), receipt);
        return ok(id, { ...receipt, out: report.out, reportError: report.reportError });
      }
      case "store.retire": {
        const manifest = jsonFile<MigrationManifest>(required(input.manifest, "--manifest"), "--manifest");
        const activation = await activationReceiptFor(context, manifest);
        const receipt = await retireStoreSources(context, activation);
        const report = publishReport(outputPath(input.out, invocation.cwd), receipt);
        return ok(id, { ...receipt, out: report.out, reportError: report.reportError });
      }
      case "store.composite-abandon": {
        requireInputs(input, ["operation", "operator", "reason"]);
        return ok(
          id,
          await abandonCompositeReservation(context, {
            operationId: required(input.operation, "--operation"),
            operator: required(input.operator, "--operator"),
            reason: required(input.reason, "--reason"),
          }),
        );
      }
      default: throw new Error(`unsupported store command ${id}`);
    }
  } catch (error) {
    return refused(id, error, invocation);
  }
}
/**
 * The engine validates the full operator attestation. Its published schema and
 * semantic constraints are shared with terminal adoption; the option remains
 * a file path and is never an inline JSON input.
 */

async function executeCollaboration(id: string, input: StoreInput, invocation: InvocationContext): Promise<CommandEnvelope> {
  const verb = id.slice("store.collaboration.".length) as (typeof collaborationVerbs)[number];
  try {
    const target = absoluteFile(required(input.harness, "--harness"), "--harness");
    const context: StoreContext = { harnessDir: path.resolve(target) };
    const out = outputPath(input.out, invocation.cwd) === undefined
      ? undefined
      : absoluteFile(outputPath(input.out, invocation.cwd)!, "--out");
    const writeReceipt = (value: unknown) => publishReport(out, value);
    if (verb === "show") {
      const location = resolveCollaborationLocation(context);
      if (location.mode === "remote") return ok(id, { mode: location.mode, ...(await readRemoteStatus(context)) });
      return ok(id, { mode: location.mode, ...(await readRepositoryBinding(context)) });
    }
    if (verb === "bind") {
      requireInputs(input, ["provider", "remoteProject", "operation"]);
      const repoRoot = resolveRepoRoot(context.harnessDir) ?? resolveRepoRoot(invocation.cwd) ?? invocation.cwd;
      const repo = readRepoLinearBinding(repoRoot);
      if (repo.kind === "invalid") return refused(id, Object.assign(new Error(repo.message), { code: repo.code }), invocation);
      const provider = required(input.provider, "--provider");
      const enabled = repo.kind === "bound" && repo.binding.enabled;
      if (!enabled || provider !== "linear") {
        const why = repo.kind === "absent"
          ? repo.message.replace(/^\[?linear\.[a-z-]+\]?:?\s*/, "")
          : "a [linear] block exists in the repository .mstarc but enabled is not true";
        return refused(id, Object.assign(new Error(`[linear.provider-disabled] Provider "${provider}" is not enabled here: ${why}`), { code: "linear.provider-disabled" }), invocation);
      }
      if (repo.kind !== "bound") return refused(id, new Error("[linear.provider-disabled] no repository [linear] block"), invocation);
      const expectedStoreRevision = expectStoreRevision(input.expectStore);
      return ok(id, await bindRepositoryBinding(context, {
        provider,
        workspace: repo.binding.workspace,
        team: repo.binding.team,
        remoteProject: required(input.remoteProject, "--remote-project"),
      }, {
        operationId: required(input.operation, "--operation"),
        ...(expectedStoreRevision === undefined ? {} : { expectedStoreRevision }),
      }));
    }
    if (verb === "plan") {
      const manifest = await planCollaborationCutover(context);
      const report = writeReceipt(manifest);
      return ok(id, { ...manifest, manifestFile: report.out, reportError: report.reportError });
    }
    if (verb === "apply") {
      const manifest = jsonFile<CutoverManifest>(required(input.manifest, "--manifest"), "--manifest");
      const receipt = await applyCollaborationCutover(context, manifest);
      const report = writeReceipt(receipt);
      return ok(id, { ...receipt, receiptFile: report.out, reportError: report.reportError });
    }
    if (verb === "activate") {
      requireInputs(input, ["manifest", "operator", "attestation"]);
      const manifest = jsonFile<CutoverManifest>(input.manifest!, "--manifest");
      const attestation = jsonFile<ActivationAttestation>(input.attestation!, "--attestation");
      const receipt = await activateCollaborationCutover(context, manifest, {
        operator: required(input.operator, "--operator"),
        attestation,
      });
      const report = writeReceipt(receipt);
      return ok(id, { ...receipt, receiptFile: report.out, reportError: report.reportError });
    }
    if (verb === "adopt") {
      const adoption = await adoptCollaborationBinding(context, {
        ...(input.expectStore === undefined
          ? {}
          : { expectStoreId: required(typeof input.expectStore === "string" ? input.expectStore : String(input.expectStore), "--expect-store") }),
      });
      const report = writeReceipt(adoption);
      return ok(id, { ...adoption, receiptFile: report.out, reportError: report.reportError });
    }
    if (verb === "restore") {
      requireInputs(input, ["backup", "operator", "attestation"]);
      const receipt = jsonFile<RepositoryBackupReceipt>(input.backup!, "--backup");
      const attestation = jsonFile<ActivationAttestation>(input.attestation!, "--attestation");
      const authority = await restoreCollaborationBackup(context, receipt, {
        operator: required(input.operator, "--operator"),
        attestation,
        manifestPath: absoluteFile(required(input.backup, "--backup"), "--backup"),
      });
      const report = writeReceipt(authority);
      return ok(id, { authority, manifestPath: receipt.manifestPath, receiptFile: report.out, reportError: report.reportError });
    }
    if (verb === "migrate-export") {
      const exported = await exportRemoteMigration(context, {
        migrationId: required(input.migrationId, "--migration-id"),
        out: absoluteFile(required(input.out, "--out"), "--out"),
      });
      return ok(id, exported);
    }
    if (verb === "withdraw") {
      // see packages/engine/src/kernel/collaboration-identity.ts (clearSelectorObservation) — the engine publishes the receipt itself, create-only and before the first removal.
      const receiptFile = absoluteFile(required(input.out, "--out"), "--out");
      const receipt = await clearSelectorObservation(context, {
        operator: required(input.operator, "--operator"),
        reason: required(input.reason, "--reason"),
        out: receiptFile,
      });
      return ok(id, { ...receipt, receiptFile });
    }
    throw new SddScriptError(`unknown store collaboration verb ${verb}`, 2);
  } catch (error) {
    return refused(id, error, invocation);
  }
}

function collaborationDefinition(verb: (typeof collaborationVerbs)[number]): CommandDefinition<StoreInput, unknown> {
  const id = `store.collaboration.${verb}`;
  const optionsByVerb: Record<(typeof collaborationVerbs)[number], (keyof StoreInput)[]> = {
    plan: ["harness", "out"],
    apply: ["harness", "manifest", "out"],
    activate: ["harness", "manifest", "operator", "attestation", "out"],
    restore: ["harness", "backup", "operator", "attestation", "out"],
    adopt: ["harness", "expectStore", "out"],
    bind: ["harness", "provider", "remoteProject", "operation", "expectStore"],
    show: ["harness"],
    "migrate-export": ["harness", "migrationId", "out"],
    withdraw: ["harness", "operator", "reason", "out"],
  };
  const optionKeys = optionsByVerb[verb];
  const shape = Object.fromEntries(optionKeys.map((key) => [key, true])) as { [Key in keyof StoreInput]?: true };
  const optionHelp: Partial<Record<keyof StoreInput, string>> = {
    harness: "absolute path to this checkout's harness (the operation target, never discovered from the working directory)",
    manifest: verb === "apply"
      ? "absolute path to the reviewed cutover manifest `store collaboration plan` wrote"
      : "absolute path to the reviewed cutover manifest this activation addresses",
    backup: "absolute path to the repository backup manifest `store backup` published (both verified images must still match it)",
    operator: verb === "withdraw"
      ? "the operator performing this withdrawal, recorded in its receipt as the approving actor"
      : "the invoking operator, recorded as the approving actor of this activation or restore",
    reason: "why this checkout no longer belongs to the selector it observed; recorded verbatim in the withdrawal receipt",
    attestation: "absolute path to the operator's full ActivationAttestation JSON (a collaboration fence additionally requires its cutover block)",
    out: verb === "migrate-export"
      ? "absolute path for the migration manifest this export writes; the document is create-only and never overwrites an existing file"
      : verb === "withdraw"
        ? "absolute path for the withdrawal receipt; the receipt is create-only, never overwrites an existing file, and is published BEFORE anything is removed"
        : "optional absolute path for the receipt or manifest this verb writes",
    expectStore: verb === "bind"
      ? "optional collaboration store revision; when supplied the binding is refused if the store moved"
      : "optional store id this adoption must match (refuses any other live authority)",
    provider: "provider name; only `linear` is supported",
    remoteProject: "the external Linear project this repository mirrors; workspace and team come from .mstarc [linear]",
    migrationId: "caller-owned lowercase UUID that keys every derived operation id; a new id is required for changed content",
  };
  const options = optionKeys.map((key) => ({
    key,
    flags: key === "expectStore" && verb === "bind"
      ? "--expect-store <n>"
      : key === "operation" && verb === "bind"
        ? "--operation <id>"
        : optionFlags[key],
    required:
      key === "harness" ||
      (verb === "bind" && (key === "provider" || key === "remoteProject" || key === "operation")) ||
      (verb === "migrate-export" && (key === "migrationId" || key === "out")) ||
      (verb === "withdraw" && (key === "operator" || key === "reason" || key === "out")) ||
      (key === "backup" && verb === "restore"),
    ...(optionHelp[key] === undefined ? {} : { help: optionHelp[key] }),
  }));
  const descriptions: Record<(typeof collaborationVerbs)[number], string> = {
    plan: "Inspect the combined source read-only and write a reviewable cutover manifest. Reports unsupported or ambiguous legacy facts; it guesses no adoption.",
    apply: "Stage and verify the reviewed manifest in the canonical collaboration target. An identical staged receipt is reused; a target that progressed past verification is never restaged.",
    activate: "Publish the verified target for this exact manifest after the operator's stop evidence: this resumes its own durable fence or replays its already committed activation, and never republishes another source's authority.",
    restore: "Restore the collaboration image of a verified pair into an ABSENT canonical target, create-only, with a bumped collaboration epoch and a recorded restore receipt. Never overwrites, quarantines or deletes an existing authority.",
    adopt: "Bind THIS checkout to an already published authority whose recorded lineage proves the exact live store and epoch. Mutates no collaboration data; refuses a missing, ambiguous or mismatched lineage and never overwrites a binding.",
    bind: "Record which external Linear project this repository mirrors; workspace and team come from the repository's .mstarc [linear] block, and a different remote project is refused.",
    show: "Show this repository's Linear mirror binding, or the named absence when it mirrors none; a remote checkout reports its singleton scope, generation and freshness.",
    "migrate-export":
      "Read this repository's issues, their five history members and its milestones from ONE deferred collaboration read transaction, then publish the portable manifest `remote migrate-admit` consumes. Exit 0 discloses {manifestDigest, issues, milestones, sourceRevision} only after a create-only publish; an existing --out refuses migration.output-exists and stays byte-identical, and any publish failure removes the temp file and exits non-zero. Identity, timestamps and revision are preserved, and a remote checkout is refused (export BEFORE the remote bind retires the lane).",
    withdraw:
      "Clear a selector observation this checkout can no longer confirm, after the canonical origin is proven to publish none: publish a create-only receipt at --out, then remove `collaboration-selector-observation.json`. A still-published selector, an unreachable origin, another repository's observation or any unsettled outbox intent refuses before a byte is removed; a v3 remote binding is retired only behind that proven-zero-intent cache.",
  };
  return {
    id,
    cli: { path: ["store", "collaboration", verb], aliases: [], arguments: [], options },
    input: inputSchema.pick(shape),
    rootInputs: [],
    output: commandEnvelopeSchema,
    effects: verb === "show" ? ["read"] : ["read", "write"],
    description: descriptions[verb],
    execute: (input, invocation) => execute(id, input, invocation),
  };
}

async function readRemoteDocument(
  invocation: InvocationContext,
  value: string | undefined,
  flag: string,
): Promise<Readonly<{ text: string; document: unknown }>> {
  if (value === undefined || value.trim() === "") throw new SddScriptError(`${flag} is required`, 2);
  let raw: string;
  if (value === "-") {
    raw = await invocation.effects.readInput();
  } else {
    let bytes: Buffer;
    try {
      bytes = readFileSync(value);
    } catch (error) {
      throw new SddScriptError(`${flag} ${value} cannot be read: ${error instanceof Error ? error.message : String(error)}`, 2);
    }
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      throw new SddScriptError(
        `${flag} ${value} begins with a UTF-8 byte-order mark, so its text cannot be reproduced byte-for-byte. ` +
          "Nothing was read; re-encode the document without a BOM and pass it again.",
        2,
      );
    }
    try {
      raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (error) {
      throw new SddScriptError(
        `${flag} ${value} is not valid UTF-8 (${error instanceof Error ? error.message : String(error)}), so it cannot be ` +
          "read byte-for-byte. Nothing was read; re-export the document and pass that file, or pass a UTF-8 document.",
        2,
      );
    }
  }
  if (raw.trim() === "") throw new SddScriptError(`${flag} received no content; pass a JSON document`, 2);
  try {
    return { text: raw, document: JSON.parse(raw) };
  } catch (error) {
    throw new SddScriptError(`${flag} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, 2);
  }
}

async function readRemoteJson(invocation: InvocationContext, value: string | undefined, flag: string): Promise<unknown> {
  return (await readRemoteDocument(invocation, value, flag)).document;
}

async function executeRemote(id: string, input: StoreInput, invocation: InvocationContext): Promise<CommandEnvelope> {
  const verb = id.slice("store.collaboration.remote.".length) as (typeof remoteVerbs)[number];
  try {
    const target = absoluteFile(required(input.harness, "--harness"), "--harness");
    const context: StoreContext = { harnessDir: path.resolve(target) };
    if (verb === "status") {
      return ok(id, await readRemoteStatus(context));
    }
    if (verb === "bind") {
      const batch = await readRemoteJson(invocation, input.input, "--input");
      return ok(id, await bindRemoteAuthority(context, batch));
    }
    if (verb === "observe") {
      const submission = await readRemoteJson(invocation, input.input, "--input");
      return ok(id, await ingestRemoteObservation(context, submission));
    }
    if (verb === "adopt-issue") {
      const adoption = await readRemoteJson(invocation, input.input, "--input");
      return ok(id, await prepareRemoteAdoption(context, {
        issueId: required(input.issue, "--issue"),
        operationId: required(input.operation, "--operation"),
        adoption,
      }));
    }
    if (verb === "migrate-admit") {
      const manifest = await readRemoteDocument(invocation, input.input, "--input");
      return ok(id, await admitRemoteBatchDocument(context, manifest.document, manifest.text, input.from));
    }
    if (verb === "migrate-dispatch") {
      if (input.operation !== undefined) {
        if (input.batch !== undefined || input.next === true) {
          throw new SddScriptError(
            "migrate-dispatch takes either --operation <uuid> or --batch <uuid> --next, never both",
            2,
          );
        }
        return ok(id, await dispatchRemoteBatch(context, { operationId: input.operation }));
      }
      if (input.batch !== undefined && input.next === true) {
        return ok(id, await dispatchRemoteBatch(context, { batchId: input.batch, next: true }));
      }
      throw new SddScriptError("migrate-dispatch needs --operation <uuid> or --batch <uuid> --next", 2);
    }
    if (verb === "migrate-receipt") {
      const receipt = await readRemoteJson(invocation, input.input, "--input");
      return ok(id, await recordRemoteBatchReceipt(context, receipt));
    }
    throw new SddScriptError(`unknown store collaboration remote verb ${verb}`, 2);
  } catch (error) {
    return refused(id, error, invocation);
  }
}

const remoteInputDocuments: Partial<Record<(typeof remoteVerbs)[number], z.ZodType>> = {
  bind: remoteBindDocumentSchema,
  observe: remoteObserveDocumentSchema,
  "adopt-issue": remoteAdoptionDocumentSchema,
  "migrate-admit": remoteMigrationManifestSchema,
  "migrate-receipt": remoteBatchReceiptDocumentSchema,
};

function remoteDefinition(verb: (typeof remoteVerbs)[number]): CommandDefinition<StoreInput, unknown> {
  const id = `store.collaboration.remote.${verb}`;
  const optionsByVerb: Record<(typeof remoteVerbs)[number], (keyof StoreInput)[]> = {
    status: ["harness"],
    bind: ["harness", "input"],
    observe: ["harness", "input"],
    "adopt-issue": ["harness", "issue", "operation", "input"],
    "migrate-admit": ["harness", "input", "from"],
    "migrate-dispatch": ["harness", "operation", "batch", "next"],
    "migrate-receipt": ["harness", "input"],
  };
  const optionKeys = optionsByVerb[verb];
  const shape = Object.fromEntries(optionKeys.map((key) => [key, true])) as { [Key in keyof StoreInput]?: true };
  const optionHelp: Partial<Record<keyof StoreInput, string>> = {
    harness: "absolute path to this checkout's harness (the operation target, never discovered from the working directory)",
    issue: "the exact immutable Linear provider issue id (a UUID, never a display id such as ENG-42)",
    operation: "caller-owned UUID for this adoption intent; unique across the repository",
    input: `path to the strict JSON document, or - for stdin; the document shape publishes as payloadSchemas.inputDocument in \`mstar schema --command ${id}\``,
    from: "zero-based index into the manifest's issues; each admission admits at most 100 items, and the milestone set rides only with --from 0",
    batch: "the batch id migrate-admit returned; with --next it dispatches the batch's next enqueued item",
    next: "dispatch the batch's next enqueued item (requires --batch); the suffix stays enqueued for later dispatches",
  };
  const descriptions: Record<(typeof remoteVerbs)[number], string> = {
    status:
      "Report the checked selector/phase, this checkout's remote binding, and the bound repository's latest revision, completeness, asOf, provider scope and access verdict. Reads and creates nothing; no provider content is printed.",
    bind:
      "Verify one ScopeCheck per selected project and create or advance this checkout's private remote cache lane. Every check must prove the exact selected tenant/team/project and all five capabilities; the lane records the reviewed selector commit/generation.",
    observe:
      "Accept one verification/observation submission and replace the repository's cache evidence atomically. A negative check records the invalidation and returns its named refusal; a partial snapshot is stored as partial. It never creates or adopts an issue.",
    "adopt-issue":
      "Validate a strict adoption document against the exact observed, UNMARKED native issue and freeze it as ONE durable outbox intent under --operation. The returned state is the durable fact: an enqueued intent is not an adopted issue. A marked or differently referenced issue refuses, and no title, native status or caller-supplied scope adopts.",
    "migrate-admit":
      "Admit one bounded migration window from ONE complete observation. Every window item is identified by its migration key (migrationId + issueRef, or migrationId + milestones) and reports state outstanding|content-changed|rebound|rebased|observed-binding|replayed: a never-recorded row is frozen; a provably-unsent abandoned item is re-admitted under attempt + 1; an enqueued row whose content changed is abandoned with reason content-changed and refrozen at attempt + 1; an unchanged enqueued row from an older observation is rebound into the new batch (same operation id, attempt and frozen request); a milestone project-replace whose frozen journal head moved is rebased at attempt + 1 with the current head (an unchanged head rebinds, a source milestone id already present refuses remote.scope-mismatch, and under a multi-head journal a milestone set that needs an unsent request reports journal-fork with its row untouched while the issue items proceed); an issue reference the new observation already binds is proved only by a confirmed local row (replayed) and otherwise reported as observed-binding: every enqueued row of that key is abandoned with reason observed-binding, nothing is frozen, and the owner is derived only from confirmed evidence with ownerProven false when none exists; the same observation replays idempotently. Items already in flight (unconfirmed) or forked (conflict) are reported in leftBehind and never touched, and a prior batch left with no enqueued item is marked superseded. Only the requested window is validated, so an observation carrying earlier windows' real effects is expected. A conflict that a confirmed repair has merged is exempt from the binding's FIFO; any other unsettled intent outside this migration refuses remote.dispatch-refused. No permit is issued here: every frozen item is enqueued with no attempt id, so a lost admission response is provably unsent — dispatch items from the returned batch. Items outside the window are not examined.",
    "migrate-dispatch":
      "Dispatch ONE enqueued item of an admitted migration batch: `--operation <uuid>` names the exact intent, `--batch <uuid> --next` takes the batch's next enqueued item. Only that item becomes unconfirmed (its own attempt id) and ONLY this first dispatch returns the single-item permit (projectKey, frozen request, admission observation, expiresAt, remaining enqueued count); the suffix stays enqueued. Batch-and-project membership is proved (`--next`/`--operation`), and a cross-project or non-member envelope refuses. Any later dispatch of that item returns its durable state {operationId, attemptId, state, requestHash} with no permit, even inside the window, and a moved observation, a closed window or revoked access refuses the next enqueued item with observation-stale, permit-expired or access-revoked without changing a row. A batch item is never dispatched through outbox-dispatch.",
    "migrate-receipt":
      "Settle every per-item outcome of one admitted batch in ONE transaction and invalidate the observation base at most once. A partial receipt is legal: unsettled items stay recoverable with outbox-reconcile, outbox-resolve or outbox-abandon.",
  };
  const effects: Record<(typeof remoteVerbs)[number], readonly CommandEffect[]> = {
    status: ["read"],
    bind: ["read", "write"],
    observe: ["read", "write"],
    "adopt-issue": ["read", "write"],
    "migrate-admit": ["read", "write"],
    "migrate-dispatch": ["read", "write"],
    "migrate-receipt": ["read", "write"],
  };
  const options = optionKeys.map((key) => ({
    key,
    flags: optionFlags[key],
    required:
      key === "harness" ||
      (verb === "migrate-receipt" && key === "input") ||
      (verb === "migrate-admit" && key === "input") ||
      (verb === "adopt-issue" && (key === "issue" || key === "operation" || key === "input")),
    ...(optionHelp[key] === undefined ? {} : { help: optionHelp[key] }),
  }));
  return {
    id,
    cli: { path: ["store", "collaboration", "remote", verb], aliases: [], arguments: [], options },
    input: inputSchema.pick(shape),
    ...(remoteInputDocuments[verb] === undefined ? {} : { payloads: { inputDocument: { schema: remoteInputDocuments[verb] } } }),
    rootInputs: [],
    output: commandEnvelopeSchema,
    effects: effects[verb],
    description: descriptions[verb],
    execute: (input, invocation) => executeRemote(id, input, invocation),
  };
}

function cliDefinition(id: string): CommandDefinition<StoreInput, unknown> {
  const verb = id.slice("store.".length) as (typeof verbs)[number];
  const optionsByVerb: Record<(typeof verbs)[number], (keyof StoreInput)[]> = {
    init: ["harness", "discardLegacy"],
    upgrade: ["harness", "operator"],
    backup: ["harness", "out"],
    migrate: ["harness", "apply", "manifest", "out"],
    activate: ["harness", "manifest", "operator", "attestation", "out"],
    retire: ["harness", "manifest", "out"],
    "composite-abandon": ["harness", "operation", "operator", "reason"],
  };
  const optionKeys = optionsByVerb[verb]!;
  const attestationHelp = activationAttestationDocumentConstraints.map(({ path, rule }) => `${path}: ${rule}`).join(" ");
  const optionHelp: Partial<Record<keyof StoreInput, string>> = {
    harness: "project harness directory, including the canonical control root; defaults to discovery from the working directory",
    discardLegacy:
      "Move the legacy migration inputs that block store init to <harness>/retired-legacy/<epoch>/ (their bytes and sha256 are reported) and create the fresh execution store. A tree whose only blocking inputs are execution-era (status.json and workflow snapshots) publishes a fresh collaboration lane through the normal initializer (or reuses the same-root ACTIVE lane this checkout already has) and retires them directly; no register activation is required. A tree holding collaboration-bearing facts (a project register or an iterations README) requires the execution store to be missing beside an ACTIVE collaboration lane whose recorded register activation describes the live generation; any other state refuses store.upgrade-state-changed with reason discard-legacy-not-applicable before anything is created or moved, so issue, milestone and project rows are never discarded. The same-manifest store activate then replays the recorded import once.",
    operator: verb === "composite-abandon"
      ? "the operator recorded on the durable decline cause of this release"
      : "the invoking operator, recorded on the generated attestation document (required for store activate; also the upgrade path's recorded operator)",
    reason: "why this composite reservation is released; the reason is recorded on the durable decline cause of the terminal row",
    operation: "the prepared composite reservation's operation id",
    attestation: `absolute path to the operator's full ActivationAttestation JSON; optional — when omitted the verb generates the document from live process facts (a Bun-driven run refuses: run the installed Node CLI). Supply it only to override that generated document. ${attestationHelp}`,
  };
  const shape = Object.fromEntries(optionKeys.map((key) => [key, true])) as { [Key in keyof StoreInput]?: true };
  const options = optionKeys.map((key) => ({
    key,
    flags: optionFlags[key],
    required: false,
    ...(optionHelp[key] === undefined ? {} : { help: optionHelp[key] }),
  }));
  return {
    id,
    cli: { path: ["store", verb], aliases: [], arguments: [], options },
    input: inputSchema.pick(shape),
    output: commandEnvelopeSchema,
    effects: ({
      init: ["read", "write"],
      upgrade: ["read", "write"],
      migrate: ["read", "write"],
      backup: ["read", "write"],
      activate: ["read", "write"],
      retire: ["read", "write"],
      "composite-abandon": ["read", "write"],
    } satisfies Record<(typeof verbs)[number], readonly CommandEffect[]>)[verb],
    description: `${verb === "upgrade"
      ? "Advance this checkout's collaboration lane: refuse a lane that is not ACTIVE or is newer than this build, run the admitted collaboration schema ladder, then create the collaboration authority when this scope has none and report the receipt. Execution state is never imported or upgraded."
      : verb === "init"
        ? "Initialize this checkout's execution store create-only with fresh identifiers. A remote checkout initializes execution ONLY, after the reviewed remote bind created and verified its cache under the checked selector generation; it never restores, copies or republishes a prior execution lane. With --discard-legacy, the legacy migration inputs that would otherwise refuse the initialization are moved to <harness>/retired-legacy/<epoch>/ (bytes and sha256 reported, execution rows restored: 0) — Execution-era inputs alone (status.json, workflow snapshots) publish a fresh collaboration lane (or reuse the same-root ACTIVE lane) and retire directly, with no register activation required; collaboration-bearing inputs (project register, iterations README) require the missing store beside an ACTIVE lane with a recorded register activation."
        : verb === "composite-abandon"
          ? "Release ONE prepared composite reservation durably: the supported recovery for a live issue-writing reservation. An absent or confirmed reservation refuses; on a remote checkout a durable provider intent retains the reservation; a local/mirror row records any already-committed collaboration component and never re-applies it. The terminal row is retained as durable evidence."
          : `Store ${verb} operation.`} The canonical control root is a supported project harness.`,
    execute: (input, invocation) => execute(id, input, invocation),
  };
}

export function getStoreCommandDefinitions(): readonly CommandDefinition[] {
  return [
    ...verbs.map((verb) => cliDefinition(`store.${verb}`)),
    ...collaborationVerbs.map((verb) => collaborationDefinition(verb)),
    ...remoteVerbs.map((verb) => remoteDefinition(verb)),
    ...getStoreRemoteOutboxCommandDefinitions(),
  ];
}
