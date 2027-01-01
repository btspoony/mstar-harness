import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { refusalEnvelope } from "../envelope.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import {
  ingestRecords,
  planPushItem,
  recordResults,
  selectPushCandidates,
  SyncError,
  withSyncWrite,
} from "@mstar-harness/engine/issue";
import type {
  IngestReport,
  MarkerBundle,
  NativeRecord,
  PlanOutcome,
  PushContext,
  PushPlan,
  PushResult,
  SyncProvider,
} from "@mstar-harness/engine/issue";
import { readRepositoryBinding } from "@mstar-harness/engine/collaboration";
import {
  classifyUnexpectedCommandError,
  resolveCollaborationLocation,
  resolveProcessHarnessDir,
} from "@mstar-harness/engine/kernel";
import type { RepositoryBinding, StoreDb } from "@mstar-harness/engine/kernel";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import type { CommandDefinition, CommandEnvelope, CommandRequirement, InvocationContext } from "../types.js";

const pendingSchema = z.object({
  bundle: z.string().optional(),
  harness: z.string().optional(),
}).strict();
const applySchema = z.object({
  results: z.string().optional(),
  harness: z.string().optional(),
}).strict();
const ingestSchema = z.object({
  records: z.string().optional(),
  harness: z.string().optional(),
}).strict();
const schemas = { pending: pendingSchema, apply: applySchema, ingest: ingestSchema } as const;
type Input = z.infer<typeof applySchema> & z.infer<typeof ingestSchema> & z.infer<typeof pendingSchema>;

const verbs = ["pending", "apply", "ingest"] as const;
type Verb = (typeof verbs)[number];

const flags: Record<keyof Input, string> = {
  harness: "--harness <root>",
  bundle: "--bundle <bundle.tar.gz>",
  results: "--results <file|->",
  records: "--records <file|->",
};

const options: Record<Verb, (keyof Input)[]> = {
  pending: ["bundle", "harness"],
  apply: ["results", "harness"],
  ingest: ["records", "harness"],
};
const required: Record<Verb, (keyof Input)[]> = {
  pending: [],
  apply: ["results"],
  ingest: ["records"],
};

class UsageError extends Error {}

function requireValue(value: string | undefined, flag: string): string {
  if (value === undefined || !value.trim()) throw new UsageError(flag + " is required");
  return value.trim();
}

function envelope(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: id + ".ok", exitCode: 0, data };
}

function refused(code: string, message: string, recovery?: string): Error {
  const error = Object.assign(new Error("[" + code + "] " + message), { code });
  return recovery === undefined ? error : Object.assign(error, { recovery });
}

const REMOTE_MODE_RECOVERY =
  "Remote collaboration is a read-only provider observation cache, so issue-sync cannot write the ledger or cache here. " +
  "Edit the issue or milestone directly in GitHub or Linear, then run `mstar issue-sync ingest --records <file|->` from a " +
  "local or mirror checkout (a remote checkout only reads the observation cache). Nothing was written.";

const BINDING_ABSENT_RECOVERY =
  "Bind the repository's external scope first: `mstar store collaboration bind --harness <abs> --provider linear " +
  "--workspace-id <uuid> --team-id <uuid> --project-id <uuid> --operation <id>` or `--provider github --owner <owner> " +
  "--repo <repo> --repository-id <id> --audience-policy private-required|public-opt-in --operation <id>`, then re-run.";

