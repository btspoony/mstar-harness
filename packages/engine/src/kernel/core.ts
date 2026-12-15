import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Severity levels used across harness validation results.
 *
 * Machine SSOT — `mstar-artifacts/references/status-and-residuals.md`
 * § "Residual findings: `severity` (SSOT, machine field)" defines the same
 * five lowercase-English values; `warning` / `Major` / any other value are
 * forbidden in JSON severity fields.
 */
export type Severity = "critical" | "high" | "medium" | "low" | "nit";

/**
 * Total order, heavy → light (spec: status-and-residuals.md § severity):
 * `critical` > `high` > `medium` > `low` > `nit`; `nit` is informational.
 */
export const SEVERITY_ORDER: readonly Severity[] = ["critical", "high", "medium", "low", "nit"];

/**
 * Result of one harness validation check.
 *
 * Shape per roadmap §8.5 C4:
 * `{ ok: boolean, severity, code, message, fix? }`. v1 enforcement is
 * non-blocking: callers (CLI output readers, host hooks) surface it as a
 * warning, never a hard stop.
 */
export type ValidationResult = {
  ok: boolean;
  severity: Severity;
  code: string;
  message: string;
  fix?: string;
  missing?: readonly string[];
  /**
   * see packages/engine/src/domains/lint/lint.ts `lintSpecsTree` — the document a tree
   * finding is about, tree-relative, or `README.md` for an index-level one. A
   * single-document check leaves it unset because its caller names the file.
   */
  file?: string;
  /**
   * see packages/engine/src/domains/workflow/dispatch.ts — backward-compat alias codes for the
   * same violation, emitted by the engine's single parser (e.g. the Slice-2
   * `assignment.presence.*` namespace kept as aliases on the three core
   * Assignment field violations — see `dispatch.requireField`). Consumers keyed
   * off either namespace see exactly ONE violation per missing field.
   */
  aliases?: readonly string[];
  /**
   * see packages/commands/src/families/validation.ts `Violation` — 1-based line
   * of a line-level finding; a whole-document or tree-level finding carries none,
   * and a caller never invents one.
   */
  line?: number;
  /**
   * Terminal refusal flag: when `true`, this result is a veto independent of
   * enforcement — there is no verified input to evaluate, so a caller that
   * can refuse an action MUST refuse without consulting `applyEnforcement`
   * or any hard/soft setting. Emitted by `readAssignmentSource` for its
   * source-resolution refusals.
   * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
   */
  terminal?: boolean;
  /**
   * see packages/engine/src/domains/workflow/coordination.ts (verifyDeliveryEvidence) -
   * `PHASE6_DELIVERY_MERGE_UNPROVEN` alone carries these: whether the ordinary
   * accepted-snapshot repair or the rewritten-layer recovery applies to the
   * workflow being refused. At most one is true, and the close publishes them so
   * a command never infers admissibility.
   */
  snapshot_repair_supported?: boolean;
  snapshot_rewrite_supported?: boolean;
};

/**
 * Aggregate of validation checks for one gate (spec: roadmap §8.2 core row).
 * `ok` is the gate verdict over `violations` — a gate with any violation
 * does not pass.
 *
 * `hardBlocked` (Slice 5 / roadmap §8.5 C4 + D2) is the hard-enforcement
 * overlay: `true` when the gate has violations AND the caller requested hard
 * mode via `applyEnforcement`. Absent/`false` means warn-only — the caller
 * may proceed with a warning. A caller that can refuse an action MUST refuse
 * when `hardBlocked === true`.
 */
export type GateResult = {
  ok: boolean;
  violations: ValidationResult[];
  hardBlocked?: boolean;
  /**
   * see packages/engine/src/domains/lint/version-pin.ts — claims a check classified
   * as explicit evidence (`archived-adr`, `observed-environment`) and therefore
   * did NOT judge. Reported, never dropped: a silent exemption reads as a clean
   * pass over a document the rule never inspected.
   */
  exemptions?: { file?: string; line: number; message: string }[];
};

