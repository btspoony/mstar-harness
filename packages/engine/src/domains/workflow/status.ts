/** see skills/mstar-artifacts/SKILL.md
 * Engine status module — status.json schema validation, residual severity
 * normalization, residual lifecycle (open → archived), and the root-file
 * v2 writers.
 *
 * `findingsCleanupGate`
 * moved to `project.ts` (it operates on the issue-store findings authority) —
 * this module no longer imports `./project.js`, breaking the former
 * `status.ts ↔ project.ts` module cycle. Public names remain exported via
 * the package index (`index.ts`).
 *
 * Spec sources (each export cites the skill/reference section it enforces):
 * - status.json schema + required fields + root-only `residual_findings`:
 * `mstar-artifacts/references/status-and-residuals.md` § General constraints
 * + `mstar-project-governance/references/migration-source-shapes.md` § "v2 root
 * `status.json`" and § "`workflows/<id>/snapshot.json`" (the retired root and
 * row shapes this validator still recognizes) + § "Plan-key compatibility"
 * (read: accept `id` or `plan_id`; write: one canonical key, prefer `id`).
 * - Severity enum + legacy `"warning"` → `low`: § "Residual findings:
 * `severity` (SSOT, machine field)" — allowed values
 * `critical|high|medium|low|nit`; `warning` is legacy and read/rolled up as
 * `low`, not an allowed new severity (legacy read mapping →
 * `migration-source-shapes.md` § "Document validation and severity history").
 * `null`/`""` → `medium` (rollup normalization).
 * - Residual required fields + lifecycle + archive shape:
 * `migration-source-shapes.md` § "`projects/<id>/residuals.json` register"
 * (entry fields) + § "Document validation and severity history" (the nine
 * required fields) + § "In-place closure shape of migrated records"
 * (`lifecycle` close values plus the in-place close/empty-key rules that
 * replaced the retired `archived/residuals/<plan-id>.json` transport).
 * - v2 root + migration detection: v1-shaped documents — root `plans[]` OR
 * root `residual_findings` (v1-disguise hole) — fail
 * closed with `status.migration-required` even when `version: 2`
 * (`migration-source-shapes.md` § "v2 root `status.json`" is the retired v2
 * root shape).
 * - Findings rollups: the register-walking `techDebtRollup` is deleted
 * (plan QC fix wave FW-5 — the register authority is retired); the CLI
 * `mstar status tech-debt` computes from the issue store (`readIssueRollup`).
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { readJson, type GateResult, type Severity, type ValidationResult } from "../../kernel/core.js";
import { resolveIterationDir } from "../../kernel/path.js";
import { isPlainObject } from "../../kernel/coordination-primitives.js";
import { extractFrontmatterAndBody, parseDocumentFrontmatterEntries } from "../../kernel/document-frontmatter.js";
import {
  WORKFLOW_SNAPSHOT_FILE,
  WORKFLOW_TERMINAL_STATUSES,
  isOpenResidual,
  normalizeSeverity,
  parseEnforcementFlagFromFrontmatter,
  rowPlanId,
  rowPlanIds,
  validatePlanRow,
  validateResidual,
  validateWorkflowEntry,
  type EnforcementFlag,
  type PlanRow,
  type ResidualEntry,
  type StatusDoc,
  type StatusV2Doc,
  type WorkflowEntry,
} from "../../kernel/contracts.js";
import { loadMstarc } from "../../kernel/mstarc.js";

export {
  isOpenResidual,
  normalizeSeverity,
  rowPlanId,
  rowPlanIds,
  validatePlanRow,
  validateResidual,
  validateWorkflowEntry,
  type PlanRow,
  type ResidualEntry,
  type StatusDoc,
  type StatusV2Doc,
  type WorkflowEntry,
};

// see packages/engine/src/kernel/contracts.ts — StatusDoc/StatusV2Doc/WorkflowEntry/ResidualEntry/PlanRow/rowPlanIds/normalizeSeverity/isOpenResidual/validatePlanRow/validateResidual/validateWorkflowEntry live in kernel/contracts.ts
export { STATUS_V2_PAYLOAD_SCHEMA } from "../../kernel/coordination-primitives.js";

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate a v2 status.json document ( — hard cutover). Accepts a
 * parsed document or a file path (malformed JSON yields a
 * `status.invalid-json` violation, never a throw). v1 or unknown-version
 * inputs — including v1-shaped documents carrying a root `plans[]` — fail
 * closed with an explicit `status.migration-required` violation carrying the
 * supported fresh-store recovery; there is no v1 read path anymore (v1
 * `validateStatus` was deleted in the same task).
 *
 * Required: `version: 2`, `updated_at` (YYYY-MM-DD, same convention as the
 * v1 root), `workflows[]` of active entries (each validated by
 * `validateWorkflowEntry`, duplicate ids rejected).
 *
 * Removal-at-terminal invariant: when a harness dir is known (path input, or
 * `opts.harnessDir` for doc input), every listed entry's snapshot at
 * `{HARNESS_DIR}/<dir>/snapshot.json` must exist and be non-terminal — the
 * root holds active lifecycles only, and terminal writers unregister AFTER
 * the snapshot write. The snapshot must also PHYSICALLY live under the
 * harness: a symlinked `workflows/<id>/` (or snapshot file) resolving
 * outside the harness dir is rejected fail-closed . Doc
 * input without a harness dir is structure-only.
 */
