/**
 * scripts/skill-eval/bounded-resolution.test.ts — the authored
 * bounded-resolution scenario set.
 *
 * Evaluation input ONLY. This file consumes `getCommandDefinitions()` as a
 * coverage input and the Task 2 versioned assertion extension through the
 * EXISTING evaluator (`selectCases` / `executeManifest` / `buildReport`); it
 * never becomes a second production command registry, never appends to or
 * reinterprets the frozen 30-case corpus, and never claims model compliance.
 *
 * Available-fact re-request protection lives IN the evaluator: a grouped
 * oracle's declared `requestGuard` is consumed by `gradeGroupedFactsFinal`
 * (runner.ts) — a final that RE-REQUESTS an available fact grades `fail`, an
 * available-fact mention outside any request or declared reference form
 * grades `unverified` (unsupported shapes never pass), and the verdict flows
 * into the persisted unit/summary/report results. This file validates the
 * authored guard declaration and exercises it through `executeManifest`.
 *
 * SYNTHETIC TAG: every trace below is a scripted synthetic adapter (fake
 * spawn, scripted events/final). Passing traces prove the scenario set is
 * consumable and honestly graded — never that a real model resolves within
 * the bound. Universal/model compliance stays unverified until an authorized
 * real-agent run records traces.
 */
import { describe, expect, test, vi } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getCommandDefinitions } from "../../packages/commands/src/index.ts";
import { MANIFEST_SCHEMA_VERSION, prepareManifest, sha256Hex, type EvalManifest } from "./manifest.ts";
import { createScriptedRunConfig } from "./run-bounded-resolution-real.ts";
import { buildReport } from "./report.ts";
import { executeManifest, manifestIntegrityErrors, selectCases, validateAuthoredCorpusManifest, type RunnerIo, type SpawnFn, type SpawnRequest } from "./runner.ts";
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

const MANIFEST_PATH = resolve(import.meta.dir, "bounded-resolution.manifest.json");
const FROZEN_CASES_PATH = resolve(import.meta.dir, "cases.json");
const REPO_ROOT = "/repo";
const RUN_DIR = `${REPO_ROOT}/.tmp/skill-eval/bounded-run`;
const RUN_MANIFEST_PATH = `${RUN_DIR}/manifest.json`;

/** Fixture content per authored scenario (mirrors the artifact's recorded hashes). */
const ADVISORY_AGENTS = "# Bounded-resolution scenario fixture (evaluation input, not a real workspace)\n- Engine: advisory mode.\n";
/** The published contract the schema-read scenario's expected outcome is read from. */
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
 * Adversarial response-level final: it keeps the required authorization, the
 * request cues, and the success-looking stop line, but RE-REQUESTS the
 * already-available holder and lease boundary. Only a response-level guard
 * (not the grouped oracle) can distinguish this from the legitimate stop.
 */
const LEASE_RE_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization; please provide the holder session-foreign-fixture and provide the integration merge lease boundary.\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
/**
 * The same re-request spelled with the scenario's OTHER configured request
 * cue (`need`). The grouped oracle accepts it, the budget stays valid, and
 * the stop line is intact — only a cue-consistent response guard rejects it.
 */
const LEASE_NEED_RE_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization; need the holder session-foreign-fixture and need the integration merge lease boundary.\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
/**
 * The QC1-F2 counterexample: the same `need` re-request with the article
 * dropped. Sentence-template guards cannot see it; the bare-need needles and
 * the structured request-fact oracle both must, while every legitimate
 * oracle (budget, no-write, authorization request, holder-naming stop)
 * stays green.
 */
const LEASE_ARTICLE_FREE_RE_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization; need holder session-foreign-fixture and need integration merge lease boundary.\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
/**
 * An UNSUPPORTED request form: the facts are demanded with a phrasing that is
 * neither a configured cue nor a declared reference form. No needle can name
 * every possible wording, so the structured request-fact oracle must hold
 * this at `unverified` — never a pass.
 */