/**
 * Apply hard-enforcement semantics to a gate result (roadmap §8.5 C4/D2):
 * `hardBlocked` is `true` exactly when `hard` is requested AND the gate has
 * violations. `ok` and `violations` are preserved — enforcement is an
 * overlay on the verdict, never a re-validation. When `hard` is false
 * (flag absent/unset) the result is warn-only (`hardBlocked: false`), so
 * rollback is simply unsetting the flag. Returns a NEW result; the input
 * gate is not mutated.
 */
export function applyEnforcement(gate: GateResult, opts: { hard: boolean }): GateResult {
  return { ...gate, hardBlocked: opts.hard && gate.violations.length > 0 };
}

/**
 * Read and parse a JSON document. Missing or empty files read as `{}`
 * (same contract as the CLI helper this consolidates); malformed JSON
 * throws with the file path in the message.
 */
export function readJson(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  const content = readFileSync(filePath, "utf8").trim();
  if (!content) return {};
  try {
    return JSON.parse(content) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`Invalid JSON in ${filePath}: ${(error as Error).message}`);
  }
}

/**
 * Serialize `value` as pretty JSON with a trailing newline and write it
 * atomically: temp file in the same directory, then rename over the target.
 * Creates parent directories as needed; on failure the temp file is removed
 * and the error rethrown, so the target is never partially written.
 *
 * Durability note : no fsync before the rename — atomicity (no
 * partial file) is guaranteed by the same-dir temp + rename, but a power
 * loss immediately after rename may lose the write. Acceptable for
 * coordination files (status.json) whose writers re-read + verify the
 * stored state; revisit if the harness moves to a filesystem without
 * rename-atomicity guarantees.
 */