export function validateStatusV2(
  docOrPath: StatusV2Doc | string,
  opts: { harnessDir?: string } = {},
): GateResult {
  let doc: unknown;
  let harnessDir: string | undefined = opts.harnessDir;
  if (typeof docOrPath === "string") {
    try {
      doc = readJson(docOrPath);
      harnessDir = dirname(resolve(docOrPath));
    } catch (error) {
      return {
        ok: false,
        violations: [violation("high", "status.invalid-json", (error as Error).message)],
      };
    }
  } else {
    doc = docOrPath;
  }

  if (!isPlainObject(doc)) {
    return { ok: false, violations: [violation("high", "status.invalid-doc", "status document must be an object")] };
  }
  const harnessArg = harnessDir === undefined ? "<control-root>" : `'${harnessDir.replace(/'/g, "'\\''")}'`;
  const discardLegacy = `mstar store init --discard-legacy --harness ${harnessArg}`;
  const registerLadder =
    `the supported pre-upgrade bridge in docs/migration-6.0.md (run \`mstar store migrate\` on the preceding ` +
    `supported release, then \`mstar store migrate --harness ${harnessArg} --apply --manifest <path>\` and ` +
    `\`mstar store activate --harness ${harnessArg} --manifest <path> --operator <name>\`), `;


 // see skills/mstar-artifacts/SKILL.md - Hard cutover (): a root file with `version !== 2` is the
 // migration-detection input — fail closed, never a silent pass or a dual
 // read. v1-shaped documents (root `plans[]`) are rejected the same way
 // even when the version field is missing or already says 2.
  if (doc.version !== 2) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "status.migration-required",
          `status.json schema version 2 required \u2014 got ${JSON.stringify(doc.version)} (v1 or unknown version); retire execution-only history directly with \`${discardLegacy}\` (it publishes a fresh collaboration lane); inputs that also hold a project register or an iterations README are collaboration-bearing and need the reviewed register migration first: ` + registerLadder + `, then \`${discardLegacy}\``,
          `run ` + registerLadder + `then \`${discardLegacy}\` when a project register or an iterations README is present; execution-only history is retired directly by \`${discardLegacy}\` and needs no migration`,
        ),
      ],
    };
  }
  if (Array.isArray(doc.plans)) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "status.migration-required",
          `v1-shaped status.json (root plans[]) is not a v2 document \u2014 retire execution-only history directly with \`${discardLegacy}\` (it publishes a fresh collaboration lane); inputs that also hold a project register or an iterations README are collaboration-bearing and need the reviewed register migration first: ` + registerLadder + `, then \`${discardLegacy}\``,
          `run ` + registerLadder + `then \`${discardLegacy}\` when a project register or an iterations README is present; execution-only history is retired directly by \`${discardLegacy}\` and needs no migration`,
        ),
      ],
    };
  }
 // see skills/mstar-artifacts/SKILL.md - the v1-disguise check covers `plans[]` AND the other v1
 // root surface — `residual_findings` (keyed by plan id, arrays of
 // entries). A `version: 2` doc carrying it is stale v1 data masquerading
 // as migrated (the v2 root holds `workflows[]` only); presence of the key
 // at all — even `{}` — is v1-shaped (v1 init template), so fail closed.
  if (doc.residual_findings !== undefined) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "status.migration-required",
          `v1-shaped status.json (root residual_findings) is not a v2 document \u2014 retire execution-only history directly with \`${discardLegacy}\` (it publishes a fresh collaboration lane); inputs that also hold a project register or an iterations README are collaboration-bearing and need the reviewed register migration first: ` + registerLadder + `, then \`${discardLegacy}\``,
          `run ` + registerLadder + `then \`${discardLegacy}\` when a project register or an iterations README is present; execution-only history is retired directly by \`${discardLegacy}\` and needs no migration`,
        ),
      ],
    };
  }

  const violations: ValidationResult[] = [];

  if (doc.updated_at === undefined) {
    violations.push(violation("high", "status.missing-updated-at", "missing required field: updated_at"));
  } else if (typeof doc.updated_at !== "string" || !DATE_RE.test(doc.updated_at)) {
    violations.push(violation("medium", "status.invalid-updated-at", "updated_at must be YYYY-MM-DD"));
  }

  if (doc.workflows === undefined) {
    violations.push(violation("high", "status.missing-workflows", "missing required field: workflows"));
  } else if (!Array.isArray(doc.workflows)) {
    violations.push(violation("high", "status.invalid-workflows", "workflows must be an array"));
  } else {
    const seen = new Set<string>();
    for (const entry of doc.workflows) {
      violations.push(...validateWorkflowEntry(entry).violations);
      if (isPlainObject(entry) && typeof entry.id === "string") {
        if (seen.has(entry.id)) {
          violations.push(
            violation("medium", "status.workflow.duplicate-id", `duplicate workflow id in workflows[]: ${JSON.stringify(entry.id)}`),
          );
        }
        seen.add(entry.id);
      }
    }
  }

 // see skills/mstar-artifacts/SKILL.md - Removal-at-terminal invariant (): the list holds active
 // lifecycles only — no listed id may resolve to a terminal or missing
 // snapshot. Skipped when no harness dir is known (structure-only input).
  if (harnessDir !== undefined && Array.isArray(doc.workflows)) {
 // see skills/mstar-artifacts/SKILL.md - Symlink hardening — the invariant must
 // read a snapshot that PHYSICALLY lives under the harness. The lexical
 // path is harness-relative, but a symlinked `workflows/<id>/` (or
 // snapshot file) can point outside; `realpathSync` resolves the chain
 // and the resolved path must stay under the resolved harness root.
 // Resolving the harness root once also normalizes the comparison when
 // the harness dir itself is reached through a symlink (e.g. /tmp).
    let realHarnessDir: string | null = null;
    try {
      realHarnessDir = realpathSync(harnessDir);
    } catch {
 // see skills/mstar-artifacts/SKILL.md - Harness dir missing — every snapshot check below reports missing;
 // the physical-location check is moot.
    }
    for (const entry of doc.workflows) {
      if (!isPlainObject(entry) || typeof entry.dir !== "string") continue;
      const relSnapshot = join(entry.dir, WORKFLOW_SNAPSHOT_FILE);
      const snapshotPath = join(harnessDir, relSnapshot);
      const label = typeof entry.id === "string" ? entry.id : relSnapshot;
 // see skills/mstar-artifacts/SKILL.md - realpathSync doubles as the existence probe (a missing file or a
 // dangling symlink throws) and the physical-location probe.
      let physical: string;
      try {
        physical = realpathSync(snapshotPath);
      } catch {
        violations.push(
          violation(
            "high",
            "status.workflow.snapshot-missing",
            `workflows[] lists ${JSON.stringify(label)} but its snapshot does not exist at ${JSON.stringify(relSnapshot)} \u2014 the root holds active lifecycles only; unregister the id when its snapshot is removed`,
          ),
        );
        continue;
      }
      if (realHarnessDir !== null && physical !== realHarnessDir && !physical.startsWith(`${realHarnessDir}${sep}`)) {
        violations.push(
          violation(
            "high",
            "status.workflow.snapshot-outside-harness",
            `workflows[] lists ${JSON.stringify(label)} but its snapshot resolves outside the harness dir (${JSON.stringify(physical)}) \u2014 symlinked snapshot paths are rejected; the snapshot must physically live under ${JSON.stringify(harnessDir)}`,
          ),
        );
        continue;
      }
      let snapshot: Record<string, unknown>;
      try {
        snapshot = readJson(snapshotPath);
      } catch (error) {
        violations.push(
          violation(
            "high",
            "status.workflow.snapshot-invalid",
            `snapshot at ${JSON.stringify(relSnapshot)} is not valid JSON: ${(error as Error).message}`,
          ),
        );
        continue;
      }
      if (typeof snapshot.status === "string" && (WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(snapshot.status)) {
        violations.push(
          violation(
            "high",
            "status.workflow.terminal-listed",
            `workflows[] lists ${JSON.stringify(label)} whose snapshot status is terminal (${snapshot.status}) \u2014 removal-at-terminal: terminal writers unregister AFTER the snapshot write`,
          ),
        );
      }
 // see skills/mstar-artifacts/SKILL.md - the root entry denormalizes `type`/`started_at` from
 // the snapshot — cross-check them when the harness dir is known so a
 // stale root copy cannot drift silently from its snapshot.
      if (typeof entry.type === "string" && typeof snapshot.type === "string" && entry.type !== snapshot.type) {
        violations.push(
          violation(
            "medium",
            "status.workflow.mismatched-type",
            `workflows[] entry ${JSON.stringify(label)} type ${JSON.stringify(entry.type)} does not match its snapshot type ${JSON.stringify(snapshot.type)} \u2014 the root entry mirrors the snapshot; align them`,
          ),
        );
      }
      if (typeof entry.started_at === "string" && typeof snapshot.started_at === "string" && entry.started_at !== snapshot.started_at) {
        violations.push(
          violation(
            "medium",
            "status.workflow.mismatched-started-at",
            `workflows[] entry ${JSON.stringify(label)} started_at ${JSON.stringify(entry.started_at)} does not match its snapshot started_at ${JSON.stringify(snapshot.started_at)} \u2014 workflow ${JSON.stringify(label)} collided with another writer (e.g. a concurrent/re-run \`mstar plan run --plan-file <absolute-plan.md>\` with the same workflow id rewrote the snapshot); the root entry mirrors the snapshot \u2014 align them or remove the colliding workflow`,
          ),
        );
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

/**
 * Relocated v2 root validator ( — hard cutover, no dual path):
 * the v1 `validateStatus` implementation was deleted in the same task that
 * introduced the v2 surface; the public export name survives so external
 * consumers (CLI, host hooks) keep compiling and now reject v1 input.
 */
export const validateStatus = validateStatusV2;

/**
 * Resolve the repo-level hard-enforcement flag from the iteration compass
 * (roadmap §8.5 C4/D2): `{ITERATION_DIR}/<id>/delivery-compass.md` files are
 * scanned; only compasses still steering the repo count — frontmatter
 * `status: active` or `status: locked` — and the FIRST such compass whose
 * frontmatter declares `enforcement: hard` hardens the gate in this repo.
 * A COMPLETED (or status-less/archived) iteration's compass NEVER hardens:
 * D2 rollback = unset the flag in the ACTIVE compass, and that must work
 * while older completed compasses still declare hard. * A counting compass declaring a non-hard value, or no compass at all,
 * leaves the flag unset (`source: none`) — hard gates are never the default
 * and the flag is inert when the engine is absent. Frontmatter is
 * `---`-fenced; hard declarations in the compass BODY do not count (the
 * frontmatter is the schema surface — see iteration.compassSchema).
 */
export function resolveCompassEnforcement(harnessDir: string): EnforcementFlag {
  const iterationsDir = resolveIterationDir(harnessDir);
  if (!existsSync(iterationsDir)) return { hard: false, source: "none" };
  let entries;
  try {
    entries = readdirSync(iterationsDir, { withFileTypes: true });
  } catch {
    return { hard: false, source: "none" };
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const compassPath = join(iterationsDir, entry.name, "delivery-compass.md");
    if (!existsSync(compassPath)) continue;
    let content: string;
    try {
      content = readFileSync(compassPath, "utf8");
    } catch {
      continue;
    }
    // Front matter only, read by the shared parser: the fence boundary comes
    // from the one extractor and both declarations from the one reader, so a
    // YAML comment or a quoted value never hides them.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const extraction = extractFrontmatterAndBody(content);
    if (!extraction.fenced) continue;
    let status: unknown;
    try {
      status = parseDocumentFrontmatterEntries(extraction.frontmatter, compassPath, "flat").get("status")?.value;
    } catch {
      // A front matter line outside the accepted subset steers nothing
      // (fail-soft: the compass is unreadable, not silently non-hard).
      // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
      continue;
    }
    // Sticky-hard guard : only `status: active` /
    // `status: locked` compasses count toward hardening. Completed and
    // status-less compasses are skipped — fail-soft (an archive must never
    // keep the repo hardened).
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    if (status !== "active" && status !== "locked") continue;
    const flag = parseEnforcementFlagFromFrontmatter(extraction.frontmatter, "flat");
    if (flag.hard) return flag;
  }
  return { hard: false, source: "none" };
}

/**
 * Resolve the repo-declared hard-enforcement flag from `.mstarc`
 * `[config] enforcement` (plan-conventions § `.mstarc` 格式): the nearest
 * config at the harness dir or its parent (the repo root) wins —
 * `hard` → hard, `soft` → soft, absent/invalid value → `none`. Same
 * discovery scope as the sub-directory keys; a config above the repo
 * root is never adopted.
 */
export function resolveMstarcEnforcement(harnessDir: string): EnforcementFlag {
  const dir = resolve(harnessDir);
  const rc = loadMstarc(dir, dirname(dir));
  const value = rc?.config.enforcement;
  if (value === "hard") return { hard: true, source: "mstarc" };
  if (value === "soft") return { hard: false, source: "mstarc" };
  return { hard: false, source: "none" };
}

/**
 * Repo-level hard-enforcement flag: `.mstarc` `[config] enforcement` wins,
 * else the iteration compass frontmatter (`resolveCompassEnforcement`),
 * else warn-only. Hosts compose this BELOW their explicit Config override
 * and the per-dispatch Assignment flag (precedence: Config > Assignment
 * flag > repo `.mstarc` > compass > warn-only) — `.mstarc` `soft` is a
 * local rollback against a hard compass, `.mstarc` `hard` hardens
 * flag-less dispatches and gates.
 */
export function resolveRepoEnforcement(harnessDir: string): EnforcementFlag {
  const rc = resolveMstarcEnforcement(harnessDir);
  if (rc.source !== "none") return rc;
  return resolveCompassEnforcement(harnessDir);
}
