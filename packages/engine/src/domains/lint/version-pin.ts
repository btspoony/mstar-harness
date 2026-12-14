/**
 * version-pin.ts — scalar version pins in governed prose (GitHub #1132).
 *
 * A narrative document that copies a concrete version (`nsh-core = "0.8"`,
 * `^4.2.0`, `4.x`, `Node >=24.18.0`) becomes a second version authority: it
 * drifts from the manifest that owns the value, and every reader who trusts it
 * reads a stale fact. A document may name the machine source and symbol
 * (`package.json`, `bun.lock`, `Cargo.toml`, a manifest field) instead.
 *
 * Pure text matcher — no manifest read at scan time, no manifest comparison, no
 * traversal: the caller already read the document once. Fenced blocks are
 * skipped by tracking fence state in this same walk, so a quoted sample is never
 * a claim; inline code IS scanned, because a version in backticks is copied just
 * as often.
 *
 * Exemptions are classified in the same pass and returned WITH the finding, so
 * a caller reports the class instead of silently dropping it:
 * - `archived-adr`: frozen history under the ADR tree's `archived/` bucket — the
 *   bucket a tree walk already resolved, or the path of a single file.
 * - `observed-environment`: the document carries the frozen marker
 *   `<!-- version-pin-exempt: observed-environment -->` (a measured host record).
 *
 * Legacy claims already in the corpus are NOT exempt: `scripts/version-pin-baseline.json`
 * names each one explicitly, the scan marks a matching finding `legacy`, and every
 * caller reports it as a migration count instead of failing it. A claim outside
 * that set still fails, so the set can only shrink - it never hides a new pin.
 */
