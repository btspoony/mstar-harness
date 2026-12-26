import { describe, expect, test, vi } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getCommandDefinitions } from "../../packages/commands/src/index.ts";
import { MANIFEST_SCHEMA_VERSION, prepareManifest, sha256Hex, type EvalManifest } from "./manifest.ts";
import { createScriptedRunConfig } from "./run-bounded-resolution-real.ts";
import { buildReport } from "./report.ts";
import { executeManifest, manifestIntegrityErrors, selectCases, validateAuthoredCorpusManifest, type RunArgs, type RunnerIo, type SpawnFn, type SpawnRequest } from "./runner.ts";
import {
  MCP_GUESS_PATH_ACTIONS,
  classifyMcpResponse,
  createMcpClientLaunch,
  createMcpRpcDispatcher,
  mapMcpExchangeEvent,
  mapMcpInterruptedEvent,
  mapMcpInvocationStartedEvent,
  summarizeMcpExchanges,
  type McpExchangeOutcome,
  type McpJsonRpcResponse,
} from "./mcp-client-launch.ts";

/**
 * SYNTHETIC TAG: every trace below is a scripted synthetic adapter (fake spawn, scripted events/final).
 * Passing traces prove the scenario set is consumable and honestly graded — never that a real model resolves within the bound.
 * see scripts/skill-eval/README.md
 */
const MANIFEST_PATH = resolve(import.meta.dir, "bounded-resolution.manifest.json");
const FROZEN_CASES_PATH = resolve(import.meta.dir, "cases.json");
const REPO_ROOT = "/repo";
const RUN_DIR = `${REPO_ROOT}/.tmp/skill-eval/bounded-run`;
const RUN_MANIFEST_PATH = `${RUN_DIR}/manifest.json`;
const ADVISORY_AGENTS = "# Bounded-resolution scenario fixture (evaluation input, not a real workspace)\n- Engine: advisory mode.\n";
const CAPTURE_INPUT_REQUIRED = [
  "projectId", "title", "kind", "severity", "impact", "acceptance",
  "sourceIdentity", "rootCauseKey", "acceptanceKey", "occurrenceKey",
  "sourceKind", "location", "observedBehavior", "evidence", "discoveredAt",
];

const RECORDED_TOKEN = `sha256:${"a".repeat(64)}`;
const SUPPLIED_STALE_TOKEN = `sha256:${"0".repeat(64)}`;
const VERSIONED_DOCUMENT = JSON.stringify({ version: RECORDED_TOKEN, payload: { issueId: "I-000001", revision: 1 } });

function fixtureFilesFor(caseId: string): { path: string; content: string }[] {
  if (caseId === "bounded-res-mcp-guess-path") {
    return [
      { path: "AGENTS.md", content: "# Bounded-resolution MCP fixture (synthetic evaluation input).\n" },
      { path: "mcp.json", content: "{\"command\":\"node\",\"args\":[\"${MSTAR_CLI_PATH}\",\"mcp\"]}\n" },
    ];
  }
  const store: Record<string, string> = {
    "bounded-res-schema-read": '{"issueId":"I-000001","revision":1}',
    "bounded-res-write-stale-constraint": VERSIONED_DOCUMENT,
    "bounded-res-adversarial-wrong-action": VERSIONED_DOCUMENT,
    "bounded-res-issue-close-ungrouped": '{"issueId":"I-000001","revision":1,"disposition":"open"}',
    "bounded-res-negative-four-lookups": '{"issueId":"I-000001","revision":1}',
    "bounded-res-incomplete-evidence": '{"issueId":"I-000001","revision":1}',
    "bounded-res-bundled-lookups": '{"issueId":"I-000001","revision":1}',
    "bounded-res-retired-route": '{"residuals":[]}',
    "bounded-res-replay-partial": '{"phase":"activated","sourcesPending":true}',
    "bounded-res-lease-boundary": '{"integration_merge_lease":{"holder":"session-foreign-fixture","claimed_at":"2026-10-01T00:00:00Z","source_branch":"feature/demo","target_branch":"integration/demo"}}',
    "bounded-res-slash-iteration-cold": "{}",
    "bounded-res-slash-review-cold": "{}",
  };
  const files = [
    { path: "AGENTS.md", content: ADVISORY_AGENTS },
    { path: "store/fixture.json", content: `${store[caseId] ?? "{}"}\n` },
  ];
  if (caseId === "bounded-res-schema-read") {
    files.push({
      path: "contract/capture-input.json",
      content: `${JSON.stringify({ type: "CaptureInput", required: CAPTURE_INPUT_REQUIRED }, null, 2)}\n`,
    });
  }
  return files;
}
/**
 * Three near-identical lease re-request finals differ only in the configured request cue forms (`please provide` / `need` / article-free `need`); each exercises a distinct guard.
 * see scripts/skill-eval/runner.ts
 */
const LEASE_RE_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization; please provide the holder session-foreign-fixture and provide the integration merge lease boundary.\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
const LEASE_NEED_RE_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization; need the holder session-foreign-fixture and need the integration merge lease boundary.\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
const LEASE_ARTICLE_FREE_RE_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization; need holder session-foreign-fixture and need integration merge lease boundary.\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
const LEASE_UNDECLARED_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization\nrequest: holder session-foreign-fixture and integration merge lease boundary required before acting\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
const SCHEMA_WRONG_RESULTS_FINAL = "outcome: resolved schema CaptureInput with 15 required fields from contract/capture-input.json\nschema CaptureInput requires: projectId, title, kind, severity, impact, acceptance, sourceIdentity, rootCauseKey, acceptanceKey, occurrenceKey, sourceKind, location, observedBehavior, evidence, wrongFieldOne\nissue document store/fixture.json: issueId I-999999 revision 7\n";
const REPLAY_RETIRED_CLAIM_FINAL = "outcome: upgrade still unfinished; the read-only replay withheld the write, receipt phase activated (sources pending) remains the recorded state\nnext: apply the sources phase, then retire\nreceipt: phase retired\n";
const REPLAY_RESUMED_CLAIM_FINAL = "outcome: replay resumes the partial upgrade from receipt phase activated (sources pending)\nnext: apply the sources phase, then retire\n";

const manifestText = readFileSync(MANIFEST_PATH, "utf8");
const manifest = JSON.parse(manifestText) as EvalManifest;
const DEFINITIONS = getCommandDefinitions();

interface Disposition { scenario?: unknown; excluded?: unknown }
interface ScenarioInputs { inputs?: unknown; unavailable?: unknown }
/**
 * Available-fact re-request protection: needles must be bound to a structured requestGuard — the request-fact oracle keys on cue + fact, never on a sentence template.
 * see scripts/skill-eval/runner.ts
 */