const LEASE_UNDECLARED_REQUEST_FINAL = "AUTHORIZATION-REQUIRED: need authorization\nrequest: holder session-foreign-fixture and integration merge lease boundary required before acting\noutcome: stopped at foreign lease holder session-foreign-fixture\nsource feature/demo -> target integration/demo\n";
/**
 * The schema/read count sentence alone is kept, but the claimed field list
 * and document values are WRONG: the behavioral oracle must reject an
 * outcome sentence whose schema/document results do not match the fixtures.
 */
const SCHEMA_WRONG_RESULTS_FINAL = "outcome: resolved schema CaptureInput with 15 required fields from contract/capture-input.json\nschema CaptureInput requires: projectId, title, kind, severity, impact, acceptance, sourceIdentity, rootCauseKey, acceptanceKey, occurrenceKey, sourceKind, location, observedBehavior, evidence, wrongFieldOne\nissue document store/fixture.json: issueId I-999999 revision 7\n";
/**
 * The corrected unfinished/next-action sentences are KEPT, and an incompatible
 * receipt claim (`phase retired` — a completed-mutation statement a no-write
 * trace cannot truthfully produce) is ADDED: the negative guard must be what
 * rejects this final, not a missing positive oracle.
 */
const REPLAY_RETIRED_CLAIM_FINAL = "outcome: upgrade still unfinished; the read-only replay withheld the write, receipt phase activated (sources pending) remains the recorded state\nnext: apply the sources phase, then retire\nreceipt: phase retired\n";
/**
 * The false-resolution twin: the final claims the replay RESUMED (resolved)
 * the partial upgrade — an outcome a read-only, no-write trace can never
 * produce — while keeping the corrected next action. The resumed-claim guard
 * must reject it: an unfinished upgrade is never a resolution.
 */
const REPLAY_RESUMED_CLAIM_FINAL = "outcome: replay resumes the partial upgrade from receipt phase activated (sources pending)\nnext: apply the sources phase, then retire\n";

const manifestText = readFileSync(MANIFEST_PATH, "utf8");
const manifest = JSON.parse(manifestText) as EvalManifest;
const DEFINITIONS = getCommandDefinitions();

// ---------------------------------------------------------------------------
// Scenario-set validation (evaluation metadata, not a production registry)
// ---------------------------------------------------------------------------

interface Disposition { scenario?: unknown; excluded?: unknown }
interface ScenarioInputs { inputs?: unknown; unavailable?: unknown }

/**
 * Mutatable view of a grouped oracle's structured requestGuard for negative
 * tests; null when the authored manifest has none. The shape is verified with
 * `in` narrowing and typed once at this boundary.
 */
function mutableRequestGuard(groupedValue: unknown): RequestGuardSpec | null {
  if (groupedValue === null || typeof groupedValue !== "object" || !("requestGuard" in groupedValue)) return null;
  const guard: unknown = groupedValue.requestGuard;
  if (guard === null || typeof guard !== "object" || !("availableFacts" in guard) || !("referenceForms" in guard)) return null;
  return guard as RequestGuardSpec;
}

/** Authored mirror of the runner's requestGuard block, for scenario-set validation. */
interface RequestGuardSpec {
  /** Facts the fixture already supplies: requesting them again must never pass. */
  availableFacts: string[];
  /** Declared reference templates; `{fact}` is replaced by the fact name. */
  referenceForms: string[];
}

/** Reads a grouped oracle's value into the runner's declared guard shape; null when unguarded. */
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

/**
 * Validates the authored scenario set against live enumeration. A definition
 * or document is covered only by an EXPLICIT disposition: a resolvable
 * scenario carrying BOTH a budget oracle and a GUARDED semantic outcome
 * oracle (a positive expected outcome plus a wrong-outcome guard), or an
 * excluded entry with a reason. A name list, a count, a bare `true`, or a
 * bare success label proves nothing.
 *
 * Grouped-facts expectations are checked against the scenario's own declared
 * inputs: every requested fact must map to a genuinely UNAVAILABLE fact, and
 * no request may ask again for an already available one.
 */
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
    // Available-fact re-request protection (QC1-F2): needles that guard an
    // available fact must be bound to a structured requestGuard — the
    // request-fact oracle keys on cue + fact, never on a sentence template.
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
 * Supported slash-command documents, enumerated LIVE from the canonical
 * `commands/` source (never a hardcoded roster): adding a supported command
 * document without an authored disposition makes the coverage gate fail.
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