export function writeJson<T>(filePath: string, value: T): void {
  const parent = dirname(filePath);
  mkdirSync(parent, { recursive: true });
  const tmp = join(parent, `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    renameSync(tmp, filePath);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // see packages/engine/src/kernel/core.ts — temp file already removed
    }
    throw error;
  }
}

/**
 * Resolve the project root by walking up from `startDir` (default: cwd) to
 * the nearest ancestor containing `package.json` or `bun.lock`. Falls back
 * to the resolved `startDir` when no marker exists up to the filesystem root.
 */
export function resolveProjectRoot(startDir: string = process.cwd()): string {
  const start = resolve(startDir);
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, "package.json")) || existsSync(join(dir, "bun.lock"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

function findRootPackageJson(startDir: string): string | null {
  let dir = resolve(startDir);
  for (;;) {
    if (basename(dir) === "node_modules") return null;
    const candidate = resolve(dir, "package.json");
    try {
      const pkg = JSON.parse(readFileSync(candidate, "utf8")) as { name?: string };
      if (pkg.name === "morning-star") return candidate;
    } catch {
      // see packages/engine/src/kernel/core.ts — keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir || basename(parent) === "node_modules") return null;
    dir = parent;
  }
}

/**
 * Resolve the harness version from a module directory: the module's OWN
 * manifest first (walking up `..`, `../..`, `../../..` past `dist/` and
 * stopping at `node_modules`), falling back to the monorepo root
 * `morning-star` `package.json` walk.
 */
export function harnessVersionFrom(moduleDir: string): string {
  return harnessVersionOrNullFrom(moduleDir) ?? "0.0.0";
}

/**
 * The same resolution as `harnessVersionFrom`, without the invented
 * `"0.0.0"` fallback: `null` when no owning manifest declares a version.
 */
export function harnessVersionOrNullFrom(moduleDir: string): string | null {
  let dir = resolve(moduleDir);
  for (let depth = 0; depth < 3; depth += 1) {
    if (basename(dir) === "node_modules") break;
    const parent = dirname(dir);
    if (parent === dir || basename(parent) === "node_modules") break;
    const ownManifest = join(parent, "package.json");
    try {
      const pkg = JSON.parse(readFileSync(ownManifest, "utf8")) as { version?: string };
      if (typeof pkg.version === "string" && pkg.version !== "") return pkg.version;
    } catch {
      // see packages/engine/src/kernel/core.ts — try next parent level
    }
    dir = parent;
  }
  const root = findRootPackageJson(moduleDir);
  if (root === null) return null;
  try {
    const pkg = JSON.parse(readFileSync(root, "utf8")) as { version?: string };
    return typeof pkg.version === "string" && pkg.version !== "" ? pkg.version : null;
  } catch {
    return null;
  }
}

/**
 * Read the harness version (own-manifest first — see `harnessVersionFrom`).
 */
export function readHarnessVersion(): string {
  return harnessVersionFrom(dirname(fileURLToPath(import.meta.url)));
}

/**
 * The same read, without the invented `"0.0.0"` fallback: `null` when no
 * owning manifest declares a version.
 */
export function readHarnessVersionOrNull(): string | null {
  return harnessVersionOrNullFrom(dirname(fileURLToPath(import.meta.url)));
}

/**
 * Name an uncheckable Node floor instead of letting the version comparison be
 * skipped in silence.
 */
export function warnUncheckableNodeFloor(): void {
  process.stderr.write(
    "mstar: the runtime version floor is uncheckable in this layout - no visible manifest declares `engines.node`, " +
      "so the Node version is not compared (the native node:sqlite capability check still applies). " +
      "Recovery: run this from an installed package or a full checkout so the manifest that declares the floor is reachable " +
      "(`npm i -g @mstar-harness/cli` for the CLI; the harness checkout, not a copied bundle, for a hook entrypoint).\n",
  );
}

/**
 * Resolve the declared `engines.node` floor from `moduleDir`, walking up past
 * nested `dist/` segments (`..`, `../..`, `../../..`, up to 6 levels, stopping
 * at `node_modules`) and checking the monorepo root fallback.
 */
export function declaredNodeFloorFrom(moduleDir: string): string | null {
  const candidates: string[] = [];
  let dir = resolve(moduleDir);
  for (let depth = 0; depth < 6; depth += 1) {
    if (basename(dir) === "node_modules") break;
    candidates.push(join(dir, "package.json"));
    if (depth === 1) candidates.push(join(dir, "packages", "engine", "package.json"));
    const parent = dirname(dir);
    if (parent === dir || basename(parent) === "node_modules") break;
    candidates.push(join(parent, "package.json"));
    dir = parent;
  }
  const root = findRootPackageJson(moduleDir);
  if (root !== null) candidates.push(root);
  for (const manifestPath of [...new Set(candidates)]) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      continue;
    }
    if (parsed === null || typeof parsed !== "object") continue;
    const manifest = parsed as Record<string, unknown>;
    const name = manifest["name"];
    if (
      name !== "morning-star" &&
      name !== "@mstar-harness/engine" &&
      name !== "@mstar-harness/cli" &&
      name !== "@mstar-harness/omp" &&
      name !== "@mstar-harness/dsh" &&
      name !== "@mstar-harness/opencode" &&
      name !== "@mstar-harness/opencode-v2"
    ) {
      continue;
    }
    const engines = manifest["engines"];
    if (engines === null || typeof engines !== "object" || !("node" in engines)) continue;
    const node = engines.node;
    if (typeof node === "string" && node !== "") return node.replace(/^\D+/, "");
  }
  return null;
}

/**
 * The Node floor the owning manifest declares (`engines.node`), as a bare
 * dotted version, or `null` when no visible manifest declares one.
 */
export function readDeclaredNodeFloor(): string | null {
  return declaredNodeFloorFrom(dirname(fileURLToPath(import.meta.url)));
}

/**
 * Protocol version of the activation attestation, its receipts and the
 * retirement ledger.
 */
export const ACTIVATION_PROTOCOL_VERSION = 1;

/** Numeric dotted-version compare: negative when `a < b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((s) => Number.parseInt(s, 10) || 0);
  const pb = b.split(".").map((s) => Number.parseInt(s, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}