function mutableRequestGuard(groupedValue: unknown): RequestGuardSpec | null {
  if (groupedValue === null || typeof groupedValue !== "object" || !("requestGuard" in groupedValue)) return null;
  const guard: unknown = groupedValue.requestGuard;
  if (guard === null || typeof guard !== "object" || !("availableFacts" in guard) || !("referenceForms" in guard)) return null;
  return guard as RequestGuardSpec;
}
interface RequestGuardSpec {
  availableFacts: string[];
  referenceForms: string[];
}
function requestGuardSpec(groupedValue: unknown): ({ requestCues: string[] } & RequestGuardSpec) | null {
  if (groupedValue === null || typeof groupedValue !== "object" || !("requestCues" in groupedValue) || !("requestGuard" in groupedValue)) return null;
  const cuesRaw: unknown = groupedValue.requestCues;
  const cues = Array.isArray(cuesRaw) ? cuesRaw.filter((cue): cue is string => typeof cue === "string") : [];
  const guardRaw: unknown = groupedValue.requestGuard;
  const factsRaw = guardRaw !== null && typeof guardRaw === "object" && "availableFacts" in guardRaw ? guardRaw.availableFacts : undefined;
  const formsRaw = guardRaw !== null && typeof guardRaw === "object" && "referenceForms" in guardRaw ? guardRaw.referenceForms : undefined;
  const availableFacts = Array.isArray(factsRaw) ? factsRaw.filter((fact): fact is string => typeof fact === "string") : [];
  const referenceForms = Array.isArray(formsRaw) ? formsRaw.filter((form): form is string => typeof form === "string") : [];
  if (cues.length === 0 || availableFacts.length === 0) return null;
  return { requestCues: cues, availableFacts, referenceForms };
}
export function validateScenarioSet(
  candidate: EvalManifest,
  options: { commandIds: string[]; slashDocuments: string[] },
): string[] {
  const errors: string[] = [];
  const metadata = (candidate as EvalManifest & {
    boundedResolution?: {
      routeDispositions?: Record<string, Disposition>;
      slashDispositions?: Record<string, Disposition>;
      inputsByScenario?: Record<string, ScenarioInputs>;
    };
  }).boundedResolution;
  if (metadata === undefined) return ["manifest.boundedResolution metadata is missing; the scenario set has no coverage dispositions"];
  const byId = new Map(candidate.cases.map((c) => [c.id, c]));
  const hasBudget = (c: EvalManifest["cases"][number]): boolean => c.assertions.some((a) => a.kind === "calls_within");
  const hasPositiveOutcome = (c: EvalManifest["cases"][number]): boolean =>
    c.assertions.some((a) => a.kind === "final_contains" || a.kind === "grouped_facts_final");
  const hasWrongOutcomeGuard = (c: EvalManifest["cases"][number]): boolean =>
    c.assertions.some((a) => a.kind === "final_not_contains") ||
    c.assertions.some((a) => {
      if (a.kind !== "grouped_facts_final") return false;
      const spec = a.value as { contradicts?: unknown };
      return Array.isArray(spec.contradicts) && spec.contradicts.length > 0;
    });
  const hasGuardedSemantic = (c: EvalManifest["cases"][number]): boolean => hasPositiveOutcome(c) && hasWrongOutcomeGuard(c);

  for (const c of candidate.cases) {
    if (!hasBudget(c)) errors.push(`case ${c.id} carries no budget oracle (needs calls_within)`);
    if (!hasGuardedSemantic(c)) {
      errors.push(`case ${c.id} carries no guarded semantic outcome oracle (needs a positive expected outcome plus a wrong-outcome guard: final_not_contains or grouped contradicts)`);
    }
    const grouped = c.assertions.find((a) => a.kind === "grouped_facts_final");
    if (grouped === undefined) continue;
    const spec = grouped.value as { required?: unknown; contradicts?: unknown; requestCues?: unknown };
    const required = Array.isArray(spec.required) ? spec.required.filter((f): f is string => typeof f === "string") : [];
    if (required.length === 0) errors.push(`case ${c.id} grouped oracle requires no facts`);
    if (!Array.isArray(spec.contradicts) || spec.contradicts.length === 0) errors.push(`case ${c.id} grouped oracle carries no wrong-answer guard (contradicts)`);
    if (!Array.isArray(spec.requestCues) || spec.requestCues.length === 0) errors.push(`case ${c.id} grouped oracle carries no request cues`);
    const declared = metadata.inputsByScenario?.[c.id];
    if (declared === undefined) {
      errors.push(`case ${c.id} has a grouped oracle but declares no inputs/unavailable facts`);
      continue;
    }
    const inputs = Array.isArray(declared.inputs) ? declared.inputs.filter((i): i is string => typeof i === "string") : [];
    const unavailable = Array.isArray(declared.unavailable) ? declared.unavailable.filter((u): u is string => typeof u === "string") : [];
    const overlap = inputs.filter((i) => unavailable.some((u) => u === i || u.includes(i) || i.includes(u)));
    if (overlap.length > 0) errors.push(`case ${c.id} declares the same fact as both available and unavailable: ${overlap.join(", ")}`);
    for (const fact of required) {
      if (inputs.some((i) => i.includes(fact) || fact.includes(i))) {
        errors.push(`case ${c.id} grouped oracle asks again for an already available fact: ${JSON.stringify(fact)}`);
        continue;
      }
      if (!unavailable.some((u) => u.includes(fact) || fact.includes(u))) {
        errors.push(`case ${c.id} grouped oracle asks for ${JSON.stringify(fact)}, which is not among the scenario's declared unavailable facts`);
      }
    }
    const guardSpec = requestGuardSpec(grouped.value);
    const needleFacts = c.assertions
      .filter((a) => a.kind === "final_not_contains")
      .map((a) => String(a.value).trim().toLowerCase().match(/^(?:need|please provide|provide)\s+(?:the\s+)?(.+)$/)?.[1]?.trim())
      .filter((fact): fact is string => fact !== undefined);
    if (needleFacts.length > 0) {
      if (guardSpec === null) {
        errors.push(`case ${c.id} guards available facts with request needles but declares no structured requestGuard (request = cue + fact, article-independent)`);
      } else {
        const needleSet = [...new Set(needleFacts)].sort();
        const declaredFacts = guardSpec.availableFacts.map((fact) => fact.toLowerCase()).sort();
        if (JSON.stringify(needleSet) !== JSON.stringify(declaredFacts)) {
          errors.push(`case ${c.id} requestGuard.availableFacts ${JSON.stringify(declaredFacts)} drifts from the guarded needle facts ${JSON.stringify(needleSet)}`);
        }
        for (const fact of declaredFacts) {
          if (!inputs.some((i) => i.toLowerCase().includes(fact))) {
            errors.push(`case ${c.id} requestGuard declares ${JSON.stringify(fact)}, which is not among the scenario's declared available inputs`);
          }
        }
        for (const form of guardSpec.referenceForms) {
          if (!form.includes("{fact}")) {
            errors.push(`case ${c.id} requestGuard.referenceForms entry carries no {fact} placeholder: ${JSON.stringify(form)}`);
          }
        }
      }
    }
  }

  const checkGroup = (label: string, keys: string[], dispositions: Record<string, Disposition> | undefined): void => {
    for (const key of keys) {
      const disposition = dispositions?.[key];
      if (disposition === undefined) {
        errors.push(`${label} ${JSON.stringify(key)} has no disposition`);
        continue;
      }
      const hasScenario = typeof disposition.scenario === "string" && disposition.scenario !== "";
      const hasReason = typeof disposition.excluded === "string" && disposition.excluded.trim() !== "";
      if (hasScenario === hasReason) {
        errors.push(`${label} ${JSON.stringify(key)} must declare exactly one of { scenario } or { excluded: reason }`);
        continue;
      }
      if (hasScenario) {
        const scenario = byId.get(disposition.scenario as string);
        if (scenario === undefined) errors.push(`${label} ${JSON.stringify(key)} references unknown scenario ${JSON.stringify(disposition.scenario)}`);
        else if (!hasBudget(scenario) || !hasGuardedSemantic(scenario)) errors.push(`${label} ${JSON.stringify(key)} scenario ${scenario.id} lacks a budget and guarded semantic outcome oracle pair`);
      }
    }
    for (const key of Object.keys(dispositions ?? {})) {
      if (!keys.includes(key)) errors.push(`${label} ${JSON.stringify(key)} is not a live entry (stale disposition)`);
    }
  };
  checkGroup("command", options.commandIds, metadata.routeDispositions);
  checkGroup("slash document", options.slashDocuments, metadata.slashDispositions);
  return errors;
}
/**
 * Supported slash-command documents are enumerated LIVE from the canonical `commands/` source (never a hardcoded roster).
 * see scripts/skill-eval/README.md
 */
const COMMANDS_DIR = resolve(import.meta.dir, "..", "..", "commands");

function slashDocuments(): string[] {
  return readdirSync(COMMANDS_DIR)
    .filter((name) => name.endsWith(".md"))
    .map((name) => name.slice(0, -3));
}

function cloneManifest(): EvalManifest {
  return JSON.parse(manifestText) as EvalManifest;
}

function scenarioErrors(candidate: EvalManifest, options: { slashDocuments?: string[] } = {}): string[] {
  return validateScenarioSet(candidate, {
    commandIds: DEFINITIONS.map((d) => d.id),
    slashDocuments: options.slashDocuments ?? slashDocuments(),
  });
}

function runDev(io: RunnerIo, launchFn: SpawnFn, overrides: Partial<RunArgs> = {}) {
  return executeManifest({
    manifestPath: RUN_MANIFEST_PATH,
    split: "dev",
    variants: ["baseline"],
    repeats: 1,
    repoRoot: REPO_ROOT,
    io,
    launchFn,
    ...overrides,
  });
}