// see docs/specs/architecture/document-corpus.md - the corpus contract this rule
// belongs to; its "Change obligations" row names the files a rule change updates.
// see docs/specs/tooling/model-cohort-evidence.md - the one observed-environment
// record this repository keeps, and the shape of the frozen marker above.
import { existsSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

/** Frozen marker (delivery-compass D13) — an observation record, not a live pin. */
export const VERSION_PIN_OBSERVED_ENVIRONMENT_MARKER = "<!-- version-pin-exempt: observed-environment -->";

/** The repository artifact the migration posture lives in. */
export const VERSION_PIN_BASELINE_PATH = "scripts/version-pin-baseline.json";

export type VersionPinCategory = "exact-pin" | "range" | "cohort" | "resolved-patch" | "toolchain-floor";

/** The closed category set; the baseline artifact is validated against it. */
export const VERSION_PIN_CATEGORIES: readonly VersionPinCategory[] = ["exact-pin", "range", "cohort", "resolved-patch", "toolchain-floor"];

export type VersionPinExemption = "none" | "archived-adr" | "observed-environment";

/** One row of `scripts/version-pin-baseline.json`: a legacy claim and where it was found. */
export type VersionPinBaselineEntry = { file: string; line: number; claim: string; category: VersionPinCategory };

export type VersionPinBaseline = readonly VersionPinBaselineEntry[];

export type VersionPinFinding = {
  /** 1-based line in the document the caller scanned. */
  line: number;
  /** The matched text, trimmed. */
  claim: string;
  category: VersionPinCategory;
  /** Where the value actually lives, so the recovery names a machine source. */
  preferredSource: string;
  exemption: VersionPinExemption;
  /** `true` when the baseline records this claim: reported as migration, never failed. */
  legacy: boolean;
};

export type VersionPinContext = {
  /** Document path the caller already holds: a repo- or tree-relative spelling with `/` separators. */
  path?: string;
  /** The ADR bucket a tree walk already resolved; `true` for `archived`. */
  archivedAdr?: boolean;
  /** The explicit legacy set; absent means every unexempted claim is new and fails. */
  baseline?: VersionPinBaseline;
};

type Rule = {
  category: VersionPinCategory;
  re: RegExp;
  /** The name the claim is about (package or runtime), for the machine-source hint. */
  name?: (match: RegExpExecArray) => string | undefined;
};

/** Ordered by span: an earlier rule wins the span it matched, so a named pair
 * reports the whole `name: "spec"` claim instead of a bare version inside it. */
const RULES: readonly Rule[] = [
  // `nsh-core = "0.8"` / `"cordis": "4.2.0"` — a quoted exact value next to the name it pins.
  { category: "exact-pin", re: new RegExp(String.raw`["']?([@A-Za-z][\w./-]*)["']?\s*(?:=|:)\s*["'](v?\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?)["']`, "g"), name: (match) => match[1] },
  // `"cordis": "^4.2.0"` / `"@scope/pkg": "~2.1"` — a quoted range spec next to the name it pins.
  { category: "range", re: /["']?([@A-Za-z][\w./-]*)["']?\s*(?:=|:)\s*["'][\^~]=?\s?(v?\d+\.\d+(?:\.\d+)*)["']/g, name: (match) => match[1] },
  // `bun@1.4.0` / `@scope/pkg@0.2.0` — a registry-style pin.
  { category: "exact-pin", re: new RegExp(String.raw`(?<![\w.@])([@A-Za-z][\w./-]*)@(v?\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?)(?![\w]|\.\d)`, "g"), name: (match) => match[1] },
  // `^4.2.0` / `~4.2.0` / `` `^0.3.0-rc.1` `` — a caret or tilde range around a full version.
  { category: "range", re: new RegExp(String.raw`(?<![\w.])[\^~]=? ?(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)(?![\w]|\.\d)`, "g") },
  // `4.x` / `6.0.*` / `18.x` — a cohort claim that names a release line, not a value.
  { category: "cohort", re: /(?<![\w.])(?:v?\d+(?:\.\d+)*\.(?:x|\*))(?![\w.])/gi },
  // `Node >=24.18.0` / `bun 1.2.17` — a toolchain floor.
  { category: "toolchain-floor", re: /\b(node(?:\.js)?|bun|npm|pnpm|yarn|deno|python3?|rustc|rust|cargo|go)\s*(?:>=|<=|>|<|=>|at least)?\s*(v?\d+\.\d+(?:\.\d+)?)(?![\w]|\.\d)/gi, name: (match) => match[1] },
  // `v2.0.5` / `2.0.5` — a resolved patch version with no name attached at all.
  // The trailing guard allows sentence punctuation but not a fourth component.
  { category: "resolved-patch", re: /(?<![\w./-])v?\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?(?![\w]|\.\d)/g },
];

const TOOLCHAINS = /^(?:node|nodejs|bun|npm|pnpm|yarn|deno|python3?)$/i;
const RUST_TOOLCHAINS = /^(?:rustc|rust|cargo)$/i;

/** The manifest that owns a value of this shape — never a copy of the value itself. */
function preferredSource(category: VersionPinCategory, name: string | undefined): string {
  if (category === "toolchain-floor" || (name !== undefined && TOOLCHAINS.test(name))) return "package.json#engines";
  if (name !== undefined && RUST_TOOLCHAINS.test(name)) return "Cargo.toml#rust-version";
  if (name === undefined) return "bun.lock";
  return `the manifest that declares ${name} (package.json / bun.lock)`;
}

/** One violation message; the caller prefixes its own document name and code. */
export function versionPinMessage(finding: VersionPinFinding): string {
  return `${finding.line}: ${finding.category} version claim "${finding.claim}" - a narrative document must not copy a version a manifest owns`;
}

/** The one recovery wording for every arm. */
export function versionPinFix(finding: VersionPinFinding): string {
  return `delete the literal and name the machine source instead - ${finding.preferredSource} - or, for a record of what an environment actually ran, mark the document with "${VERSION_PIN_OBSERVED_ENVIRONMENT_MARKER}"`;
}

/** One migration notice: a legacy claim the baseline records, reported so the
 * run never reads as a clean pass over it. The caller supplies the line. */
export function versionPinMigrationNotice(finding: VersionPinFinding): string {
  return `${finding.category} version claim "${finding.claim}" - legacy claim recorded in ${VERSION_PIN_BASELINE_PATH}; migrate it to the machine source and delete the row`;
}

/** Whether the baseline records this exact claim in this exact document. Both
 * sides are repo-relative (callers normalize with `versionPinRepoPath`), so a pin
 * in one corpus can never inherit a legacy row from a same-named file in another.
 * The line is deliberately not part of the identity: an edit that moves a legacy
 * sentence keeps its migration status, while an edit that changes the claim makes
 * it new and fails. */
export function isLegacyVersionPin(file: string | undefined, finding: VersionPinFinding, baseline: VersionPinBaseline | undefined): boolean {
  if (baseline === undefined || file === undefined) return false;
  return baseline.some((entry) =>
    entry.file === file && entry.claim === finding.claim && entry.category === finding.category);
}

/** The spelling a baseline row uses: repo-relative with `/` separators. A caller
 * that holds the checkout root normalizes here instead of opening a second walk. */
export function versionPinRepoPath(root: string | undefined, file: string): string {
  if (root === undefined) return file.replaceAll("\\", "/");
  const rel = relative(root, file).split(sep).join("/");
  return rel.startsWith("../") ? file.replaceAll("\\", "/") : rel;
}

/**
 * Read `scripts/version-pin-baseline.json` under `root`. An absent file is an
 * empty set - a consumer repository has no legacy corpus and still runs the rule
 * - while a malformed one throws, because an unreadable SSOT artifact would
 * silently disable the gate it documents.
 */
export function readVersionPinBaseline(root: string): VersionPinBaseline {
  const file = join(root, VERSION_PIN_BASELINE_PATH);
  if (!existsSync(file)) return [];
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(raw)) throw new Error(`${VERSION_PIN_BASELINE_PATH} must be an array of { file, line, claim, category } rows`);
  return raw.map((row, index) => {
    const { file: name, line, claim, category } = (row ?? {}) as Partial<VersionPinBaselineEntry>;
    if (typeof name !== "string" || name === "" || name.startsWith("/") || name.split("/").includes("..")) {
      throw new Error(`${VERSION_PIN_BASELINE_PATH}[${index}]: "file" must be a repo-relative path with no ".." segment`);
    }
    if (typeof line !== "number" || !Number.isInteger(line) || line <= 0) {
      throw new Error(`${VERSION_PIN_BASELINE_PATH}[${index}]: "${name}" needs a positive integer line`);
    }
    if (typeof claim !== "string" || claim.trim() === "") {
      throw new Error(`${VERSION_PIN_BASELINE_PATH}[${index}]: "${name}:${line}" needs the claim text`);
    }
    if (typeof category !== "string" || !(VERSION_PIN_CATEGORIES as readonly string[]).includes(category)) {
      throw new Error(`${VERSION_PIN_BASELINE_PATH}[${index}]: "${name}:${line}" category must be one of ${VERSION_PIN_CATEGORIES.join(", ")}`);
    }
    return { file: name, line, claim, category: category as VersionPinCategory };
  });
}

/**
 * Scan one document for scalar version pins and classify the exemption in the
 * same pass. `context.path` covers a repo/tree-relative spelling
 * (`docs/adr/archived/...`); `context.archivedAdr` covers a tree walk that
 * already resolved the bucket and never re-derives it from a path.
 */
export function scanVersionPins(text: string, context: VersionPinContext = {}): VersionPinFinding[] {
  const lines = text.split(/\r?\n/);
  const findings: VersionPinFinding[] = [];
  let fence: { char: string; length: number } | null = null;
  let observedEnvironment = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const toggle = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence === null) {
      if (toggle !== null) {
        fence = { char: toggle[1]![0]!, length: toggle[1]!.length };
        continue;
      }
    } else if (toggle !== null && toggle[2]!.trim() === "" && toggle[1]![0] === fence.char && toggle[1]!.length >= fence.length) {
      fence = null;
      continue;
    } else {
      continue;
    }

    if (line.includes(VERSION_PIN_OBSERVED_ENVIRONMENT_MARKER)) observedEnvironment = true;

    // One line can carry several claims (`bun@1.4.0` inside `Node >=24.18.0` text);
    // a later rule never re-reports a span an earlier rule already claimed.
    const taken: Array<{ from: number; to: number }> = [];
    const lineFindings: VersionPinFinding[] = [];
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      for (const match of line.matchAll(rule.re)) {
        const from = match.index;
        const to = from + match[0].length;
        if (taken.some((span) => from < span.to && span.from < to)) continue;
        taken.push({ from, to });
        lineFindings.push({
          line: index + 1,
          claim: match[0].trim(),
          category: rule.category,
          preferredSource: preferredSource(rule.category, rule.name?.(match as RegExpExecArray)),
          exemption: "none",
          legacy: false,
        });
      }
    }
    findings.push(...lineFindings.sort((a, b) => a.claim.localeCompare(b.claim)));
  }

  const path = context.path?.replaceAll("\\", "/");
  const exemption: VersionPinExemption = context.archivedAdr === true || (path !== undefined && /(^|\/)adr\/archived\//.test(path))
    ? "archived-adr"
    : observedEnvironment
      ? "observed-environment"
      : "none";
  return findings.map((finding) => ({
    ...finding,
    exemption,
    legacy: exemption === "none" && isLegacyVersionPin(path, finding, context.baseline),
  }));
}