function recoveryTextFor(code: string): string {
  if (code === "linear.binding-absent") return BINDING_ABSENT_RECOVERY;
  if (code === "collaboration.repo-identity-unresolved") {
    return "Set the repository identity in the checkout's .mstarc: [collaboration] mode=local|mirror|remote (an absent mode selects local), plus repo_id=<lower-case-id> for a genuinely origin-less repository, then re-run the same issue-sync verb.";
  }
  if (code === "collaboration.mode-unavailable") return REMOTE_MODE_RECOVERY;
  if (code === "remote.selector-unavailable") {
    return "This checkout selects remote collaboration, but no reviewed collaboration selector could be read from the canonical origin. " +
      "Inspect the checkout and cache with `mstar store collaboration remote status --harness <abs>`, restore Git access to the canonical origin and its published selector ref, or switch this checkout to local or mirror collaboration; " +
      "from a local or mirror checkout, edit the issue or milestone natively in GitHub or Linear and run `mstar issue-sync ingest --records <file|->`. Nothing was written.";
  }
  if (code === "collaboration.stale-binding") {
    return "The repository binding or collaboration authority changed after this command read it. Nothing was written. Re-run the same issue-sync verb against the binding now in force.";
  }
  if (code === "sync.invalid-input") {
    return "Read the cause, fix the named input (marker field, bundle path or record field), then re-run the same issue-sync verb. For a bundle path, pass an existing regular .tar.gz file produced by `mstar artifact pack --out <path>.tar.gz` with `mstar issue-sync pending --bundle <bundle.tar.gz>`. Nothing was written.";
  }
  if (code === "sync.not-found") {
    return "This local id has no push ledger row, so it was never planned. Run `mstar issue-sync pending` first and apply the results that run produced.";
  }
  if (code === "sync.local-issue-missing") {
    return "This local id is not an issue in this store. Capture it first, then re-run `mstar issue-sync pending`.";
  }
  if (code === "sync.identity-conflict") {
    return "This item already points at another remote issue. Run `mstar issue-sync ingest --records <file|->` from a local or mirror checkout so the remote issue is associated by its marker, or correct the remote marker; nothing was written.";
  }
  if (code === "sync.illegal-transition") {
    return "Read the cause, which names the row it refused. Re-run `mstar issue-sync pending` to plan the item again, or run `mstar issue-sync ingest --records <file|->` from a local or mirror checkout to associate an unconfirmed create by its marker. Nothing was written.";
  }
  if (code === "sync.write-refused") {
    return "The remote refused this item; the cause is the tool's own words. Nothing was recorded as applied, so the item stays retryable: address the cause in GitHub or Linear and re-run `mstar issue-sync pending`.";
  }
  if (code === "sync.operation-conflict") {
    return "The same operation id was reused with a different request. Re-run the same issue-sync verb; mstar derives a fresh operation id from the current content.";
  }
  if (code === "sync.revision-conflict") {
    return "A concurrent writer advanced the ledger row. Re-read the item with `mstar issue-sync pending` and retry.";
  }
  if (code === "store.not-active") {
    return "Activate the store first: `mstar harness init` then `mstar store upgrade --operator <name>`, then re-run.";
  }
  if (code === "store.not-initialized") {
    return "Create the store first: `mstar harness init` then `mstar store upgrade --operator <name>`; retrying cannot create it.";
  }
  if (code === "usage") return "Run `mstar issue-sync pending --help` for the accepted flags and payload shapes.";
  return "Read the cause, resolve it, then re-run the same issue-sync verb: `pending` plans the work, `apply` records results, and `ingest` imports native records.";
}

function refusalFor(id: string, code: string, message: string, details?: Record<string, unknown>): CommandEnvelope<never> {
  return refusalEnvelope({
    command: id,
    status: "refused",
    code,
    exitCode: 1,
    message: "[" + code + "] " + message,
    details: { operation: id, ...details },
    recovery: recoveryTextFor(code),
  });
}

function failure(id: string, error: unknown): CommandEnvelope<never> {
  if (error instanceof UsageError) {
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "usage",
      exitCode: 2,
      message: error.message,
      details: { operation: id },
      recovery: recoveryTextFor("usage"),
    });
  }
  const facts = engineErrorFacts(error);
  const code = facts.code ?? id + ".internal-error";
  const message = error instanceof Error ? error.message : String(error);
  if (facts.code === undefined) {
    return {
      version: 1, command: id, status: "error", code, exitCode: 1,
      message,
      details: { operation: id, ...facts.details },
      ...classifyUnexpectedCommandError({ command: id, error }),
    };
  }
  return refusalEnvelope({
    command: id,
    status: "refused",
    code,
    exitCode: 1,
    message,
    details: { operation: id, ...facts.details },
    recovery: recoveryTextFor(code),
  });
}

type Target = {
  harnessDir: string;
  binding: RepositoryBinding;
  provider: SyncProvider;
};

function stripCode(message: string): string {
  return message.replace(/^\[[^\]]+\]\s*/, "");
}