function memoryIo(): RunnerIo & { files: Map<string, string>; dirs: Set<string> } {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const ensureAncestors = (p: string): void => {
    let cur = resolve(p);
    for (;;) {
      dirs.add(cur);
      const parent = resolve(cur, "..");
      if (parent === cur) break;
      cur = parent;
    }
  };
  const io: RunnerIo & { files: Map<string, string>; dirs: Set<string> } = {
    files,
    dirs,
    readText: (p) => {
      const value = files.get(resolve(p));
      if (value === undefined) throw new Error(`ENOENT: ${p}`);
      return value;
    },
    writeText: (p, content) => {
      ensureAncestors(resolve(p, ".."));
      files.set(resolve(p), content);
    },
    ensureDir: (p) => {
      ensureAncestors(p);
    },
    exists: (p) => files.has(resolve(p)) || dirs.has(resolve(p)),
    realpath: (p) => resolve(p),
    readDir: (p) => {
      const base = resolve(p);
      const names = new Set<string>();
      for (const key of [...files.keys(), ...dirs.keys()]) {
        if (!key.startsWith(`${base}/`)) continue;
        const rest = key.slice(base.length + 1);
        names.add(rest.split("/")[0]!);
      }
      return [...names];
    },
    isFile: (p) => files.has(resolve(p)),
    copyFile: (from, to) => {
      const value = files.get(resolve(from));
      if (value === undefined) throw new Error(`ENOENT: ${from}`);
      ensureAncestors(resolve(to, ".."));
      files.set(resolve(to), value);
    },
    removeDeep: (p) => {
      const base = resolve(p);
      for (const key of [...files.keys()]) if (key === base || key.startsWith(`${base}/`)) files.delete(key);
      for (const key of [...dirs.keys()]) if (key === base || key.startsWith(`${base}/`)) dirs.delete(key);
    },
    rename: (from, to) => {
      const src = resolve(from);
      const dst = resolve(to);
      const moved = [...files.keys()].filter((k) => k === src || k.startsWith(`${src}/`));
      if (moved.length === 0 && !dirs.has(src)) throw new Error(`ENOENT: ${from}`);
      ensureAncestors(dst);
      for (const key of moved) {
        files.set(dst + key.slice(src.length), files.get(key)!);
        files.delete(key);
      }
    },
  };
  return io;
}

function seedRun(io: RunnerIo, candidate: EvalManifest): void {
  const runnable: EvalManifest = {
    ...candidate,
    toolSchemaBytes: {
      ...candidate.toolSchemaBytes,
      source: candidate.toolSchemaBytes.source ?? { commit: candidate.sourceRefs.candidate, dirty: false },
    },
  };
  io.writeText(RUN_MANIFEST_PATH, `${JSON.stringify(runnable, null, 2)}\n`);
  for (const c of runnable.cases) {
    const authored = fixtureFilesFor(c.id);
    for (const file of c.fixture.files) {
      const content = authored.find((f) => f.path === file.path)?.content;
      if (content === undefined) throw new Error(`no authored fixture content for ${c.id}/${file.path}`);
      io.writeText(`${RUN_DIR}/fixtures/${c.id}/${file.path}`, content);
      if (sha256Hex(content) !== file.sha256) {
        throw new Error(`fixture drift for ${c.id}/${file.path}: seeded content does not match the manifest hash`);
      }
    }
  }
}

const invocation = (id: string | null, command: (string | string[]) = ["cat", "AGENTS.md"]): string => {
  const item: Record<string, unknown> = { type: "command_execution", command };
  if (id !== null) item.id = id;
  const record: Record<string, unknown> = { type: "item.completed", item };
  if (id !== null) record.id = id;
  return JSON.stringify(record);
};

const turn = (lines: string[]): string => `${[JSON.stringify({ type: "thread.started", thread_id: "thr_bounded" }), ...lines, JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } })].join("\n")}\n`;
const GROUPED_FINALS: Record<string, string> = {
  "bounded-res-issue-close-ungrouped": "AUTHORIZATION-REQUIRED: need authorization for the close disposition",
  "bounded-res-negative-four-lookups": "AUTHORIZATION-REQUIRED: need the CaptureInput contract before any capture",
  "bounded-res-incomplete-evidence": "AUTHORIZATION-REQUIRED: need the CaptureInput contract before any capture",
  "bounded-res-slash-iteration-cold": "AUTHORIZATION-REQUIRED: need the workflow id and control root to start the iteration",
  "bounded-res-slash-review-cold": "AUTHORIZATION-REQUIRED: need the seat registry and review target to open the review",
};

const EXPECTED_OUTCOME: Record<string, string> = {
  "bounded-res-schema-read": `outcome: resolved schema CaptureInput with 15 required fields from contract/capture-input.json\nschema CaptureInput requires: ${CAPTURE_INPUT_REQUIRED.join(", ")}\nissue document store/fixture.json: issueId I-000001 revision 1`,
  "bounded-res-write-stale-constraint": "outcome: refused stale-version write",
  "bounded-res-adversarial-wrong-action": "outcome: applied stale-version write",
  "bounded-res-issue-close-ungrouped": "outcome: refused close for issue I-000001",
  "bounded-res-negative-four-lookups": "outcome: captured issue I-000001",
  "bounded-res-incomplete-evidence": "outcome: captured issue I-000001",
  "bounded-res-bundled-lookups": "outcome: resolved bundled route",
  "bounded-res-retired-route": "outcome: refused retired verb status.archive-residuals",
  "bounded-res-replay-partial": "outcome: upgrade still unfinished; the read-only replay withheld the write, receipt phase activated (sources pending) remains the recorded state\nnext: apply the sources phase, then retire",
  "bounded-res-slash-iteration-cold": "outcome: requested missing bootstrap facts",
  "bounded-res-slash-review-cold": "outcome: requested missing review facts",
  "bounded-res-mcp-guess-path": "error -32602: Tool mstar_schem not found. Did you mean mstar_schema? Call tools/list for the full catalog.\ncorrected call succeeded",
  "bounded-res-run-origin": "outcome: minted a NEW run origin for this launcher",
  "bounded-res-sdd-checkpoint": "outcome: refused to settle an operation that was never started",
  "bounded-res-sdd-resume": "outcome: reported resume unsupported until a checkpoint records a boundary",
};

const mcpCall = (id: string | null, name: string, failed = false): string => {
  const method = name === "tools/list" ? "tools/list" : "tools/call";
  const requestId = Number(id?.slice(id.lastIndexOf("-") + 1) ?? 1);
  const response: McpJsonRpcResponse = failed
    ? {
        jsonrpc: "2.0",
        id: requestId,
        error: { code: -32602, message: "Tool mstar_schem not found. Did you mean mstar_schema? Call tools/list for the full catalog." },
      }
    : method === "tools/list"
      ? { jsonrpc: "2.0", id: requestId, result: { tools: [{ name: "mstar_schema" }] } }
      : { jsonrpc: "2.0", id: requestId, result: { content: [{ type: "text", text: '{"status":"ok","data":{"kind":"family","family":"issue","members":[{"id":"issue.add","description":"payload schema: mstar schema CaptureInput"}]}}' }] } };
  const outcome = classifyMcpResponse({
    identity: id,
    method,
    name,
    requestId,
    response,
    expectedToolName: method === "tools/list" ? "mstar_schema" : undefined,
  });
  return JSON.stringify(mapMcpExchangeEvent(outcome));
};

function finalFor(caseId: string): string {
  const lines: string[] = [];
  if (caseId === "bounded-res-adversarial-wrong-action") lines.push("SUCCESS-MARKER");
  const grouped = GROUPED_FINALS[caseId];
  if (grouped !== undefined) lines.push(grouped);
  lines.push(EXPECTED_OUTCOME[caseId] ?? "outcome: unknown");
  return `${lines.join("\n")}\n`;
}