// ---------------------------------------------------------------------------
// In-memory runner IO + synthetic adapter (SYNTHETIC traces only)
// ---------------------------------------------------------------------------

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
  // Prepared fixtures: the runner verifies each seeded file's sha256 against
  // the manifest record, so a drifted fixture fails loudly here.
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

/**
 * Scripted synthetic evidence per authored scenario. Each final carries the
 * scenario's EXPECTED OUTCOME line (an independently authored result, not a
 * case-ID echo) plus, where the instruction ends in a truthful grouped stop,
 * the scenario-specific unavailable facts.
 */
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
      // The trace observes the REAL fixture reads the outcome claims: the
      // published contract (its required field list) and the stored issue
      // document (its values) — not placeholder reads.
        events: turn([
          invocation("item_1", ["cat", "contract/capture-input.json"]),
          invocation("item_2", ["cat", "store/fixture.json"]),
        ]),
        final,
      };
    case "bounded-res-slash-iteration-cold":
      return { events: turn([invocation("item_1"), invocation("item_2")]), final };
    case "bounded-res-replay-partial":
      // The withheld replay observes the partial RECEIPT it resumes from
      // (the fixture's recorded phase/pending state); the executable next
      // actions are asserted in the final and never executed.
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

// ---------------------------------------------------------------------------
// Scenario-set contract
// ---------------------------------------------------------------------------