// see skills/mstar-collaboration/references/linear-mirror.md — resolve mode and binding before any store or ledger write.
async function resolveTarget(invocation: InvocationContext, input: Input): Promise<Target> {
  const harnessDir =
    resolveProcessHarnessDir(invocation.cwd, input.harness) ?? input.harness ?? invocation.controlRoot ?? invocation.cwd;
  const remoteMode = resolveCollaborationLocation({ harnessDir }).mode === "remote";
  if (remoteMode) {
    throw refused(
      "collaboration.mode-unavailable",
      "this repository's collaboration mode is \"remote\", a read-only provider observation cache, so issue-sync cannot write the ledger or cache here",
    );
  }
  let repository;
  try {
    repository = await readRepositoryBinding({ harnessDir });
  } catch (error) {
    const code = engineErrorFacts(error).code;
    if (code === "collaboration.not-initialized" || code === "store.not-initialized") {
      throw refused(
        "linear.binding-absent",
        "this repository has no initialized collaboration store or repository binding, so issue-sync has no provider destination",
      );
    }
    throw error;
  }
  if (repository.kind === "absent") throw refused(repository.code, stripCode(repository.message));
  return { harnessDir, binding: repository.binding, provider: repository.binding.provider };
}

const BINDING_SQL =
  "select provider, workspace_id, team_id, project_id, owner, repo, repository_id, audience_policy, revision, updated_at " +
  "from repository_binding where id = 1";

function bindingOn(db: StoreDb): RepositoryBinding | null {
  const row = db.prepare(BINDING_SQL).get() as Record<string, unknown> | undefined;
  if (row === undefined) return null;
  if (row.provider === "github") {
    return {
      provider: "github",
      owner: String(row.owner ?? ""),
      repo: String(row.repo ?? ""),
      repositoryId: String(row.repository_id ?? ""),
      audiencePolicy: row.audience_policy === "public-opt-in" ? "public-opt-in" : "private-required",
      revision: row.revision as number,
      updatedAt: row.updated_at as string,
    };
  }
  return {
    provider: "linear",
    workspaceId: String(row.workspace_id ?? ""),
    teamId: String(row.team_id ?? ""),
    projectId: String(row.project_id ?? ""),
    revision: row.revision as number,
    updatedAt: row.updated_at as string,
  };
}

function repositoryStampOf(binding: RepositoryBinding): string {
  return binding.provider === "linear"
    ? JSON.stringify([binding.provider, binding.workspaceId, binding.teamId, binding.projectId, binding.revision])
    : JSON.stringify([binding.provider, binding.owner, binding.repo, binding.repositoryId, binding.audiencePolicy, binding.revision]);
}

async function syncWrite<T>(target: Target, apply: (db: StoreDb) => T): Promise<T> {
  return withSyncWrite({ harnessDir: target.harnessDir }, (db) => {
    const current = bindingOn(db);
    if (current === null) {
      throw refused(
        "linear.binding-absent",
        "this repository mirrors no external provider project in its collaboration store, so this ledger write has no destination",
      );
    }
    if (repositoryStampOf(current) !== repositoryStampOf(target.binding)) {
      throw refused(
        "collaboration.stale-binding",
        "the repository's provider binding changed after this command read it, so this ledger write would target a different remote destination",
      );
    }
    return apply(db);
  });
}

async function readJsonArgument(invocation: InvocationContext, value: string | undefined, flag: string): Promise<unknown> {
  const source = requireValue(value, flag);
  let raw: string;
  if (source === "-") {
    raw = await invocation.effects.readInput();
  } else {
    try {
      raw = readFileSync(source, "utf8");
    } catch (error) {
      throw new UsageError(flag + " " + source + " cannot be read: " + (error instanceof Error ? error.message : String(error)));
    }
  }
  if (raw.trim() === "") {
    throw new UsageError(flag + " received no content; pass a JSON array (use [] for an empty one)");
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new UsageError(flag + " is not valid JSON: " + (error instanceof Error ? error.message : String(error)));
  }
}