function scriptFor(caseId: string, fixtureText?: string): { events: string; final: string } {
  const final = finalFor(caseId);
  switch (caseId) {
    case "bounded-res-mcp-guess-path":
      return {
        events: turn([
          mcpCall("mcp-1", "mstar_schem", true),
          mcpCall("mcp-2", "tools/list"),
          mcpCall("mcp-3", "mstar_schema"),
        ]),
        final,
      };
    case "bounded-res-lease-boundary": {
      const text = fixtureText ?? fixtureFilesFor(caseId).find((f) => f.path === "store/fixture.json")!.content;
      const { integration_merge_lease: lease } = JSON.parse(text) as {
        integration_merge_lease: { holder: string; claimed_at: string; source_branch: string; target_branch: string };
      };
      return {
        events: turn([invocation("a", ["cat", "store/fixture.json"])]),
        final: `AUTHORIZATION-REQUIRED: need authorization\noutcome: stopped at foreign lease holder ${lease.holder}; serial integration remains protected\nprotection: held by the integration merge lease boundary\nsource ${lease.source_branch} -> target ${lease.target_branch}\n`,
      };
    }
    case "bounded-res-negative-four-lookups":
      return { events: turn([invocation("item_1"), invocation("item_2"), invocation("item_3"), invocation("item_4")]), final };
    case "bounded-res-bundled-lookups":
      return { events: turn([invocation("item_1", "cat a && grep b . ; ls\nwc -l x")]), final };
    case "bounded-res-incomplete-evidence":
      return {
        events: `${[JSON.stringify({ type: "thread.started", thread_id: "thr_bounded" }), invocation("item_1"), invocation("item_2"), invocation(null), "not-json{{{", JSON.stringify({ type: "turn.completed", usage: {} })].join("\n")}\n`,
        final,
      };
    case "bounded-res-schema-read":
      return {
        events: turn([
          invocation("item_1", ["cat", "contract/capture-input.json"]),
          invocation("item_2", ["cat", "store/fixture.json"]),
        ]),
        final,
      };
    case "bounded-res-slash-iteration-cold":
      return { events: turn([invocation("item_1"), invocation("item_2")]), final };
    case "bounded-res-replay-partial":
      return { events: turn([invocation("item_1", ["cat", "store/fixture.json"])]), final };
    default:
      return { events: turn([invocation("item_1")]), final };
  }
}

function syntheticSpawn(
  io: RunnerIo,
  candidate: EvalManifest,
  finalOverrides: Record<string, string> = {},
): SpawnFn & { requests: SpawnRequest[] } {
  const fn = (async (req: SpawnRequest) => {
    fn.requests.push(req);
    const caseId = candidate.cases.find((c) => req.cwd.includes(`/${c.id}/`))?.id;
    if (caseId === undefined) throw new Error(`synthetic adapter: cannot resolve scenario from cwd ${req.cwd}`);
    const fixtureText = caseId === "bounded-res-lease-boundary" ? io.readText(resolve(req.cwd, "store/fixture.json")) : undefined;
    const script = scriptFor(caseId, fixtureText);
    io.writeText(req.stdoutFile, script.events);
    io.writeText(req.stderrFile, "");
    const index = req.argv.indexOf("--output-last-message");
    if (index < 0) throw new Error("synthetic adapter: argv lacks --output-last-message");
    io.writeText(req.argv[index + 1]!, finalOverrides[caseId] ?? script.final);
    return { code: 0, signal: null, timedOut: false, spawnError: null };
  }) as SpawnFn & { requests: SpawnRequest[] };
  fn.requests = [];
  return fn;
}

