import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ValidationResult } from "../../kernel/core.js";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "../../kernel/document-frontmatter.js";
import { cellText, compassTable } from "../../kernel/markdown-table.js";
import { findSymlinkOnPath, resolveDecisionsDir } from "../../kernel/path.js";
import { resolveSyncCommitDrift } from "../../kernel/sync-commit.js";

export const DECISIONS_CORE_FILES = ["principles.md", "goals.md", "autonomy.md"] as const;
export const DECISIONS_LINE_ADVISORY = 80;

const PRECEDENT_FILENAME_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const PRINCIPLE_ID_RE = /^P\d+$/;
const PRECEDENT_STATUSES = ["active", "superseded", "archived"] as const;
const PRECEDENT_SOURCE_TYPES = ["owner-decision", "override", "adr", "pr-disagreement"] as const;
const CORE_KINDS: Record<(typeof DECISIONS_CORE_FILES)[number], string> = {
  "principles.md": "principles",
  "goals.md": "goals",
  "autonomy.md": "autonomy",
};

export type DecisionsLintFinding = ValidationResult & { line?: number };

export type DecisionsLintRow = {
  file: string;
  slug: string;
  violations: DecisionsLintFinding[];
  markers: string[];
};

export type DecisionsLintResult = {
  ok: boolean;
  results: DecisionsLintRow[];
  warnings: DecisionsLintFinding[];
  decisionsDir: string;
  precedents: { active: number; total: number };
  symlinkRefused: string | null;
};

export type LintDecisionsOptions = {
  decisionsDir?: string;
  headShaOverride?: string | null;
};

function finding(code: string, message: string, fix: string, severity: ValidationResult["severity"] = "medium"): DecisionsLintFinding {
  return { ok: false, severity, code, message, fix };
}

function isAtOrBelow(target: string, root: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function alignDecisionsPath(root: string, target: string): { root: string; target: string } {
  let canonicalRoot = root;
  try {
    const stat = lstatSync(root);
    if (stat.isDirectory() && !stat.isSymbolicLink()) canonicalRoot = realpathSync(root);
  } catch {}
  const absTarget = resolve(target);
  if (isAtOrBelow(absTarget, canonicalRoot)) return { root: canonicalRoot, target: absTarget };
  if (isAtOrBelow(absTarget, root)) return { root, target: absTarget };
  const segments = absTarget.split(sep);
  for (let index = 1; index < segments.length; index += 1) {
    const prefix = segments.slice(0, index).join(sep) || sep;
    try {
      if (realpathSync(prefix) === canonicalRoot) {
        return { root: canonicalRoot, target: join(canonicalRoot, ...segments.slice(index)) };
      }
    } catch {}
  }
  return { root: canonicalRoot, target: absTarget };
}

function fenceBalanced(text: string): boolean {
  let open: { char: string; length: number } | undefined;
  for (const line of text.split(/\r?\n/)) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open === undefined) {
      if (match !== null) open = { char: match[1]![0]!, length: match[1]!.length };
      continue;
    }
    if (match !== null && match[1]![0] === open.char && match[1]!.length >= open.length && match[2]!.trim() === "") {
      open = undefined;
    }
  }
  return open === undefined;
}

function lineCountOf(text: string): number {
  const normalized = text.replace(/\r\n?/g, "\n");
  if (normalized === "") return 0;
  return normalized.replace(/\n$/, "").split("\n").length;
}

function readStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.some((entry) => typeof entry !== "string")) return null;
  return value as string[];
}