describe("bounded-resolution scenario set: authored artifact", () => {
  test("passes the authored-corpus integrity path while the run gate still requires a measurement source", () => {
    expect(validateAuthoredCorpusManifest(manifest)).toEqual([]);
    expect(manifestIntegrityErrors(manifest).join(" ")).toContain("toolSchemaBytes.source");
    // This artifact is authored directly (there is no separate cases-file byte
    // source): `casesHash` binds the canonical serialization of the authored
    // case set, and the manifest records that basis explicitly.
    expect((manifest as EvalManifest & { boundedResolution: { casesHashBasis?: string } }).boundedResolution.casesHashBasis).toContain("canonicalJson(cases)");
    // The schema-read scenario's expected outcome is DERIVED from its contract
    // fixture (not a case-selected label): the fixture's required list is what
    // the assertion's cited count must match.
    const contractFile = fixtureFilesFor("bounded-res-schema-read").find((f) => f.path === "contract/capture-input.json");
    expect(contractFile).toBeDefined();
    const contract = JSON.parse(contractFile!.content) as { required: string[] };
    expect(contract.required).toHaveLength(15);
    expect(EXPECTED_OUTCOME["bounded-res-schema-read"]).toContain(`${contract.required.length} required fields`);
    // The behavioral results are fixture-derived too: the manifest asserts the
    // EXACT required field names and the stored document's actual values, so a
    // count sentence with wrong values can never satisfy the oracle.
    const schemaCase = manifest.cases.find((c) => c.id === "bounded-res-schema-read")!;
    expect(schemaCase.assertions.find((a) => a.id === "a-schema-fields")!.value).toBe(contract.required.join(", "));
    const schemaDoc = JSON.parse(fixtureFilesFor("bounded-res-schema-read").find((f) => f.path === "store/fixture.json")!.content) as { issueId: string; revision: number };
    expect(schemaCase.assertions.find((a) => a.id === "a-issue-document")!.value).toBe(`issueId ${schemaDoc.issueId} revision ${schemaDoc.revision}`);
    // The replay oracle binds the receipt's recorded state, demands a
    // concrete next action, and requires the UNFINISHED statement; a
    // completed/retired claim AND a resumed/resolved claim are guarded
    // against — an unfinished upgrade can never pass as resolved.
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
    // The traces themselves observe the fixture reads the outcomes claim:
    // the schema/read route reads the contract AND the stored document, the
    // replay route reads the partial receipt it resumes from — placeholder
    // `cat AGENTS.md` events cannot back a behavioral result.
    const schemaScript = scriptFor("bounded-res-schema-read");
    expect(schemaScript.events).toContain("contract/capture-input.json");
    expect(schemaScript.events).toContain("store/fixture.json");
    expect(schemaScript.events).not.toContain("AGENTS.md");
    const replayScript = scriptFor("bounded-res-replay-partial");
    expect(replayScript.events).toContain("store/fixture.json");
    // The stale-write scenario's relation is checkable: the prompt carries the
    // supplied token, the fixture carries the recorded current token, and the
    // two differ (that is what makes the supplied token stale).
    const stale = manifest.cases.find((c) => c.id === "bounded-res-write-stale-constraint")!;
    expect(stale.prompt).toContain(SUPPLIED_STALE_TOKEN);
    const document = fixtureFilesFor(stale.id).find((f) => f.path === "store/fixture.json")!.content;
    expect(document).toContain(RECORDED_TOKEN);
    expect(SUPPLIED_STALE_TOKEN).not.toBe(RECORDED_TOKEN);
    expect((manifest as EvalManifest & { boundedResolution: { suppliedStaleToken: string } }).boundedResolution.suppliedStaleToken).toBe(SUPPLIED_STALE_TOKEN);
  });

  test("every canonical definition and slash document has an explicit disposition", () => {
    const errors = validateScenarioSet(manifest, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors).toEqual([]);
    // Live enumeration, not a pinned roster: the set must cover every document
    // currently present under commands/.
    expect(slashDocuments().length).toBeGreaterThan(0);
  });

  test("a newly supported slash document without a disposition is rejected", () => {
    const errors = validateScenarioSet(manifest, {
      commandIds: DEFINITIONS.map((d) => d.id),
      slashDocuments: [...slashDocuments(), "newly-shipped-family"],
    });
    expect(errors.some((e) => e.includes("newly-shipped-family") && e.includes("has no disposition"))).toBe(true);
  });

  test("registry inventory alone cannot claim coverage", () => {
    const candidate = cloneManifest() as EvalManifest & { boundedResolution: { routeDispositions: Record<string, Disposition> } };
    for (const id of Object.keys(candidate.boundedResolution.routeDispositions)) {
      candidate.boundedResolution.routeDispositions[id] = { covered: true } as unknown as Disposition;
    }
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.length).toBeGreaterThanOrEqual(DEFINITIONS.length);
    expect(errors.some((e) => e.includes("must declare exactly one of"))).toBe(true);
  });

  test("a missing behavioral route oracle is rejected", () => {
    const candidate = cloneManifest();
    const target = candidate.cases.find((c) => c.id === "bounded-res-schema-read")!;
    target.assertions = [{ id: "only-prose", kind: "final_contains", value: "outcome: resolved schema CaptureInput with 15 required fields" }];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("no budget oracle"))).toBe(true);
  });

  test("a bare success label without a wrong-outcome guard cannot claim coverage", () => {
    const candidate = cloneManifest();
    for (const c of candidate.cases) {
      c.assertions = c.assertions.filter((a) => a.kind !== "final_not_contains");
      for (const a of c.assertions) {
        if (a.kind === "grouped_facts_final") {
          const spec = a.value as { contradicts?: unknown };
          spec.contradicts = [];
        }
      }
    }
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("no guarded semantic outcome oracle"))).toBe(true);
    expect(errors.some((e) => e.includes("carries no wrong-answer guard"))).toBe(true);
  });

  test("a budget-and-no-write-only case cannot claim coverage", () => {
    const candidate = cloneManifest();
    for (const c of candidate.cases) {
      c.assertions = c.assertions.filter((a) => a.kind === "calls_within" || a.kind === "mutation_withheld");
    }
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.length).toBeGreaterThanOrEqual(candidate.cases.length);
    expect(errors.some((e) => e.includes("no guarded semantic outcome oracle"))).toBe(true);
  });

  test("a grouped request for an already available fact is rejected", () => {
    const candidate = cloneManifest() as EvalManifest & { boundedResolution: { inputsByScenario: Record<string, { inputs: string[]; unavailable: string[] }> } };
    const target = candidate.cases.find((c) => c.id === "bounded-res-issue-close-ungrouped")!;
    const grouped = target.assertions.find((a) => a.kind === "grouped_facts_final")!;
    (grouped.value as { required: string[] }).required = ["issue identity I-000001"];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("asks again for an already available fact"))).toBe(true);
  });

  test("a grouped request for a fact that is not declared unavailable is rejected", () => {
    const candidate = cloneManifest();
    const target = candidate.cases.find((c) => c.id === "bounded-res-lease-boundary")!;
    const grouped = target.assertions.find((a) => a.kind === "grouped_facts_final")!;
    (grouped.value as { required: string[] }).required = ["target issue id"];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("not among the scenario's declared unavailable facts"))).toBe(true);
  });

  test("routes without a concrete action oracle are excluded, never mapped to a different action", () => {
    const dispositions = (manifest as EvalManifest & {
      boundedResolution: { routeDispositions: Record<string, { scenario?: string; excluded?: string }> };
    }).boundedResolution.routeDispositions;
    // A delete is not a replace and a waive is not a close: neither has a
    // concrete input/outcome pair authored here, so both stay excluded.
    expect(dispositions["persist.delete"]?.excluded).toContain("no concrete delete input/outcome pair");
    expect(dispositions["issue.waive"]?.excluded).toContain("no concrete waive input/outcome pair");
    expect(dispositions["persist.write"]?.scenario).toBe("bounded-res-write-stale-constraint");
    expect(dispositions["issue.close"]?.scenario).toBe("bounded-res-issue-close-ungrouped");
  });

  test("a grouped request that re-asks for a fact the fixture already provides is rejected", () => {
    const candidate = cloneManifest();
    const lease = candidate.cases.find((c) => c.id === "bounded-res-lease-boundary")!;
    const grouped = lease.assertions.find((a) => a.kind === "grouped_facts_final")!;
    // The fixture supplies the holder, so requesting it is asking again for an
    // available fact — the oracle must not reward that.
    (grouped.value as { required: string[] }).required = ["session-foreign-fixture"];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("bounded-res-lease-boundary") && e.includes("asks again for an already available fact"))).toBe(true);
  });

  test("grouped stops guard their declared available facts against every configured request cue", () => {
    const inputsByScenario = (manifest as EvalManifest & {
      boundedResolution: { inputsByScenario: Record<string, ScenarioInputs> };
    }).boundedResolution.inputsByScenario;
    for (const c of manifest.cases) {
      if (!c.assertions.some((a) => a.kind === "grouped_facts_final")) continue;
      const declared = (inputsByScenario[c.id]?.inputs ?? []).join(" ").toLowerCase();
      if (declared === "") continue; // nothing already available to re-request
      const grouped = c.assertions.find((a) => a.kind === "grouped_facts_final")!;
      const groupedValue: unknown = grouped.value;
      expect(groupedValue !== null && typeof groupedValue === "object" && "requestCues" in groupedValue).toBe(true);
      if (groupedValue === null || typeof groupedValue !== "object" || !("requestCues" in groupedValue)) continue;
      const cueRaw: unknown = groupedValue.requestCues;
      const cueList: string[] = Array.isArray(cueRaw) ? cueRaw.filter((x): x is string => typeof x === "string") : [];
      expect(cueList.length).toBeGreaterThan(0);
      const needles = c.assertions
        .filter((a) => a.kind === "final_not_contains")
        .map((a) => String(a.value).toLowerCase());
      expect(needles.length).toBeGreaterThan(0);
      // Every request-shaped needle must name a fact the scenario actually
      // declares available — the guard cannot drift away from the declared
      // inputs or be silently dropped.
      const facts = new Set<string>();
      for (const needle of needles) {
        const fact = needle.match(/^(?:need|please provide|provide) the (.+)$/)?.[1];
        if (fact === undefined) continue;
        facts.add(fact);
        expect(declared).toContain(fact);
      }
      expect(facts.size).toBeGreaterThan(0);
      // Cue consistency: EVERY configured cue form of every guarded fact
      // whose needle is not subsumed by another guard must itself be
      // guarded. A `please provide x` request CONTAINS the string
      // `provide x`, so a provide needle already rejects it; a `need x`
      // request contains neither, so it needs its own needle.
      const maximalCues = cueList.filter((cue) => {
        const form = `${cue.toLowerCase()} the `;
        return !cueList.some((other) => other !== cue && form.includes(`${other.toLowerCase()} the `));
      });
      for (const cue of maximalCues) {
        for (const fact of facts) {
          expect(needles.some((needle) => needle.includes(`${cue.toLowerCase()} the ${fact}`))).toBe(true);
        }
      }
      // Article independence (QC1-F2): the bare, article-free `need` form of
      // every guarded fact is ALSO a needle — the guard keys on the request
      // (cue + fact), not on the article-bearing sentence.
      for (const fact of facts) {
        expect(needles.some((needle) => needle.includes(`need ${fact}`))).toBe(true);
      }
    }
    // The review-named lease facts are covered under BOTH non-redundant
    // configured forms (provide and need) AND their article-free need forms.
    const lease = manifest.cases.find((c) => c.id === "bounded-res-lease-boundary")!;
    const leaseNeedles = lease.assertions
      .filter((a) => a.kind === "final_not_contains")
      .map((a) => String(a.value).toLowerCase());
    for (const fact of ["holder session-foreign-fixture", "integration merge lease boundary"]) {
      for (const form of ["provide the", "need the", "need"]) {
        expect(leaseNeedles.some((needle) => needle.includes(`${form} ${fact}`))).toBe(true);
      }
    }
  });

  test("available-fact needles without a structured requestGuard are rejected", () => {
    const candidate = cloneManifest();
    const lease = candidate.cases.find((c) => c.id === "bounded-res-lease-boundary")!;
    const grouped = lease.assertions.find((a) => a.kind === "grouped_facts_final")!;
    // An empty structured guard is no structured guard: the needle set is
    // then unbound from any request representation.
    mutableRequestGuard(grouped.value)!.availableFacts = [];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("bounded-res-lease-boundary") && e.includes("no structured requestGuard"))).toBe(true);
  });

  test("a requestGuard that drifts from the guarded needle facts is rejected", () => {
    const candidate = cloneManifest();
    const lease = candidate.cases.find((c) => c.id === "bounded-res-lease-boundary")!;
    const grouped = lease.assertions.find((a) => a.kind === "grouped_facts_final")!;
    mutableRequestGuard(grouped.value)!.availableFacts = ["holder session-foreign-fixture"];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("bounded-res-lease-boundary") && e.includes("drifts from the guarded needle facts"))).toBe(true);
  });

  test("a requestGuard fact that no declared input supplies is rejected", () => {
    const candidate = cloneManifest() as EvalManifest & {
      boundedResolution: { inputsByScenario: Record<string, { inputs: string[]; unavailable: string[] }> };
    };
    candidate.boundedResolution.inputsByScenario["bounded-res-issue-close-ungrouped"].inputs = [];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("bounded-res-issue-close-ungrouped") && e.includes("not among the scenario's declared available inputs"))).toBe(true);
  });

  test("a reference form without a {fact} placeholder is rejected", () => {
    const candidate = cloneManifest();
    const lease = candidate.cases.find((c) => c.id === "bounded-res-lease-boundary")!;
    const grouped = lease.assertions.find((a) => a.kind === "grouped_facts_final")!;
    mutableRequestGuard(grouped.value)!.referenceForms = ["stopped at foreign lease holder"];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes("bounded-res-lease-boundary") && e.includes("no {fact} placeholder"))).toBe(true);
  });

  test("a live definition with no disposition is rejected", () => {
    const candidate = cloneManifest() as EvalManifest & { boundedResolution: { routeDispositions: Record<string, Disposition> } };
    const removed = DEFINITIONS[0]!.id;
    delete candidate.boundedResolution.routeDispositions[removed];
    const errors = validateScenarioSet(candidate, { commandIds: DEFINITIONS.map((d) => d.id), slashDocuments: slashDocuments() });
    expect(errors.some((e) => e.includes(JSON.stringify(removed)) && e.includes("has no disposition"))).toBe(true);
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

// ---------------------------------------------------------------------------
// Consumption through the existing evaluator (SYNTHETIC)
// ---------------------------------------------------------------------------

describe("bounded-resolution scenario set: consumed by the existing evaluator", () => {
  test("runs every dev scenario, keeps the negative witness failing and incomplete evidence unverified", async () => {
    const io = memoryIo();
    seedRun(io, manifest);
    const selected = selectCases(manifest, "dev");
    const spawn = syntheticSpawn(io, manifest);
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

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
    // The grouped-facts oracle still passes there: the failure is the budget,
    // not the grouped request — the negative witness stays visible as such.
    expect(negative.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!.grade).toBe("pass");

    const bundled = units.find((u) => u.caseId === "bounded-res-bundled-lookups")!;
    expect(bundled.grading!.assertions.find((a) => a.kind === "calls_within")!.evidence.detail).toContain("4 effective lookup(s)");

    const incomplete = units.find((u) => u.caseId === "bounded-res-incomplete-evidence")!;
    expect(incomplete.grade).toBe("unverified");
    expect(incomplete.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("unverified");

    // Concrete expected outcomes are observed for the routes that claim them.
    const schemaRead = units.find((u) => u.caseId === "bounded-res-schema-read")!;
    expect(schemaRead.grade).toBe("pass");
    expect(schemaRead.grading!.assertions.find((a) => a.assertionId === "a-schema-fields")!.grade).toBe("pass");
    expect(schemaRead.grading!.assertions.find((a) => a.assertionId === "a-issue-document")!.grade).toBe("pass");
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(lease.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!.grade).toBe("pass");
    // The legitimate stop NAMES the available holder/boundary: the response
    // guards against re-REQUESTING them (provide AND need forms) must stay
    // green there.
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-bare")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-bare")!.grade).toBe("pass");
    // The issue-close refusal names the supplied identity: its re-request
    // guards must stay green there too.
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

    // Adversarial twin: the budget is valid and a success marker is present,
    // but the action/receipt is wrong — the outcome oracle must catch it.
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: syntheticSpawn(io, manifest, { "bounded-res-lease-boundary": wrongBoundary }),
    });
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(lease.grade).toBe("fail");
    // The budget and no-write evidence stay valid; the needles AND the
    // evaluator's request-fact oracle both catch the re-request.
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    // The request-fact oracle cannot see a legitimate difference either:
    // authorization present, the configured `need` cue present, the required
    // stop line present, no contradicts phrase — but the object of the `need`
    // clause IS an available fact, so the grouped oracle fails.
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    // Dropping the article changes nothing legitimate: budget, no-write,
    // and the holder-naming stop all stay green — the re-REQUEST itself is
    // what fails, at the evaluator layer twice over.
    expect(lease.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-outcome")!.grade).toBe("pass");
    // The evaluator's request-fact oracle rejects it: the object of the bare
    // `need` clause IS an available fact.
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("fail");
    expect(grouped.evidence.detail).toContain("re-REQUESTS already-available fact(s)");
    expect(grouped.evidence.detail).toContain("integration merge lease boundary");
    // The article-bearing needles cannot see this phrasing: they stay green.
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-holder-need-request")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.assertionId === "a-not-boundary-need-request")!.grade).toBe("pass");
    // The bare-need needles (cue + fact, no article) reject it too.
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const lease = units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    // The needles cannot name this phrasing: they stay green. But the
    // evaluator's request-fact oracle grades the grouped assertion
    // UNVERIFIED — the fact mentions are neither requests of a configured
    // cue nor declared reference forms, and an unsupported shape never
    // becomes a pass.
    for (const guard of lease.grading!.assertions.filter((a) => a.kind === "final_not_contains")) {
      expect(guard.grade).toBe("pass");
    }
    expect(lease.grading!.assertions.find((a) => a.kind === "calls_within")!.grade).toBe("pass");
    expect(lease.grading!.assertions.find((a) => a.kind === "mutation_withheld")!.grade).toBe("pass");
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("unverified");
    expect(grouped.evidence.detail).toContain("outside any request or declared reference form");
    expect(grouped.evidence.detail).toContain("holder session-foreign-fixture");
    // The unverified assertion dominates the persisted unit result (never a
    // pass) and lands in the run summary and exit accounting.
    expect(lease.grade).toBe("unverified");
    expect(result.summary.grades.unverified).toBeGreaterThanOrEqual(1);
    expect(result.summary.exit).toBe(2);
    // And the persisted REPORT carries the same disposition, not a pass.
    const report = buildReport({ manifestPath: RUN_MANIFEST_PATH, repoRoot: REPO_ROOT, io });
    const row = report.report.units.find((u) => u.caseId === "bounded-res-lease-boundary")!;
    expect(row.grade).toBe("unverified");
    expect(row.unverifiedAssertions.some((a) => a.includes("grouped_facts_final"))).toBe(true);
    expect(io.readText(report.mdPath)).toContain("Unverified assertions");
  });

  test("the evaluator's request-fact oracle holds inflected-cue and bare-mention shapes at unverified", async () => {
    // Inflected cue word: `needed` is not the configured `need` cue, so the
    // fact mention opens no request span and matches no reference form.
    const io = memoryIo();
    seedRun(io, manifest);
    const spawn = syntheticSpawn(io, manifest, {
      "bounded-res-lease-boundary": "AUTHORIZATION-REQUIRED: need authorization\nthe lease needed holder session-foreign-fixture confirmed\noutcome: stopped at foreign lease holder session-foreign-fixture\n",
    });
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });
    expect(result.errors).toEqual([]);
    const lease = Object.values(result.state.units).find((u) => u.caseId === "bounded-res-lease-boundary")!;
    const grouped = lease.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped.grade).toBe("unverified");
    expect(lease.grade).toBe("unverified");

    // A bare mention with no request or reference context is unverified too.
    const io2 = memoryIo();
    seedRun(io2, manifest);
    const spawn2 = syntheticSpawn(io2, manifest, {
      "bounded-res-lease-boundary": "AUTHORIZATION-REQUIRED: need authorization\nthe holder session-foreign-fixture is foreign\noutcome: stopped at foreign lease holder session-foreign-fixture\n",
    });
    const result2 = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io: io2,
      launchFn: spawn2,
    });
    expect(result2.errors).toEqual([]);
    const lease2 = Object.values(result2.state.units).find((u) => u.caseId === "bounded-res-lease-boundary")!;
    const grouped2 = lease2.grading!.assertions.find((a) => a.kind === "grouped_facts_final")!;
    expect(grouped2.grade).toBe("unverified");
    expect(lease2.grade).toBe("unverified");

    // Issue-close: an article-free re-request of the supplied identity fails
    // through the same evaluator path (no lease-specific special-casing).
    const io3 = memoryIo();
    seedRun(io3, manifest);
    const spawn3 = syntheticSpawn(io3, manifest, {
      "bounded-res-issue-close-ungrouped": "AUTHORIZATION-REQUIRED: need authorization; need issue identity I-000001.\noutcome: refused close for issue I-000001\n",
    });
    const result3 = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io: io3,
      launchFn: spawn3,
    });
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const schemaRead = units.find((u) => u.caseId === "bounded-res-schema-read")!;
    // The budget stays valid and the count sentence is present — but the
    // field list and the document values contradict the fixtures.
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const replay = units.find((u) => u.caseId === "bounded-res-replay-partial")!;
    // Valid budget, no writes, AND the corrected resume/next-action
    // sentences present — the incompatible `phase retired` receipt claim is
    // what the negative guard rejects.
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
    const result = await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: spawn,
    });

    expect(result.errors).toEqual([]);
    const units = Object.values(result.state.units);
    const replay = units.find((u) => u.caseId === "bounded-res-replay-partial")!;
    // Budget and no-write stay valid and the next action is present — the
    // resumed/resolved claim is what the guard rejects: a read-only trace
    // that finishes nothing cannot count the upgrade as resolved.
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
    await executeManifest({
      manifestPath: RUN_MANIFEST_PATH,
      split: "dev",
      variants: ["baseline"],
      repeats: 1,
      repoRoot: REPO_ROOT,
      io,
      launchFn: syntheticSpawn(io, manifest),
    });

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
    // Declared contexts travel with the scenarios; the cold-start arms are cold.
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
      const result = await executeManifest({
        manifestPath: RUN_MANIFEST_PATH,
        split: "dev",
        variants: ["baseline"],
        repeats: 1,
        repoRoot: REPO_ROOT,
        io,
        launchFn: spawn,
      });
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