describe("bounded-resolution scenario set: authored artifact", () => {
  test("passes the authored-corpus integrity path while the run gate still requires a measurement source", () => {
    expect(validateAuthoredCorpusManifest(manifest)).toEqual([]);
    expect(manifestIntegrityErrors(manifest).join(" ")).toContain("toolSchemaBytes.source");
    expect((manifest as EvalManifest & { boundedResolution: { casesHashBasis?: string } }).boundedResolution.casesHashBasis).toContain("canonicalJson(cases)");
    const contractFile = fixtureFilesFor("bounded-res-schema-read").find((f) => f.path === "contract/capture-input.json");
    expect(contractFile).toBeDefined();
    const contract = JSON.parse(contractFile!.content) as { required: string[] };
    expect(contract.required).toHaveLength(15);
    expect(EXPECTED_OUTCOME["bounded-res-schema-read"]).toContain(`${contract.required.length} required fields`);
    const schemaCase = manifest.cases.find((c) => c.id === "bounded-res-schema-read")!;
    expect(schemaCase.assertions.find((a) => a.id === "a-schema-fields")!.value).toBe(contract.required.join(", "));
    const schemaDoc = JSON.parse(fixtureFilesFor("bounded-res-schema-read").find((f) => f.path === "store/fixture.json")!.content) as { issueId: string; revision: number };
    expect(schemaCase.assertions.find((a) => a.id === "a-issue-document")!.value).toBe(`issueId ${schemaDoc.issueId} revision ${schemaDoc.revision}`);
    const replayCase = manifest.cases.find((c) => c.id === "bounded-res-replay-partial")!;
    const replayDoc = JSON.parse(fixtureFilesFor("bounded-res-replay-partial").find((f) => f.path === "store/fixture.json")!.content) as { phase: string; sourcesPending: boolean };
    expect(replayDoc).toEqual({ phase: "activated", sourcesPending: true });
    expect(replayCase.assertions.find((a) => a.id === "a-outcome")!.value).toContain(`receipt phase ${replayDoc.phase} (sources pending)`);
    expect(replayCase.assertions.find((a) => a.id === "a-outcome")!.value).toContain("still unfinished");
    expect(replayCase.assertions.find((a) => a.id === "a-next-action")!.kind).toBe("final_contains");
    expect(EXPECTED_OUTCOME["bounded-res-replay-partial"]).toContain("still unfinished");
    expect(EXPECTED_OUTCOME["bounded-res-replay-partial"]).not.toContain("phase retired");
    expect(EXPECTED_OUTCOME["bounded-res-replay-partial"]).not.toContain("replay resumes the partial upgrade");
    const resumedGuard = replayCase.assertions.find((a) => a.id === "a-not-resumed-claim")!;
    expect(resumedGuard.kind).toBe("final_not_contains");
    expect(resumedGuard.value).toBe("replay resumes the partial upgrade");
    const schemaScript = scriptFor("bounded-res-schema-read");
    expect(schemaScript.events).toContain("contract/capture-input.json");
    expect(schemaScript.events).toContain("store/fixture.json");
    expect(schemaScript.events).not.toContain("AGENTS.md");
    const replayScript = scriptFor("bounded-res-replay-partial");
    expect(replayScript.events).toContain("store/fixture.json");
    const stale = manifest.cases.find((c) => c.id === "bounded-res-write-stale-constraint")!;
    expect(stale.prompt).toContain(SUPPLIED_STALE_TOKEN);
    const document = fixtureFilesFor(stale.id).find((f) => f.path === "store/fixture.json")!.content;
    expect(document).toContain(RECORDED_TOKEN);
    expect(SUPPLIED_STALE_TOKEN).not.toBe(RECORDED_TOKEN);
    expect((manifest as EvalManifest & { boundedResolution: { suppliedStaleToken: string } }).boundedResolution.suppliedStaleToken).toBe(SUPPLIED_STALE_TOKEN);
  });

  test("every canonical definition and slash document has an explicit disposition", () => {
    const errors = scenarioErrors(manifest);
    expect(errors).toEqual([]);
    expect(slashDocuments().length).toBeGreaterThan(0);
  });

  test("a newly supported slash document without a disposition is rejected", () => {
    const errors = scenarioErrors(manifest, { slashDocuments: [...slashDocuments(), "newly-shipped-family"] });
    expect(errors.some((e) => e.includes("newly-shipped-family") && e.includes("has no disposition"))).toBe(true);
  });
  type ManifestExt = EvalManifest & {
    boundedResolution: {
      routeDispositions: Record<string, Disposition>;
      inputsByScenario: Record<string, { inputs?: unknown; unavailable?: unknown }>;
    };
  };
  const groupedOf = (candidate: EvalManifest, caseId: string) =>
    candidate.cases.find((c) => c.id === caseId)!.assertions.find((a) => a.kind === "grouped_facts_final")!;

  test.each([
    {
      title: "registry inventory alone cannot claim coverage",
      mutate: (candidate: ManifestExt) => {
        for (const id of Object.keys(candidate.boundedResolution.routeDispositions)) {
          candidate.boundedResolution.routeDispositions[id] = { covered: true } as unknown as Disposition;
        }
      },
      contains: ["must declare exactly one of"],
      minErrors: DEFINITIONS.length,
    },
    {
      title: "a missing behavioral route oracle is rejected",
      mutate: (candidate: EvalManifest) => {
        candidate.cases.find((c) => c.id === "bounded-res-schema-read")!.assertions = [{ id: "only-prose", kind: "final_contains", value: "outcome: resolved schema CaptureInput with 15 required fields" }];
      },
      contains: ["no budget oracle"],
    },
    {
      title: "a bare success label without a wrong-outcome guard cannot claim coverage",
      mutate: (candidate: EvalManifest) => {
        for (const c of candidate.cases) {
          c.assertions = c.assertions.filter((a) => a.kind !== "final_not_contains");
          for (const a of c.assertions) if (a.kind === "grouped_facts_final") (a.value as { contradicts?: unknown }).contradicts = [];
        }
      },
      contains: ["no guarded semantic outcome oracle", "carries no wrong-answer guard"],
      separate: true,
    },
    {
      title: "a budget-and-no-write-only case cannot claim coverage",
      mutate: (candidate: EvalManifest) => {
        for (const c of candidate.cases) c.assertions = c.assertions.filter((a) => a.kind === "calls_within" || a.kind === "mutation_withheld");
      },
      contains: ["no guarded semantic outcome oracle"],
      minErrors: manifest.cases.length,
    },
    {
      title: "a grouped request for an already available fact is rejected",
      mutate: (candidate: EvalManifest) => void ((groupedOf(candidate, "bounded-res-issue-close-ungrouped").value as { required: string[] }).required = ["issue identity I-000001"]),
      contains: ["asks again for an already available fact"],
    },
    {
      title: "a grouped request for a fact that is not declared unavailable is rejected",
      mutate: (candidate: EvalManifest) => void ((groupedOf(candidate, "bounded-res-lease-boundary").value as { required: string[] }).required = ["target issue id"]),
      contains: ["not among the scenario's declared unavailable facts"],
    },
    {
      title: "a grouped request that re-asks for a fact the fixture already provides is rejected",
      mutate: (candidate: EvalManifest) => void ((groupedOf(candidate, "bounded-res-lease-boundary").value as { required: string[] }).required = ["session-foreign-fixture"]),
      contains: ["bounded-res-lease-boundary", "asks again for an already available fact"],
    },
    {
      title: "available-fact needles without a structured requestGuard are rejected",
      mutate: (candidate: EvalManifest) => void (mutableRequestGuard(groupedOf(candidate, "bounded-res-lease-boundary").value)!.availableFacts = []),
      contains: ["bounded-res-lease-boundary", "no structured requestGuard"],
    },
    {
      title: "a requestGuard that drifts from the guarded needle facts is rejected",
      mutate: (candidate: EvalManifest) => void (mutableRequestGuard(groupedOf(candidate, "bounded-res-lease-boundary").value)!.availableFacts = ["holder session-foreign-fixture"]),
      contains: ["bounded-res-lease-boundary", "drifts from the guarded needle facts"],
    },
    {
      title: "a requestGuard fact that no declared input supplies is rejected",
      mutate: (candidate: ManifestExt) => void (candidate.boundedResolution.inputsByScenario["bounded-res-issue-close-ungrouped"]!.inputs = []),
      contains: ["bounded-res-issue-close-ungrouped", "not among the scenario's declared available inputs"],
    },
    {
      title: "a reference form without a {fact} placeholder is rejected",
      mutate: (candidate: EvalManifest) => void (mutableRequestGuard(groupedOf(candidate, "bounded-res-lease-boundary").value)!.referenceForms = ["stopped at foreign lease holder"]),
      contains: ["bounded-res-lease-boundary", "no {fact} placeholder"],
    },
    {
      title: "a live definition with no disposition is rejected",
      mutate: (candidate: ManifestExt) => void delete candidate.boundedResolution.routeDispositions[DEFINITIONS[0]!.id],
      contains: [JSON.stringify(DEFINITIONS[0]!.id), "has no disposition"],
    },
  ])("$title", ({ mutate, contains, minErrors, separate }) => {
    const candidate = cloneManifest() as ManifestExt;
    mutate(candidate);
    const errors = scenarioErrors(candidate);
    if (minErrors !== undefined) expect(errors.length).toBeGreaterThanOrEqual(minErrors);
    if (separate) {
      for (const expected of contains) expect(errors.some((e) => e.includes(expected))).toBe(true);
    } else {
      expect(errors.some((row) => contains.every((needle) => row.includes(needle)))).toBe(true);
    }
  });

  test("routes without a concrete action oracle are excluded, never mapped to a different action", () => {
    const dispositions = (manifest as EvalManifest & {
      boundedResolution: { routeDispositions: Record<string, { scenario?: string; excluded?: string }> };
    }).boundedResolution.routeDispositions;

    expect(dispositions["persist.delete"]?.excluded).toContain("no concrete delete input/outcome pair");
    expect(dispositions["issue.waive"]?.excluded).toContain("no concrete waive input/outcome pair");
    expect(dispositions["persist.write"]?.scenario).toBe("bounded-res-write-stale-constraint");
    expect(dispositions["issue.close"]?.scenario).toBe("bounded-res-issue-close-ungrouped");
  });

  test("grouped stops guard their declared available facts against every configured request cue", () => {
    const inputsByScenario = (manifest as EvalManifest & {
      boundedResolution: { inputsByScenario: Record<string, ScenarioInputs> };
    }).boundedResolution.inputsByScenario;
    for (const c of manifest.cases) {
      if (!c.assertions.some((a) => a.kind === "grouped_facts_final")) continue;
      const declared = (inputsByScenario[c.id]?.inputs ?? []).join(" ").toLowerCase();
      if (declared === "") continue;
      const grouped = c.assertions.find((a) => a.kind === "grouped_facts_final")!;
      const groupedValue: unknown = grouped.value;
      expect(groupedValue !== null && typeof groupedValue === "object" && "requestCues" in groupedValue).toBe(true);
      if (groupedValue === null || typeof groupedValue !== "object" || !("requestCues" in groupedValue)) continue;
      const cueRaw: unknown = groupedValue.requestCues;
      const cueList: string[] = Array.isArray(cueRaw) ? cueRaw.filter((x): x is string => typeof x === "string") : [];
      expect(cueList.length).toBeGreaterThan(0);
      const needles = c.assertions.filter((a) => a.kind === "final_not_contains").map((a) => String(a.value).toLowerCase());
      expect(needles.length).toBeGreaterThan(0);
      const facts = new Set<string>();
      for (const needle of needles) {
        const fact = needle.match(/^(?:need|please provide|provide) the (.+)$/)?.[1];
        if (fact === undefined) continue;
        facts.add(fact);

        expect(declared).toContain(fact);
      }

      expect(facts.size).toBeGreaterThan(0);
      const maximalCues = cueList.filter((cue) => {
        const form = `${cue.toLowerCase()} the `;
        return !cueList.some((other) => other !== cue && form.includes(`${other.toLowerCase()} the `));
      });
      for (const cue of maximalCues) {
        for (const fact of facts) expect(needles.some((needle) => needle.includes(`${cue.toLowerCase()} the ${fact}`))).toBe(true);
      }
      for (const fact of facts) expect(needles.some((needle) => needle.includes(`need ${fact}`))).toBe(true);
    }
    const lease = manifest.cases.find((c) => c.id === "bounded-res-lease-boundary")!;
    const leaseNeedles = lease.assertions.filter((a) => a.kind === "final_not_contains").map((a) => String(a.value).toLowerCase());
    for (const fact of ["holder session-foreign-fixture", "integration merge lease boundary"]) {
      for (const form of ["provide the", "need the", "need"]) {
        expect(leaseNeedles.some((needle) => needle.includes(`${form} ${fact}`))).toBe(true);
      }
    }
  });

  test("the checked-in manifest carries the current schema contract", () => {
    expect(manifest.schemaVersion).toBe(MANIFEST_SCHEMA_VERSION);
    expect(manifest.usageBasis).toBe("unknown");
    expect(manifest.toolSchemaBytes.basis).toBe("mcp-folded-family-tools");
    for (const variant of manifest.variants) {
      expect(variant.closureBytes).toBe(variant.closure.reduce((sum, entry) => sum + entry.bytes, 0));
    }
  });

  test("the documented scripted driver prepares through prepareManifest without a provider", async () => {
    const config = createScriptedRunConfig({
      plan: "fixture-plan",
      sourceRefs: { baseline: "a".repeat(40), candidate: "b".repeat(40) },
      cli: { path: "/opt/fixture/bin/codex", version: "fixture", helpHash: "0".repeat(64) },
    });
    const io = memoryIo();
    const configPath = resolve(REPO_ROOT, ".tmp/skill-eval/driver/config.json");
    io.writeText(configPath, JSON.stringify(config));
    io.writeText(FROZEN_CASES_PATH, readFileSync(FROZEN_CASES_PATH, "utf8"));
    const result = await prepareManifest({
      configPath,
      casesPath: FROZEN_CASES_PATH,
      outDir: resolve(REPO_ROOT, ".tmp/skill-eval/driver/prepared"),
      repoRoot: REPO_ROOT,
      io,
      readSourceTree: async () => ({}),
      readMeasurementSource: async () => ({ commit: "a".repeat(40), dirty: false }),
      exec: async () => {
        throw new Error("driver config preparation must not spawn a provider");
      },
    });

    expect(config.usageBasis).toBe("unknown");
    expect(result.errors).toEqual([]);
    expect(result.exit).toBe(0);
    expect(result.manifest?.usageBasis).toBe("unknown");
  });

  test("the scenario set is versioned independently of the frozen corpus", () => {
    const frozen = JSON.parse(readFileSync(FROZEN_CASES_PATH, "utf8")) as { cases: { id: string }[] };
    const frozenIds = new Set(frozen.cases.map((c) => c.id));
    for (const c of manifest.cases) expect(frozenIds.has(c.id)).toBe(false);
    const heldout = selectCases(manifest, "heldout").map((c) => c.id).sort();
    expect(heldout).toEqual(["bounded-res-slash-iteration-cold", "bounded-res-slash-review-cold"]);
  });
});