function validateCommon(
  root: string,
  content: string,
  sourceName: string,
  expectedKind: string | null,
  row: DecisionsLintRow,
  warnings: DecisionsLintFinding[],
  options: { requireSync: boolean; advisoryLines: boolean; requireCoveredPaths: boolean; headShaOverride?: string | null },
): Record<string, unknown> | null {
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(content);
  let parsed: Record<string, unknown> | null = null;
  if (!fenced || frontmatter.trim() === "") {
    row.violations.push(
      finding(
        "decisions.frontmatter-missing",
        `${sourceName} is missing YAML frontmatter`,
        `Open ${sourceName} with a --- fenced YAML frontmatter block.`,
      ),
    );
  } else {
    try {
      parsed = parseDocumentFrontmatter(frontmatter, sourceName);
    } catch (error) {
      row.violations.push(
        finding(
          "decisions.frontmatter-invalid",
          `${sourceName} frontmatter is not parseable: ${error instanceof Error ? error.message : String(error)}`,
          `Fix the YAML frontmatter syntax in ${sourceName}.`,
        ),
      );
    }
  }

  if (!fenceBalanced(body)) {
    row.violations.push(
      finding(
        "decisions.fence-unbalanced",
        `${sourceName} has an unclosed fenced code block`,
        `Close every fenced code block in ${sourceName}.`,
      ),
    );
  }
  if (content.includes(".mstar/")) {
    row.violations.push(
      finding(
        "decisions.local-harness-leak",
        `${sourceName} references the local .mstar/ harness root`,
        `Replace .mstar/ paths in ${sourceName} with tracked corpus paths or {HARNESS_DIR}.`,
      ),
    );
  }

  if (parsed !== null) {
    if (expectedKind !== null) {
      const kind = typeof parsed.kind === "string" ? parsed.kind.trim() : "";
      if (kind !== expectedKind) {
        row.violations.push(
          finding(
            "decisions.frontmatter-kind",
            `${sourceName} frontmatter kind must be "${expectedKind}"${kind === "" ? "" : ` (got "${kind}")`}`,
            `Set kind: "${expectedKind}" in ${sourceName} frontmatter.`,
          ),
        );
      }
    }
    const rawCovered = parsed.covered_paths;
    const coveredPaths = rawCovered === undefined
      ? options.requireCoveredPaths ? null : []
      : readStringArray(rawCovered);
    if (coveredPaths === null) {
      row.violations.push(
        finding(
          "decisions.frontmatter-invalid",
          `${sourceName} frontmatter covered_paths must be a string array`,
          `Declare covered_paths as a YAML list of repository-relative path strings in ${sourceName}.`,
        ),
      );
    }
    const rawSync = typeof parsed.sync_commit === "string" ? parsed.sync_commit.trim() : null;
    if (rawSync === null || rawSync === "") {
      if (options.requireSync) {
        row.violations.push(
          finding(
            "decisions.sync-commit-missing",
            `${sourceName} is missing sync_commit`,
            `Pin sync_commit to the current git HEAD SHA in ${sourceName} frontmatter.`,
          ),
        );
      }
    } else {
      const drift = resolveSyncCommitDrift(root, rawSync, coveredPaths ?? [], options.headShaOverride);
      if (drift.status === "missing") {
        row.violations.push(
          finding(
            "decisions.sync-commit-missing",
            `${sourceName}: ${drift.detail}`,
            `Pin sync_commit to the current git HEAD SHA in ${sourceName} frontmatter.`,
          ),
        );
      } else if (drift.status === "invalid" || drift.status === "diff-error") {
        row.violations.push(
          finding(
            "decisions.sync-commit-invalid",
            `${sourceName}: ${drift.detail}`,
            `Replace sync_commit in ${sourceName} with a valid git commit SHA reachable from this checkout.`,
          ),
        );
      } else if (drift.status === "stale") {
        const warning = finding(
          "decisions.sync-commit-stale",
          `${sourceName}: ${drift.detail}: ${drift.driftedFiles.slice(0, 5).join(", ")}`,
          `Review the changed covered_paths and bump sync_commit to HEAD in ${sourceName} (non-blocking advisory).`,
          "low",
        );
        warnings.push(warning);
        row.markers.push(`decisions.sync-commit-stale: ${warning.message}`);
      }
    }
  }

  if (options.advisoryLines) {
    const lineCount = lineCountOf(content);
    if (lineCount > DECISIONS_LINE_ADVISORY) {
      const warning = finding(
        "decisions.length-advisory",
        `${sourceName} is ${lineCount} lines, exceeding the concise 1-page target of ${DECISIONS_LINE_ADVISORY} lines`,
        `Trim ${sourceName} to ${DECISIONS_LINE_ADVISORY} lines or fewer to keep it scannable (non-blocking advisory).`,
        "low",
      );
      warnings.push(warning);
      row.markers.push(`decisions.length-advisory: ${warning.message}`);
    }
  }

  return parsed;
}