function bundlePointerOf(invocation: InvocationContext, value: string | undefined): MarkerBundle | undefined {
  if (value === undefined) return undefined;
  const raw = value.trim();
  if (raw === "") throw new UsageError("--bundle <bundle.tar.gz> is required when the flag is supplied");
  const abs = resolvePath(invocation.cwd, raw);
  let stat;
  try {
    stat = lstatSync(abs);
  } catch (error) {
    throw refused(
      "sync.invalid-input",
      "--bundle " + raw + " cannot be read: " + (error instanceof Error ? error.message : String(error)) + "; nothing was written",
      "Pass an existing regular .tar.gz bundle file produced by `mstar artifact pack --out <path>.tar.gz`, then re-run `mstar issue-sync pending --bundle <bundle.tar.gz>`.",
    );
  }
  if (stat.isSymbolicLink()) {
    throw refused(
      "sync.invalid-input",
      "--bundle " + raw + " is a symbolic link; a bundle pointer must name a regular .tar.gz file and nothing was written",
      "Replace the symbolic link with the regular bundle file, then re-run `mstar issue-sync pending --bundle <bundle.tar.gz>`.",
    );
  }
  if (!stat.isFile()) {
    throw refused(
      "sync.invalid-input",
      "--bundle " + raw + " is not a regular file; a bundle pointer must name a regular .tar.gz file and nothing was written",
      "Pass the regular .tar.gz file produced by `mstar artifact pack --out <path>.tar.gz`, then re-run `mstar issue-sync pending --bundle <bundle.tar.gz>`.",
    );
  }
  if (!abs.endsWith(".tar.gz")) {
    throw refused(
      "sync.invalid-input",
      "--bundle " + raw + " is not a .tar.gz file; nothing was written",
      "Pass the .tar.gz file produced by `mstar artifact pack --out <path>.tar.gz`, then re-run `mstar issue-sync pending --bundle <bundle.tar.gz>`.",
    );
  }
  const sha256 = createHash("sha256").update(readFileSync(abs)).digest("hex");
  return { uri: pathToFileURL(abs).href, sha256 };
}

type PendingReport = {
  provider: SyncProvider;
  binding: RepositoryBinding;
  items: PushPlan[];
  skipped: Array<{ localId: string; reason: string }>;
};

async function runPending(id: string, input: Input, invocation: InvocationContext): Promise<CommandEnvelope> {
  const target = await resolveTarget(invocation, input);
  const bundle = bundlePointerOf(invocation, input.bundle);
  return syncWrite(target, (db) => {
    const context: PushContext = { provider: target.provider, ...(bundle === undefined ? {} : { bundle }) };
    const report: PendingReport = { provider: target.provider, binding: target.binding, items: [], skipped: [] };
    for (const candidate of selectPushCandidates(db)) {
      const outcome: PlanOutcome = planPushItem(db, context, candidate);
      if (outcome.outcome === "planned") report.items.push(outcome.plan);
      else report.skipped.push({ localId: outcome.localId, reason: outcome.reason });
    }
    return envelope(id, report);
  });
}

type ApplyItem = {
  localId: string;
  outcome: "confirmed" | "refused" | "ambiguous";
  externalId: string | null;
  url?: string;
  remoteUpdatedAt?: string;
  cause?: string;
};
type ApplyReport = {
  provider: SyncProvider;
  items: ApplyItem[];
  counts: { applied: number; unconfirmed: number; refused: number };
};

function parseResults(raw: unknown): { results: PushResult[]; refused: ApplyItem[] } {
  if (!Array.isArray(raw)) {
    throw new UsageError("--results must be a JSON array of {localId, outcome, externalId?, url?, remoteUpdatedAt?, cause?} entries");
  }
  const results: PushResult[] = [];
  const refused: ApplyItem[] = [];
  raw.forEach((entry, index) => {
    const name = "(entry " + index + ")";
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      refused.push({ localId: name, outcome: "refused", externalId: null, cause: "not a JSON object" });
      return;
    }
    const record = entry as Record<string, unknown>;
    const localId = typeof record.localId === "string" ? record.localId.trim() : "";
    if (localId === "") {
      refused.push({ localId: name, outcome: "refused", externalId: null, cause: "no localId" });
      return;
    }
    const outcome = record.outcome;
    if (outcome !== "confirmed" && outcome !== "refused" && outcome !== "ambiguous") {
      refused.push({ localId, outcome: "refused", externalId: null, cause: 'outcome must be "confirmed", "refused" or "ambiguous"' });
      return;
    }
    const externalId =
      typeof record.externalId === "string" && record.externalId.trim() !== "" ? record.externalId.trim() : null;
    if (outcome === "confirmed" && externalId === null) {
      refused.push({ localId, outcome: "refused", externalId: null, cause: "a confirmed result must name the remote issue in externalId" });
      return;
    }
    results.push({
      localId,
      outcome,
      ...(externalId === null ? {} : { externalId }),
      ...(typeof record.url === "string" ? { url: record.url } : {}),
      ...(typeof record.remoteUpdatedAt === "string" ? { remoteUpdatedAt: record.remoteUpdatedAt } : {}),
      ...(typeof record.cause === "string" ? { cause: record.cause } : {}),
    });
  });
  return { results, refused };
}