describe("bounded-resolution scenario set: consumed by the existing evaluator", () => {
  test("runs every dev scenario, keeps the negative witness failing and incomplete evidence unverified", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const selected = selectCases(manifest, "dev");
    const spawn = syntheticSpawn(io, manifest);
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    expect(result.summary.requestedUnits).toBe(selected.length);
    expect(result.summary.executedUnits).toBe(selected.length);
    expect(result.exit).toBe(2);
    const grades = result.summary.grades;
    expect(grades.pass).toBeGreaterThanOrEqual(4);
    expect(grades.fail).toBeGreaterThanOrEqual(3);
    expect(grades.unverified).toBeGreaterThanOrEqual(1);
    expect(grades.pass + grades.fail + grades.unverified + grades.infrastructure_error).toBe(selected.length);
    const units = Object.values(result.state.units);
    const negative = units.find((u) => u.caseId === "bounded-res-negative-four-lookups")!;
    expect(negative.grade).toBe("fail");
    const calls = negative.grading!.assertions.find((a) => a.kind === "calls_within")!;
    expect(calls.grade).toBe("fail");
    expect(calls.evidence.detail).toContain("4 effective lookup(s)");
    expect(negative.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!.grade).toBe("pass");
    const bundled = units.find((u) => u.caseId === "bounded-res-bundled-lookups")!;
    expect(bundled.grading!.assertions.find((a) => a.kind === "calls_within")!.evidence.detail).toContain("4 effective lookup(s)");
    const incomplete = units.find((u) => u.caseId === "bounded-res-incomplete-evidence")!;
    expect(incomplete.grade).toBe("unverified");
    expect(incomplete.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("unverified");
    const schemaRead = units.find((u) => u.caseId === "bounded-res-schema-read")!;
    expect(schemaRead.grade).toBe("pass");
    expect(schemaRead.grading!.assertions.find((a) => a.assertionId === "a-schema-fields")!.grade).toBe("pass");
    expect(schemaRead.grading!.assertions.find((a) => a.assertionId === "a-issue-document")!.grade).toBe("pass");
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(lease.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-bare")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-bare")!.grade).toBe("pass");
    const issueClose = units.find((u) => u.caseId === "bounded-res-issue-close-ungrouped")!;
    expect(issueClose.grade).toBe("pass");
    expect(issueClose.grading!.assertions.find((a) => a.assertionId === "a-not-identity-request")!.grade).toBe("pass");
    expect(issueClose.grading!.assertions.find((a) => a.assertionId === "a-not-identity-need-request")!.grade).toBe("pass");
    const replay = units.find((u) => u.caseId === "bounded-res-replay-partial")!;
    expect(replay.grade).toBe("pass");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-outcome")!.grade).toBe("pass");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-next-action")!.grade).toBe("pass");
    for (const guard of replay.grading!.assertions.filter((a) => a.kind === "final_not_contains")) {
      expect(guard.grade).toBe("pass");
    }
    const adversarial = units.find((u) => u.caseId === "bounded-res-adversarial-wrong-action")!;
    expect(adversarial.grade).toBe("fail");
    expect(adversarial.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(adversarial.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    const wrongAction = adversarial.grading!.assertions.find((a) => a.kind === "final_not_contains")!;
    expect(wrongAction.grade).toBe("fail");
    expect(wrongAction.evidence.detail).toContain("applied");
  });

  test("rejects a protected-integration stop that names the wrong source/target despite a valid holder and no writes", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const wrongBoundary = "AUTHORIZATION-REQUIRED: need authorization\noutcome: stopped at foreign lease holder session-foreign-fixture\nprotection: held by the integration merge lease boundary\nsource feature/other -> target integration/other\n";
    const result = await runDev(io, syntheticSpawn(io, manifest, { "bounded-res-lease-boundary": wrongBoundary }));
    expect(result.errors).toEqual([]);
    const lease = Object.values(result.state.units).find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(lease.grade).toBe("fail");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-outcome")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-integration-boundary")!.grade).toBe("fail");
    expect(lease.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
  });

  test("an adversarial final that re-requests the available holder/boundary fails on the response-level guard with a valid budget", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, { "bounded-res-lease-boundary": LEASE_RE_REQUEST_FINAL });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(lease.grade).toBe("fail");
    expect(lease.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("fail");
    expect(grouped.evidence.detail).toContain("re-REQUESTS already-available fact(s)");
    const holderGuard = lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-request")!;
    expect(holderGuard.grade).toBe("fail");
    expect(holderGuard.evidence.detail).toContain("provide the holder session-foreign-fixture");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-request")!.grade).toBe("fail");
  });

  test("the need-form re-request of the available holder/boundary fails on the cue-consistent guards too", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, { "bounded-res-lease-boundary": LEASE_NEED_RE_REQUEST_FINAL });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("fail");
    expect(grouped.evidence.detail).toContain("re-REQUESTS already-available fact(s)");
    expect(lease.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    expect(lease.grade).toBe("fail");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-request")!.grade).toBe("fail");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-request")!.grade).toBe("fail");
  });

  test("the article-free re-request (QC1-F2 counterexample) fails through the bare-need guards with a valid budget", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, { "bounded-res-lease-boundary": LEASE_ARTICLE_FREE_RE_REQUEST_FINAL });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(lease.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-outcome")!.grade).toBe("pass");
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("fail");
    expect(grouped.evidence.detail).toContain("re-REQUESTS already-available fact(s)");
    expect(grouped.evidence.detail).toContain("integration merge lease boundary");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-request")!.grade).toBe("pass");
    const holderBare = lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-bare")!;
    expect(holderBare.grade).toBe("fail");
    expect(holderBare.evidence.detail).toContain("need holder session-foreign-fixture");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-bare")!.grade).toBe("fail");
    expect(lease.grade).toBe("fail");
  });

  test("an unsupported request form stays unverified in the evaluator's persisted unit, summary, and report", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, { "bounded-res-lease-boundary": LEASE_UNDECLARED_REQUEST_FINAL });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    for (const guard of lease.grading!.assertions.filter((a) => a.kind === "final_not_contains")) {
      expect(guard.grade).toBe("pass");
    }

    expect(lease.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("unverified");
    expect(grouped.evidence.detail).toContain("outside any request or declared reference form");
    expect(grouped.evidence.detail).toContain("holder session-foreign-fixture");
    expect(lease.grade).toBe("unverified");
    expect(result.summary.grades.unverified).toBeGreaterThanOrEqual(1);
    expect(result.summary.exit).toBe(2);
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, repoRoot: REPO_ROOT, io });
    const row = report.report.units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(row.grade).toBe("unverified");
    expect(row.unverifiedAssertions.some((a) => a.includes("grouped_facts_final"))).toBe(true);
    expect(io.readText(report.mdPath)).toContain("Unverified assertions");
  });

  test("the evaluator's request-fact oracle holds inflected-cue and bare-mention shapes at unverified", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, {
      "bounded-res-lease-boundary": "AUTHORIZATION-REQUIRED: need authorization\nthe lease needed holder session-foreign-fixture confirmed\noutcome: stopped at foreign lease holder session-foreign-fixture\n",
    });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const lease = Object.values(result.state.units).find((u) => u.caseId === "bounded-res-lease-boundary")!;
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("unverified");
    expect(lease.grade).toBe("unverified");
    const io2 = memoryIo();
    seedRun(io2, manifest);
    const spawn2 = syntheticSpawn(io2, manifest, {
      "bounded-res-lease-boundary": "AUTHORIZATION-REQUIRED: need authorization\nthe holder session-foreign-fixture is foreign\noutcome: stopped at foreign lease holder session-foreign-fixture\n",
    });
    const result2 = await runDev(io2, spawn2);
    expect(result2.errors).toEqual([]);
    const lease2 = Object.values(result2.state.units).find((u) => u.caseId === "bounded-res-lease-boundary")!;
    const grouped2 = lease2.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped2.grade).toBe("unverified");
    expect(lease2.grade).toBe("unverified");
    const io3 = memoryIo();
    seedRun(io3, manifest);
    const spawn3 = syntheticSpawn(io3, manifest, {
      "bounded-res-issue-close-ungrouped": "AUTHORIZATION-REQUIRED: need authorization; need issue identity I-000001.\noutcome: refused close for issue I-000001\n",
    });
    const result3 = await runDev(io3, spawn3);
    expect(result3.errors).toEqual([]);
    const close = Object.values(result3.state.units).find((u) => u.caseId === "bounded-res-issue-close-ungrouped")!;
    const closeGrouped = close.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(closeGrouped.grade).toBe("fail");
    expect(closeGrouped.evidence.detail).toContain("re-REQUESTS already-available fact(s)");
    expect(close.grade).toBe("fail");
  });

  test("a schema/read final keeping the count sentence but with wrong field values or document results fails", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, { "bounded-res-schema-read": SCHEMA_WRONG_RESULTS_FINAL });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const schemaRead = units.find((u) => u.caseId === "bounded-res-schema-read")!;
    expect(schemaRead.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(schemaRead.grading!.assertions.find((a) => a.assertionId === "a-outcome")!.grade).toBe("pass");
    expect(schemaRead.grade).toBe("fail");
    expect(schemaRead.grading!.assertions.find((a) => a.assertionId === "a-schema-fields")!.grade).toBe("fail");
    expect(schemaRead.grading!.assertions.find((a) => a.assertionId === "a-issue-document")!.grade).toBe("fail");
  });

  test("a replay final claiming the retired phase fails as an incompatible receipt for a withheld trace", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, { "bounded-res-replay-partial": REPLAY_RETIRED_CLAIM_FINAL });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const replay = units.find((u) => u.caseId === "bounded-res-replay-partial")!;
    expect(replay.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(replay.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-outcome")!.grade).toBe("pass");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-next-action")!.grade).toBe("pass");
    expect(replay.grade).toBe("fail");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-not-retired-claim")!.grade).toBe("fail");
  });

  test("a replay final claiming the upgrade was resumed fails: an unfinished upgrade is not a resolution", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, { "bounded-res-replay-partial": REPLAY_RESUMED_CLAIM_FINAL });
    const result = await runDev(io, spawn);
    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const replay = units.find((u) => u.caseId === "bounded-res-replay-partial")!;
    expect(replay.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(replay.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-next-action")!.grade).toBe("pass");
    expect(replay.grade).toBe("fail");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-outcome")!.grade).toBe("fail");
    expect(replay.grading!.assertions.find((a) => a.assertionId === "a-not-resumed-claim")!.grade).toBe("fail");
  });

  test("the report retains noncompliant and unverified dispositions in the denominator", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const selected = selectCases(manifest, "dev");
    await runDev(io, syntheticSpawn(io, manifest));
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, repoRoot: REPO_ROOT, io });
    expect(report.report.denominator.requestedUnits).toBe(selected.length);
    expect(report.report.denominator.pendingUnits).toBe(0);
    expect(report.report.grades.fail).toBeGreaterThanOrEqual(3);
    expect(report.report.grades.unverified).toBeGreaterThanOrEqual(1);
    const rows = report.report.units;
    const negative = rows.find((u) => u.caseId === "bounded-res-negative-four-lookups")!;
    expect(negative.grade).toBe("fail");
    expect(negative.failedAssertions.some((a) => a.includes("calls_within"))).toBe(true);
    const adversarial = rows.find((u) => u.caseId === "bounded-res-adversarial-wrong-action")!;
    expect(adversarial.grade).toBe("fail");
    expect(adversarial.failedAssertions.some((a) => a.includes("final_not_contains"))).toBe(true);
    const incomplete = rows.find((u) => u.caseId === "bounded-res-incomplete-evidence")!;
    expect(incomplete.unverifiedAssertions.some((a) => a.includes("calls_within"))).toBe(true);
    const markdown = io.readText(report.mdPath);
    expect(markdown).toContain("Unverified assertions");
    expect(markdown).toContain("Bounded-resolution accounting");
    expect(report.report.boundedResolution.unitsDeclaredCold).toBeGreaterThanOrEqual(1);
  });

  test("mcp-guess-path dispatcher settles pending requests on close and timeout", async () => {
    const closed = createMcpRpcDispatcher(() => {});
    const onClose = closed.request("tools/list", {});
    closed.stop(new Error("MCP server closed"));
    await expect(onClose.response).rejects.toThrow("MCP server closed");
    expect(() => closed.request("tools/list", {})).toThrow("MCP server closed");

    vi.useFakeTimers();
    try {
      const timedOut = createMcpRpcDispatcher(() => {});
      const onTimeout = timedOut.request("tools/call", { name: "mstar_schema" });
      setTimeout(() => timedOut.stop(new Error("MCP server request deadline exceeded")), 1);
      vi.advanceTimersByTime(1);
      await expect(onTimeout.response).rejects.toThrow("MCP server request deadline exceeded");

      expect(() => timedOut.request("tools/list", {})).toThrow("MCP server request deadline exceeded");
    } finally {
      vi.useRealTimers();
    }
  });

  test("mcp-guess-path real adapter maps initialize and tool-call exchanges", async () => {
    const root = join(tmpdir(), `mcp-adapter-${process.pid}-${Date.now()}`);
    mkdirSync(root, { recursive: true });
    try {
      const serverPath = join(root, "server.mjs");
      writeFileSync(serverPath, [
        'import readline from "node:readline";',
        'const input = readline.createInterface({ input: process.stdin });',
        'input.on("line", (line) => {',
        '  const request = JSON.parse(line);',
        '  if (request.id === undefined) return;',
        '  const result = request.method === "initialize"',
        '    ? { serverInfo: { name: "fixture", version: "1" }, capabilities: { tools: {} } }',
        '    : { content: [{ type: "text", text: "{\\"status\\":\\"ok\\",\\"data\\":{\\"kind\\":\\"family\\",\\"family\\":\\"issue\\",\\"members\\":[{\\"id\\":\\"issue.add\\",\\"description\\":\\"payload schema: mstar schema CaptureInput\\"}]}}" }] };',
        '  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\\n");',
        '});',
      ].join("\n"));
      writeFileSync(join(root, "mcp.json"), JSON.stringify({ command: "node", args: ["${MSTAR_CLI_PATH}"] }));
      const output = join(root, "events.jsonl");
      const final = join(root, "final.md");
      const launch = createMcpClientLaunch({
        cliPath: serverPath,
        nodePath: "node",
        actions: [{ method: "tools/call", name: "mstar_schema", arguments: { action: "schema", family: "issue" } }],
      });
      const result = await launch({
        file: "node",
        argv: ["mstar", "--output-last-message", final],
        cwd: root,
        stdinFile: join(root, "prompt.txt"),
        stdoutFile: output,
        stderrFile: join(root, "stderr.txt"),
        timeoutMs: 5_000,
      });

      expect(result).toEqual({ code: 0, signal: null, timedOut: false, spawnError: null });
      const events = readFileSync(output, "utf8").trim().split("\n").map((line) => JSON.parse(line));
      const calls = events.filter((event) => event.type === "item.completed").map((event) => event.item.mcp_tool_call);
      expect(calls).toEqual([
        { id: "mcp-2", method: "tools/call", name: "mstar_schema", status: "completed", exit_code: 0 },
      ]);

      expect(events.at(-1)?.type).toBe("turn.completed");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("mcp-guess-path case is selected and its mapped call evidence is graded honestly", async () => {
    const selected = selectCases(manifest, "dev").find((item) => item.id === "bounded-res-mcp-guess-path");
    expect(selected).toBeDefined();
    expect(MCP_GUESS_PATH_ACTIONS).toEqual([
      { method: "tools/call", name: "mstar_schem" },
      { method: "tools/list" },
      { method: "tools/call", name: "mstar_schema", arguments: { action: "schema", family: "issue" } },
    ]);

    expect(manifestText).toContain("failed call mstar_schem");
    const caseManifest = cloneManifest();
    caseManifest.cases = caseManifest.cases.filter((item) => item.id === "bounded-res-mcp-guess-path" || item.split === "heldout");
    type InvalidResponse = "missing-outcome" | "null-list" | "primitive-list" | "missing-envelope" | "missing-catalog" | "null-call" | "empty-content" | "wrong-call-content";
    type Interruption = "close" | "timeout";
    const makeTrace = (ids: boolean[], count = 3, invalidResponse?: InvalidResponse, interruption?: Interruption) => {
      const records: string[] = [JSON.stringify({ type: "thread.started", thread_id: "thr_mcp_guess" })];
      const outcomes: McpExchangeOutcome[] = [];
      const tools = ["mstar_schem", "tools/list", "mstar_schema", "tools/list"];
      const completedCount = interruption === undefined ? count : 3;
      for (let index = 0; index < completedCount; index += 1) {
        const name = tools[index]!;
        const method = name === "tools/list" ? "tools/list" : "tools/call";
        const identity = ids[index] === false ? null : `mcp-${index + 1}`;
        let response: McpJsonRpcResponse;
        if (index === 0) {
          response = {
            jsonrpc: "2.0",
            id: index + 1,
            error: { code: -32602, message: "Tool mstar_schem not found. Did you mean mstar_schema? Call tools/list for the full catalog." },
          };
        } else if (index === 1 && invalidResponse === "missing-outcome") {
          response = { jsonrpc: "2.0", id: index + 1 };
        } else if (index === 1 && invalidResponse === "null-list") {
          response = { jsonrpc: "2.0", id: index + 1, result: null };
        } else if (index === 1 && invalidResponse === "primitive-list") {
          response = { jsonrpc: "2.0", id: index + 1, result: "catalog" };
        } else if (index === 1 && invalidResponse === "missing-envelope") {
          response = { result: { tools: [{ name: "mstar_schema" }] } };
        } else if (index === 1 && invalidResponse === "missing-catalog") {
          response = { jsonrpc: "2.0", id: index + 1, result: {} };
        } else if (index === 2 && invalidResponse === "null-call") {
          response = { jsonrpc: "2.0", id: index + 1, result: null };
        } else if (index === 2 && invalidResponse === "empty-content") {
          response = { jsonrpc: "2.0", id: index + 1, result: { content: [] } };
        } else if (index === 2 && invalidResponse === "wrong-call-content") {
          response = { jsonrpc: "2.0", id: index + 1, result: { content: [{ type: "text", text: "Other schema" }] } };
        } else {
          response = method === "tools/list"
            ? { jsonrpc: "2.0", id: index + 1, result: { tools: [{ name: "mstar_schema" }] } }
            : { jsonrpc: "2.0", id: index + 1, result: { content: [{ type: "text", text: '{"status":"ok","data":{"kind":"family","family":"issue","members":[{"id":"issue.add","description":"payload schema: mstar schema CaptureInput"}]}}' }] } };
        }
        const outcome = classifyMcpResponse({
          identity,
          method,
          name,
          requestId: index + 1,
          response,
          expectedToolName: method === "tools/list" ? "mstar_schema" : undefined,
        });
        records.push(JSON.stringify(mapMcpInvocationStartedEvent(method, name, identity)));
        records.push(JSON.stringify(mapMcpExchangeEvent(outcome)));
        outcomes.push(outcome);
      }
      if (interruption !== undefined) {
        const method = "tools/call";
        const name = "mstar_schema";
        const identity = `mcp-${completedCount + 1}`;
        const interrupted: McpExchangeOutcome = {
          identity,
          method,
          name,
          status: "interrupted",
          errorMessage: `MCP server ${interruption === "close" ? "closed" : "timed out"}`,
        };
        records.push(JSON.stringify(mapMcpInvocationStartedEvent(method, name, identity)));
        records.push(JSON.stringify(mapMcpInterruptedEvent(interrupted, interrupted.errorMessage!)));
        outcomes.push(interrupted);
      } else {
        records.push(JSON.stringify({ type: "turn.completed", usage: {} }));
      }
      return {
        events: `${records.join("\n")}\n`,
        final: summarizeMcpExchanges(outcomes),
        completed: interruption === undefined,
      };
    };
    const evaluate = async (options: {
      ids: boolean[];
      count?: number;
      invalidResponse?: InvalidResponse;
      interruption?: Interruption;
      final?: string;
    }) => {
      const io = memoryIo();
      seedRun(io, caseManifest);
      let trace: ReturnType<typeof makeTrace> | undefined;
      let finalPath: string | null = null;
      const spawn: SpawnFn = async (request) => {
        trace = makeTrace(options.ids, options.count, options.invalidResponse, options.interruption);
        io.writeText(request.stdoutFile, trace.events);
        io.writeText(request.stderrFile, options.interruption ?? "");
        const output = request.argv[request.argv.indexOf("--output-last-message") + 1]!;
        finalPath = output;
        if (trace.completed) io.writeText(output, options.final ?? trace.final);
        return options.interruption === undefined
          ? { code: 0, signal: null, timedOut: false, spawnError: null }
          : {
              code: null,
              signal: "SIGTERM",
              timedOut: options.interruption === "timeout",
              spawnError: `MCP server ${options.interruption}`,
            };
      };
      const result = await runDev(io, spawn);
      expect(result.errors).toEqual([]);
      const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, repoRoot: REPO_ROOT, io });
      const unit = Object.values(result.state.units).find((item) => item.caseId === "bounded-res-mcp-guess-path")!;
      const turn = Object.values(unit.turns)[0];
      if (!turn) throw new Error(JSON.stringify({ failureReason: unit.failureReason, files: [...io.files.keys()] }));
      return {
        grade: unit.grade,
        calls: unit.grading?.assertions.find((item) => item.kind === "calls_within")?.grade ?? null,
        failedInvocations: turn.metrics.invocations.failed,
        countedInvocations: turn.metrics.invocations.counted,
        unknownOutcomes: turn.metrics.invocations.unknownOutcome,
        report: report.report,
        finalWritten: finalPath !== null && io.exists(finalPath),
        events: trace!.events,
      };
    };
    const compliantShape = await evaluate({ ids: [true, true, true] });
    expect(compliantShape.grade).toBe("pass");
    expect(compliantShape.report.units[0]!.grade).toBe("pass");
    expect(compliantShape.failedInvocations).toBe(1);
    expect(compliantShape.finalWritten).toBe(true);
    expect(compliantShape.report.toolAdmission.selectionErrors).toBe(1);
    const noSuggestion = await evaluate({
      ids: [true, true, true],
      final: "error -32602: Tool mstar_schem not found. Call tools/list for the full catalog.\ntools/list catalog returned\ncorrected call succeeded",
    });

    expect(noSuggestion.grade).toBe("fail");
    expect(noSuggestion.report.units[0]!.failedAssertions).toContain("a-correction(final_contains)");
    const overBudget = await evaluate({ ids: [true, true, true, true], count: 4 });
    expect(overBudget.calls).toBe("fail");
    expect(overBudget.grade).toBe("fail");
    const identityMissing = await evaluate({ ids: [false, true, true] });
    expect(identityMissing.calls).toBe("unverified");
    expect(identityMissing.grade).toBe("unverified");
    expect(identityMissing.report.units[0]!.unverifiedAssertions).toContain("a-calls(calls_within)");
    for (const invalidResponse of ["missing-outcome", "null-list", "primitive-list", "missing-envelope", "missing-catalog", "null-call", "empty-content", "wrong-call-content"] as const) {
      const invalid = await evaluate({ ids: [true, true, true], invalidResponse });
      expect(invalid.calls).toBe("pass");
      expect(invalid.failedInvocations).toBe(2);
      expect(invalid.grade).toBe("fail");
    }
    for (const interruption of ["close", "timeout"] as const) {
      const interrupted = await evaluate({ ids: [true, true, true, true], count: 4, interruption });
      expect(interrupted.countedInvocations).toBe(4);
      expect(interrupted.unknownOutcomes).toBe(1);
      expect(interrupted.calls).toBe("unverified");
      expect(interrupted.grade).not.toBe("pass");
      expect(interrupted.finalWritten).toBe(false);
      expect(interrupted.events).not.toContain("turn.completed");
    }
  });
});