function validateGoalsTable(content: string, sourceName: string, row: DecisionsLintRow): void {
  const { body } = extractFrontmatterAndBody(content);
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const table = compassTable(lines, "Subsystem Goals & Guardrails") ?? compassTable(lines, "Subsystem Goals");
  if (table === null || table.separator !== "valid") {
    row.violations.push(
      finding(
        "decisions.goals-table-invalid",
        `${sourceName} has no valid "## Subsystem Goals & Guardrails" Markdown table`,
        "Add a Subsystem Goals & Guardrails table with a valid header separator row.",
      ),
    );
    return;
  }
  const headerKeys = table.header.map((cell) => cellText(cell).toLowerCase());
  const hasColumn = (needle: string): boolean => headerKeys.some((header) => header.includes(needle));
  if (!hasColumn("subsystem") || !hasColumn("goal") || !hasColumn("guardrail")) {
    row.violations.push(
      finding(
        "decisions.goals-table-invalid",
        `${sourceName} subsystem table must declare Subsystem, Goal and Guardrail columns`,
        "Add Subsystem, Goal and Guardrail columns to the goals.md subsystem table.",
      ),
    );
    return;
  }
  if (table.rows.length === 0) {
    row.violations.push(
      finding(
        "decisions.goals-table-invalid",
        `${sourceName} subsystem table has no data rows`,
        "Add at least one subsystem row to the goals.md table.",
      ),
    );
  }
}

function validateAutonomy(content: string, sourceName: string, row: DecisionsLintRow): void {
  const { body } = extractFrontmatterAndBody(content);
  const hasL0 = /\bL0\b/.test(body);
  const hasL1 = /\bL1\b/.test(body);
  const hasRevocation = /revoc/i.test(body);
  if (!hasL0 || !hasL1 || !hasRevocation) {
    row.violations.push(
      finding(
        "decisions.autonomy-tiers-missing",
        `${sourceName} must declare L0 mandatory-stop boundaries, L1 opt-in autonomy, and single-override revocation`,
        "Add L0, L1 and revocation sections to autonomy.md.",
      ),
    );
  }
}

function validatePrecedent(
  root: string,
  file: string,
  fileName: string,
  row: DecisionsLintRow,
  warnings: DecisionsLintFinding[],
  options: { headShaOverride?: string | null },
): "active" | "inactive" {
  if (!PRECEDENT_FILENAME_RE.test(fileName)) {
    row.violations.push(
      finding(
        "decisions.precedent-filename",
        `precedent filename "${fileName}" must match YYYY-MM-DD-<slug>.md`,
        "Rename the precedent file to YYYY-MM-DD-<slug>.md (lowercase kebab slug).",
      ),
    );
  }
  let content: string;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    row.violations.push(
      finding(
        "decisions.precedent-unreadable",
        `precedent ${fileName} is not readable`,
        `Restore read access to ${fileName}.`,
      ),
    );
    return "inactive";
  }
  const parsed = validateCommon(root, content, fileName, null, row, warnings, {
    requireSync: false,
    advisoryLines: false,
    requireCoveredPaths: false,
    headShaOverride: options.headShaOverride,
  });
  if (parsed === null) return "inactive";

  const status = typeof parsed.status === "string" ? parsed.status.trim() : "";
  if (!(PRECEDENT_STATUSES as readonly string[]).includes(status)) {
    row.violations.push(
      finding(
        "decisions.precedent-frontmatter",
        `precedent ${fileName} status must be one of ${PRECEDENT_STATUSES.join(", ")}`,
        `Set status: active | superseded | archived in ${fileName}.`,
      ),
    );
  }
  const principles = readStringArray(parsed.principles);
  if (principles === null || principles.length === 0 || principles.some((entry) => !PRINCIPLE_ID_RE.test(entry.trim()))) {
    row.violations.push(
      finding(
        "decisions.precedent-frontmatter",
        `precedent ${fileName} principles must be a non-empty array of P# ids`,
        `Declare principles as a non-empty list of P# ids (for example P1) in ${fileName}.`,
      ),
    );
  }
  const subsystems = readStringArray(parsed.subsystems);
  if (subsystems === null) {
    row.violations.push(
      finding(
        "decisions.precedent-frontmatter",
        `precedent ${fileName} subsystems must be a string array`,
        `Declare subsystems as a YAML list of subsystem names in ${fileName}.`,
      ),
    );
  }
  const trigger = typeof parsed.reconsider_trigger === "string" ? parsed.reconsider_trigger.trim() : "";
  if (trigger === "") {
    row.violations.push(
      finding(
        "decisions.precedent-frontmatter",
        `precedent ${fileName} reconsider_trigger must be a non-empty string`,
        `Add a non-empty reconsider_trigger in ${fileName}.`,
      ),
    );
  }
  const sourceType = typeof parsed.source_type === "string" ? parsed.source_type.trim() : "";
  if (!(PRECEDENT_SOURCE_TYPES as readonly string[]).includes(sourceType)) {
    row.violations.push(
      finding(
        "decisions.precedent-frontmatter",
        `precedent ${fileName} source_type must be one of ${PRECEDENT_SOURCE_TYPES.join(", ")}`,
        `Set source_type: owner-decision | override | adr | pr-disagreement in ${fileName}.`,
      ),
    );
  }
  const supersededBy = (() => {
    for (const key of ["superseded_by", "superseded-by", "supersededBy", "replaced_by", "replacedBy", "replacement"]) {
      const raw = parsed[key];
      if (typeof raw === "string" && raw.trim() !== "") return raw.trim();
      if (Array.isArray(raw)) {
        const entries = raw.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "");
        if (entries.length > 0) return entries.join(", ");
      }
    }
    return "";
  })();
  if (status === "superseded" && supersededBy === "") {
    row.violations.push(
      finding(
        "decisions.precedent-superseded-without-replacement",
        `superseded precedent ${fileName} does not name its replacement`,
        `Add superseded_by: <replacement precedent file or reference> to ${fileName}, or restore status: active.`,
      ),
    );
  }
  return status === "active" ? "active" : "inactive";
}