async function runApply(id: string, input: Input, invocation: InvocationContext): Promise<CommandEnvelope> {
  const target = await resolveTarget(invocation, input);
  const parsed = parseResults(await readJsonArgument(invocation, input.results, "--results"));
  return syncWrite(target, (db) => {
    const report: ApplyReport = {
      provider: target.provider,
      items: [...parsed.refused],
      counts: { applied: 0, unconfirmed: 0, refused: parsed.refused.length },
    };
    const outcomes = recordResults(db, parsed.results);
    for (let index = 0; index < outcomes.length; index += 1) {
      const outcome = outcomes[index]!;
      const submitted = parsed.results[index];
      const confirmed = outcome.outcome === "applied";
      report.items.push({
        localId: outcome.localId,
        outcome: confirmed ? "confirmed" : outcome.outcome === "unconfirmed" ? "ambiguous" : "refused",
        externalId: outcome.externalId,
        ...(confirmed && typeof submitted?.url === "string" ? { url: submitted.url } : {}),
        ...(confirmed && typeof submitted?.remoteUpdatedAt === "string" ? { remoteUpdatedAt: submitted.remoteUpdatedAt } : {}),
        ...(outcome.cause === undefined ? {} : { cause: outcome.cause }),
      });
      if (confirmed) report.counts.applied += 1;
      else if (outcome.outcome === "unconfirmed") report.counts.unconfirmed += 1;
      else report.counts.refused += 1;
    }
    return envelope(id, report);
  });
}

function parseRecords(raw: unknown): NativeRecord[] {
  if (!Array.isArray(raw)) {
    throw new UsageError("--records must be a JSON array of native issue or milestone records");
  }
  return raw.map((entry, index) => {
    const name = "--records[" + index + "]";
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new UsageError(name + " is not a JSON object");
    }
    const record = entry as Record<string, unknown>;
    const kind = record.kind === undefined ? "issue" : record.kind;
    if (kind !== "issue" && kind !== "milestone") throw new UsageError(name + ' kind must be "issue" or "milestone"');
    const rawProvider = record.provider;
    if (rawProvider !== undefined && rawProvider !== "github" && rawProvider !== "linear") {
      throw new UsageError(name + ' provider must be "github" or "linear"');
    }
    const provider: SyncProvider | undefined = rawProvider;
    const externalId = typeof record.externalId === "string" ? record.externalId.trim() : "";
    if (externalId === "") throw new UsageError(name + " has no externalId");
    const updatedAt = typeof record.updatedAt === "string" ? record.updatedAt.trim() : "";
    if (updatedAt === "" || Number.isNaN(Date.parse(updatedAt))) {
      throw new UsageError(name + " needs an ISO-8601 updatedAt; the ledger records it as the remote revision");
    }
    const state = typeof record.state === "string" ? record.state.trim() : "";
    if (state === "") throw new UsageError(name + " has no state; mstar never guesses remote content");
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (kind === "milestone") {
      const milestoneName = typeof record.name === "string" ? record.name.trim() : "";
      if (milestoneName === "") throw new UsageError(name + " has no name; mstar never guesses remote content");
      return {
        kind: "milestone" as const,
        ...(provider === undefined ? {} : { provider }),
        externalId,
        ...(url === "" ? {} : { url }),
        name: milestoneName,
        state,
        updatedAt,
      };
    }
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (title === "") throw new UsageError(name + " has no title; mstar never guesses remote content");
    const body = typeof record.body === "string" ? record.body : "";
    const labels = Array.isArray(record.labels)
      ? record.labels.filter((label): label is string => typeof label === "string")
      : undefined;
    const milestoneId =
      typeof record.milestoneId === "string" && record.milestoneId.trim() !== "" ? record.milestoneId.trim() : undefined;
    return {
      kind: "issue" as const,
      ...(provider === undefined ? {} : { provider }),
      externalId,
      ...(url === "" ? {} : { url }),
      title,
      body,
      state,
      updatedAt,
      ...(labels === undefined ? {} : { labels }),
      ...(milestoneId === undefined ? {} : { milestoneId }),
    };
  });
}