export function lintDecisionsCorpus(projectDir: string, options: LintDecisionsOptions = {}): DecisionsLintResult {
  const rawRoot = resolve(projectDir);
  const rawDecisionsDir = options.decisionsDir ?? resolveDecisionsDir(join(rawRoot, ".mstar"), { create: false, repoRoot: rawRoot });
  const aligned = alignDecisionsPath(rawRoot, rawDecisionsDir);
  const root = aligned.root;
  const decisionsDir = aligned.target;
  const results: DecisionsLintRow[] = [];
  const warnings: DecisionsLintFinding[] = [];
  const precedents = { active: 0, total: 0 };
  const refuseSymlink = (symlinkPath: string): DecisionsLintResult => {
    const row: DecisionsLintRow = {
      file: symlinkPath,
      slug: "decisions",
      violations: [
        finding(
          "decisions.symlink-refused",
          `Refusing to follow symlinked decisions path: ${symlinkPath}`,
          "Replace the symlinked entry with a regular directory or file under the repository root.",
        ),
      ],
      markers: [],
    };
    return { ok: false, results: [row], warnings, decisionsDir, precedents, symlinkRefused: symlinkPath };
  };
  const probeSymlink = (target: string): { symlink: string | null; unreadable: string | null } => {
    try {
      return { symlink: findSymlinkOnPath(root, target), unreadable: null };
    } catch {
      return { symlink: null, unreadable: target };
    }
  };

  const topProbe = probeSymlink(decisionsDir);
  if (topProbe.unreadable !== null) {
    results.push({
      file: topProbe.unreadable,
      slug: "decisions",
      violations: [
        finding(
          "decisions.file-unreadable",
          `decisions path is unreadable: ${topProbe.unreadable}`,
          "Restore read access to the decisions corpus and rerun mstar lint --type decisions.",
        ),
      ],
      markers: [],
    });
    return { ok: false, results, warnings, decisionsDir, precedents, symlinkRefused: null };
  }
  if (topProbe.symlink !== null) return refuseSymlink(topProbe.symlink);

  const dirStat = (() => {
    try {
      return lstatSync(decisionsDir);
    } catch {
      return null;
    }
  })();
  if (dirStat === null || !dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    results.push({
      file: decisionsDir,
      slug: "decisions",
      violations: [
        finding(
          "decisions.corpus-missing",
          `decisions corpus directory not found: ${decisionsDir}`,
          "Run mstar harness init --decisions or pass the decisions directory as the lint target.",
        ),
      ],
      markers: [],
    });
    return { ok: false, results, warnings, decisionsDir, precedents, symlinkRefused: null };
  }

  for (const name of DECISIONS_CORE_FILES) {
    const target = join(decisionsDir, name);
    const slug = name.replace(/\.md$/, "");
    const row: DecisionsLintRow = { file: target, slug, violations: [], markers: [] };
    const probe = probeSymlink(target);
    if (probe.unreadable !== null) {
      row.violations.push(
        finding(
          "decisions.file-unreadable",
          `${name} path is unreadable: ${probe.unreadable}`,
          `Restore read access to ${name} and rerun mstar lint --type decisions.`,
        ),
      );
      results.push(row);
      continue;
    }
    if (probe.symlink !== null) return refuseSymlink(probe.symlink);
    let stat;
    try {
      stat = lstatSync(target);
    } catch {
      stat = null;
    }
    if (stat === null) {
      row.violations.push(
        finding(
          "decisions.file-missing",
          `${name} is missing from ${decisionsDir}`,
          `Run mstar harness init --decisions to scaffold ${name} or restore the file.`,
        ),
      );
      results.push(row);
      continue;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      row.violations.push(
        finding(
          "decisions.file-not-regular",
          `${name} must be a regular file`,
          `Replace ${name} with a regular Markdown file.`,
        ),
      );
      results.push(row);
      continue;
    }
    let content: string;
    try {
      content = readFileSync(target, "utf8");
    } catch {
      row.violations.push(
        finding(
          "decisions.file-unreadable",
          `${name} is not readable`,
          `Restore read access to ${name}.`,
        ),
      );
      results.push(row);
      continue;
    }
    validateCommon(root, content, name, CORE_KINDS[name], row, warnings, {
      requireSync: true,
      advisoryLines: name === "principles.md" || name === "goals.md",
      requireCoveredPaths: true,
      headShaOverride: options.headShaOverride,
    });
    if (name === "goals.md") validateGoalsTable(content, name, row);
    if (name === "autonomy.md") validateAutonomy(content, name, row);
    results.push(row);
  }

  const precedentsDir = join(decisionsDir, "precedents");
  const precedentsProbe = probeSymlink(precedentsDir);
  if (precedentsProbe.unreadable !== null) {
    results.push({
      file: precedentsProbe.unreadable,
      slug: "precedents",
      violations: [
        finding(
          "decisions.file-unreadable",
          `precedents path is unreadable: ${precedentsProbe.unreadable}`,
          "Restore read access to the precedents directory and rerun mstar lint --type decisions.",
        ),
      ],
      markers: [],
    });
    return { ok: false, results, warnings, decisionsDir, precedents, symlinkRefused: null };
  }
  if (precedentsProbe.symlink !== null) return refuseSymlink(precedentsProbe.symlink);
  if (existsSync(precedentsDir)) {
    const pStat = (() => {
      try {
        return lstatSync(precedentsDir);
      } catch {
        return null;
      }
    })();
    if (pStat === null || !pStat.isDirectory()) {
      results.push({
        file: precedentsDir,
        slug: "precedents",
        violations: [
          finding(
            "decisions.precedents-invalid",
            `precedents path must be a regular directory: ${precedentsDir}`,
            "Replace the precedents path with a regular directory.",
          ),
        ],
        markers: [],
      });
    } else {
      let entries: string[];
      try {
        entries = readdirSync(precedentsDir).sort();
      } catch {
        results.push({
          file: precedentsDir,
          slug: "precedents",
          violations: [
            finding(
              "decisions.file-unreadable",
              `precedents directory is unreadable: ${precedentsDir}`,
              "Restore read access to the precedents directory and rerun mstar lint --type decisions.",
            ),
          ],
          markers: [],
        });
        return { ok: false, results, warnings, decisionsDir, precedents, symlinkRefused: null };
      }
      for (const entry of entries) {
        if (!entry.endsWith(".md") || entry === "README.md") continue;
        const target = join(precedentsDir, entry);
        const row: DecisionsLintRow = { file: target, slug: basename(entry, ".md"), violations: [], markers: [] };
        const probe = probeSymlink(target);
        if (probe.unreadable !== null) {
          row.violations.push(
            finding(
              "decisions.file-unreadable",
              `precedent ${entry} path is unreadable: ${probe.unreadable}`,
              `Restore read access to ${entry} and rerun mstar lint --type decisions.`,
            ),
          );
          results.push(row);
          precedents.total += 1;
          continue;
        }
        if (probe.symlink !== null) return refuseSymlink(probe.symlink);
        let stat;
        try {
          stat = lstatSync(target);
        } catch {
          stat = null;
        }
        if (stat === null || !stat.isFile() || stat.isSymbolicLink()) {
          row.violations.push(
            finding(
              "decisions.precedent-invalid",
              `precedent ${entry} must be a regular file`,
              `Replace ${entry} with a regular Markdown file.`,
            ),
          );
          results.push(row);
          precedents.total += 1;
          continue;
        }
        precedents.total += 1;
        if (validatePrecedent(root, target, entry, row, warnings, { headShaOverride: options.headShaOverride }) === "active") {
          precedents.active += 1;
        }
        results.push(row);
      }
    }
  }

  if (results.length === 0) {
    results.push({ file: decisionsDir, slug: "decisions", violations: [], markers: [] });
  }
  return {
    ok: results.every((row) => row.violations.length === 0),
    results,
    warnings,
    decisionsDir,
    precedents,
    symlinkRefused: null,
  };
}