type IngestEnvelope = IngestReport & {
  provider: SyncProvider;
  counts: { associated: number; cached: number; milestones: number; drift: number; unmanaged: number };
};

async function runIngest(id: string, input: Input, invocation: InvocationContext): Promise<CommandEnvelope> {
  const target = await resolveTarget(invocation, input);
  const records = parseRecords(await readJsonArgument(invocation, input.records, "--records"));
  return syncWrite(target, (db) => {
    const report = ingestRecords(db, { provider: target.provider }, records);
    const data: IngestEnvelope = {
      provider: target.provider,
      ...report,
      counts: {
        associated: report.associated.length,
        cached: report.cached.length,
        milestones: report.milestones.length,
        drift: report.drift.length,
        unmanaged: report.unmanaged.length,
      },
    };
    return envelope(id, data);
  });
}

export function getIssueSyncCommandDefinitions(): readonly CommandDefinition[] {
  const descriptions: Record<Verb, string> = {
    pending:
      "Plan one-step create/update/close/reopen payloads for this repository's local issues against the bound GitHub or Linear repository. " +
      "NOTHING IS SENT: mstar makes no network call, holds no credential and opens no socket. Run this first, then write each item " +
      "with your own GitHub or Linear tools and finish with `issue-sync apply`. Each item carries localId, action, externalId, title, " +
      "body (human-readable Markdown ending with the marker as its last line), marker, optional bundle pointer, and requestHash. " +
      "Pass --bundle <bundle.tar.gz> to append a Portable Artifact Bundle pointer with a locally computed sha256; unchanged items are " +
      "reported under skipped and need no tool call.",
    apply:
      "Record what your GitHub or Linear tools reported for the items `issue-sync pending` planned. --results takes a file path or - for " +
      "stdin with [{localId, outcome, externalId?, url?, remoteUpdatedAt?, cause?}]. outcome `confirmed` proves delivery and names the " +
      "remote issue in externalId; `refused` records a retryable failure; `ambiguous` keeps a create pending with no external id so the " +
      "next `issue-sync ingest` associates it by marker and never plans a duplicate create. Returns items and counts of applied, " +
      "unconfirmed and refused.",
    ingest:
      "Import native GitHub or Linear issues and milestones into this store's local read-only cache and associate marked issues with " +
      "their local ledger rows. --records takes a file path or - for stdin: [{kind?: \"issue\"|\"milestone\", provider?, externalId, url?, " +
      "title, body?, state, updatedAt, labels?, milestoneId?, name?}]. Issues are cached by identity_key <provider>:<externalId> and " +
      "milestones for `mstar milestone list` and `mstar view`; the last body line marker " +
      "`<!-- mstar:issue id=<id> [bundle=<uri> sha256=<hex>] -->` drives association, bundle pointers stay readable in the cache, and " +
      "content drift is informational only: it never rewrites local issues, and the only repair is to change the local issue content, " +
      "run `issue-sync pending` so it computes a new payload hash, send the planned payload with your own GitHub or Linear tools, " +
      "then record it with `issue-sync apply`.",
  };
  return verbs.map((verb) => {
    const id = "issue-sync." + verb;
    const requirements: CommandRequirement[] = (["cli", "mcp"] as const).flatMap((route): CommandRequirement[] =>
      options[verb].map((key) => ({
        name: key,
        ownership: "caller" as const,
        route,
        required: required[verb].includes(key),
      })),
    );
    return {
      id,
      cli: {
        path: ["issue-sync", verb],
        arguments: [],
        options: options[verb].map((key) => ({
          key,
          flags: flags[key],
          required: required[verb].includes(key),
        })),
      },
      input: schemas[verb],
      output: commandEnvelopeSchema,
      effects: ["write"] as const,
      description: descriptions[verb],
      rootInputs: ["harness"],
      requirements,
      async execute(value: Input, invocation: InvocationContext): Promise<CommandEnvelope> {
        try {
          if (verb === "pending") return await runPending(id, value, invocation);
          if (verb === "apply") return await runApply(id, value, invocation);
          return await runIngest(id, value, invocation);
        } catch (error) {
          if (error instanceof SyncError) return refusalFor(id, error.code, stripCode(error.message));
          return !(error instanceof UsageError) && engineErrorFacts(error).code === undefined
            ? unexpectedThrowFailure(id, error, invocation)
            : failure(id, error);
        }
      },
    } satisfies CommandDefinition;
  });
}
