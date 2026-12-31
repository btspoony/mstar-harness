/**
 * see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md — the plan
 * quality bar is the one plan-admission proof, and both the lint family and a
 * workflow registration call it, so it lives below both (kernel), not in a
 * domain.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { GateResult, Severity, ValidationResult } from "./core.js";
import {
  extractFrontmatterAndBody,
  parseDocumentFrontmatter,
  quoteFrontmatterScalar,
  type JsonObject,
} from "./document-frontmatter.js";
import { validateDocumentFrontmatterExtraction } from "./document-schema.js";
import { cellText, compassTable, type TableSeparator } from "./markdown-table.js";

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

/**
 * One placeholder occurrence found by `planQualityBar`.
 */
export type PlanQualityFinding = {
 /** see skills/mstar-coding-behavior/references/comments.md - Normalized token: `TBD`, `TODO`, `TBA`, or `...`. */
  token: string;
 /** see skills/mstar-coding-behavior/references/comments.md - 1-based line number. */
  line: number;
 /** see skills/mstar-coding-behavior/references/comments.md - Trimmed source line. */
  text: string;
};

/** Result of `planQualityBar`: the gate verdict plus structured findings. */
export type PlanQualityResult = GateResult & { findings: PlanQualityFinding[] };

/** see skills/mstar-coding-behavior/references/comments.md - Placeholder word tokens (mstar-artifacts/templates/plan.main.md
 * self-review "Placeholder scan: no TBD" + plan-quality-bar.md): TBD, TODO,
 * TBA (singular/plural) — word-boundary, case-insensitive; the lifecycle
 * value `Todo` is skipped at the match site. `FIXME`/`XXX` are
 * deliberately NOT flagged (code-marker territory, not plan placeholders). */
const PLACEHOLDER_TOKEN_RE = /\b(TBDs?|TODOs?|TBAs?)\b/gi;
/** see skills/mstar-coding-behavior/references/comments.md - Prose ellipsis placeholder ("a.ts, b.ts, ..."). Intentional ellipsis can
 * use U+2026 `…`, which is exempt. */
const ELLIPSIS_RE = /\.\.\./;

/** Verification-set surface map (plan-quality-bar.md § Verification gates):
 * a Files entry on one of these code surfaces must pair with the check that
 * surface maps to, or `plan-quality-bar` reports
 * `lint.plan-quality.verification-set`. Prose-only plans map to nothing.
 * `scripts/**` maps to that script's own test or its own run — never to
 * `lint:ascii-literals`, which scans nothing under `scripts/`. The
 * `scripts/` surface is the repository root only: a package-local script
 * under `packages/omp` is package-local code whose tests live beside it. A repository-root script
 * path is a path whose left boundary is not a name character or `/`, so a
 * nested `scripts/` directory yields no match. */
const ROOT_SCRIPT_PATH_RE = /(?<![\w/.-])scripts\/[\w.-]+?\.ts\b/;
export type PlanQualityOptions = Readonly<{
  packageScripts?: Readonly<Record<string, unknown>>;
}>;

const SURFACE_CHECKS: ReadonlyArray<{ surface: RegExp; missing: (filesText: string, verificationText: string, packageScripts?: Readonly<Record<string, unknown>>) => string[] }> = [
  {
    surface: /\bpackages\/(?:engine|cli)\/src\b|\bhooks\/src\b/,
    missing: (_files, verification, packageScripts) => (
      verification.includes("bun run lint:ascii-literals") || (packageScripts !== undefined && packageScripts["lint:ascii-literals"] === undefined)
        ? []
        : ["bun run lint:ascii-literals"]
    ),
  },
  {
    surface: /(?<![\w/.-])skills\//,
    missing: (_files, verification, packageScripts) => (
      verification.includes("bun run validation:drift") || (packageScripts !== undefined && packageScripts["validation:drift"] === undefined)
        ? []
        : ["bun run validation:drift"]
    ),
  },
  {
    surface: ROOT_SCRIPT_PATH_RE,
    missing: (files, verification) => {
      // see skills/mstar-coding-behavior/references/comments.md - A script's own check is its test or its own `bun run` entry name
      // (npm scripts spell `:` where the file has `-`).
      const runNames = [...verification.matchAll(/\bbun run ([\w:.-]+)/g)].map((m) => m[1]!.replace(/:/g, "-"));
      return [...new Set([...files.matchAll(new RegExp(ROOT_SCRIPT_PATH_RE, "g"))].map((m) => m[0]))]
        .filter((path) => !path.endsWith(".test.ts"))
        .filter((path) => !verification.includes(path) && !verification.includes(path.replace(/\.ts$/, ".test.ts")) && !runNames.includes(path.slice("scripts/".length, -".ts".length)))
        .map((path) => `bun test ${path.replace(/\.ts$/, ".test.ts")}`);
    },
  },
];
/** see skills/mstar-coding-behavior/references/comments.md - Files-list entry labels (`- Modify: \`path\``) in a task's **Files:**
 * block. `Out of scope` is an exclusion, not a surface the plan checks. */
const FILES_ENTRY_RE = /^\s*[-*]\s*\**\s*(?:Create|Modify|Test|Delete|Rename)\s*\**\s*:/i;
/** see skills/mstar-coding-behavior/references/comments.md - A Files entry declares surfaces only when its subject is a quoted path
 * list — the first thing after the label is a backticked span. An entry that
 * opens with prose (`only paths …`) or quotes a full command line names no
 * modified surface. */
const FILES_ENTRY_PATH_START_RE = /^[ \t]*`/;
/** see skills/mstar-coding-behavior/references/comments.md - A quoted path: a backticked span with no whitespace. */
const QUOTED_PATH_RE = /`([^`\s]+)`/g;
/** see skills/mstar-coding-behavior/references/comments.md - Verification lines: a step checkbox or an explicit `Run:` label. Only
 * these count as "the plan verifies this surface" — a command named in
 * constraints prose is a mention, not a gate. */
const VERIFICATION_LINE_RE = /^\s*(?:[-*]\s*\[[ xX]\]|Run\s*:)/;
/** see skills/mstar-coding-behavior/references/comments.md - Negation words that turn a token mention into an absence assertion
 * ("no TBD/placeholder/TODO" in a constraints section states the rule rather
 * than marking a placeholder). */
const NEGATION_RE = /\b(?:no|not|without|none)\b/i;

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The six Goal Contract parts, in template order. A confirmed-field
 * change advances `goal_contract_revision` and requires the owner to confirm
 * it again. */
const GOAL_CONTRACT_PARTS = ["Goal", "Target users", "Expected behavior change", "Non-goals", "Success signals", "Assumptions"] as const;
const GOAL_CONTRACT_PART_LIST = GOAL_CONTRACT_PARTS.map((part) => `### ${part}`).join(", ");

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Contract freshness: the plan's revision admits only once the owner has
 * confirmed that same revision. A proposed confirmed-field change leaves the
 * two declarations out of step, and renewal writes the new identifier to both. */
function goalContractRevisionViolations(frontmatter: string): ValidationResult[] {
  let doc: JsonObject;
  try {
    doc = parseDocumentFrontmatter(frontmatter, "plan");
  } catch {
    return [];
  }
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Revision ids are TEXT and are
  // compared as text: a non-string declaration is the schema's refusal, never a
  // coerced value that could match another id, and trimming is only the blank test.
  const declared = typeof doc.goal_contract_revision === "string" ? doc.goal_contract_revision : "";
  const confirmed = typeof doc.goal_contract_confirmed_revision === "string" ? doc.goal_contract_confirmed_revision : "";
  if (declared.trim() === "" || confirmed.trim() === "" || declared === confirmed) return [];
  return [
    violation(
      "high",
      "lint.plan.goal-contract.stale",
      `Goal Contract revision ${quoteFrontmatterScalar(declared)} is not owner-confirmed \u2014 goal_contract_confirmed_revision still declares ${quoteFrontmatterScalar(confirmed)}`,
      `renew owner confirmation of ${quoteFrontmatterScalar(declared)}, then set goal_contract_confirmed_revision: ${quoteFrontmatterScalar(declared)} and goal_contract_confirmed_at to the confirmation date`,
    ),
  ];
}

/** see docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md - The revisions a capture record is compared with, read from the plan's
 * front matter — the one declaration surface; `null` means that block is unreadable, so no baseline exists to compare.
 * A revision is a baseline only once the owner confirmed it, so the state travels with it. The declared surface travels
 * too: only `visual` + `final` owes final capture records, while a nonvisual or nonfinal plan uses its own cadence
 * evidence contract. An omitted surface/cadence leaves the field empty, and the record check keeps proving structure. */
export type PlanEvidenceBaselines = {
  contractRevision: string;
  prototypeRevision: string;
  prototypeConfirmed: boolean;
  verificationSurface?: string;
  verificationCadence?: string;
};

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Report lint compares a scenario record with these values; without them the
 * same check proves structure only and cannot tell current evidence from stale. */
export function planEvidenceBaselines(planText: string): PlanEvidenceBaselines | null {
  try {
    const doc = parseDocumentFrontmatter(extractFrontmatterAndBody(planText).frontmatter, "plan");
    return {
      contractRevision: typeof doc.goal_contract_revision === "string" ? doc.goal_contract_revision : "",
      prototypeRevision: typeof doc.prototype_revision === "string" ? doc.prototype_revision : "",
      prototypeConfirmed: doc.prototype_confirmation === "owner-confirmed",
      verificationSurface: typeof doc.verification_surface === "string" ? doc.verification_surface : "",
      verificationCadence: typeof doc.verification_cadence === "string" ? doc.verification_cadence : "",
    };
  } catch {
    return null;
  }
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A contract part is filled by visible Markdown only: an HTML comment
 * (single- or multi-line) and a nested heading are structure, not content.
 * Returns the line's visible text and whether a comment stays open. */
function visibleMarkdown(line: string, inComment: boolean): { text: string; inComment: boolean } {
  let text = "";
  let rest = line;
  let open = inComment;
  for (;;) {
    if (open) {
      const end = rest.indexOf("-->");
      if (end === -1) return { text, inComment: true };
      rest = rest.slice(end + 3);
      open = false;
    } else {
      const begin = rest.indexOf("<!--");
      if (begin === -1) return { text: text + rest, inComment: false };
      text += rest.slice(0, begin);
      rest = rest.slice(begin + 4);
      open = true;
    }
  }
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A closing fence repeats the opening marker
 * character at least as many times as the opening run and carries no info string; a shorter run or the other marker is
 * literal text inside the fence, so a nested example cannot close the fence that contains it. */
function closesFence(line: string, fence: { marker: string; length: number }): boolean {
  // see docs/knowledge/conventions/plan-frontmatter-declarations.md - A closing fence is indented at most three
  // spaces: four make an indented code block, whose marker is content.
  const run = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
  return run !== undefined && run[0] === fence.marker && run.length >= fence.length;
}

/** see skills/mstar-coding-behavior/references/comments.md - The heading one visible Markdown line states: its ATX level and text,
 * with the optional closing `#` sequence removed (`### Goal ##` names `Goal`). A line that is no heading is not a heading. */
function atxHeading(text: string): { level: number; name: string } | null {
  const match = /^(#{1,6})\s+(.+)$/.exec(text);
  if (match === null) return null;
  const name = match[2]!.replace(/\s+#+\s*$/, "").trim();
  return name === "" ? null : { level: match[1]!.length, name };
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - One visible-text entry per body line, in source order:
 * a fence delimiter counts only outside a comment and outside the opposing fence, a fence hides its lines, a comment
 * delimiter inside a real fence is literal, and a four-space or tab indented code line is a sample rather than stated
 * content. One pass keeps these states from bleeding into each other, so neither a fenced, commented nor indented
 * example satisfies a check and none of them hides a visible one. Index alignment keeps `body[index].line` naming the
 * source line. */
function visibleBodyLines(body: ReadonlyArray<{ line: number; text: string }>): string[] {
  const visible: string[] = [];
  let inComment = false;
  let fence: { marker: string; length: number } | null = null;
  let inIndentedCode = false;
  let paragraphOpen = false;
  for (const item of body) {
    if (fence !== null) {
      if (closesFence(item.text, fence)) fence = null;
      visible.push("");
      paragraphOpen = false;
      continue;
    }
    const blank = item.text.trim() === "";
    const indented = /^(?: {4,}|\t)/.test(item.text);
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md - Four columns of indent open an indented
    // code block: its lines are content and it ends at the first line indented less, so its `## Task N` is no heading.
    if (inIndentedCode) {
      if (blank || indented) {
        visible.push("");
        continue;
      }
      inIndentedCode = false;
    }
    if (!inComment) {
      if (blank) {
        visible.push("");
        paragraphOpen = false;
        continue;
      }
      // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - An indented line opens code only outside an
      // open paragraph, because Markdown continues a paragraph instead of opening code. A list item stays prose at any
      // depth: a nested plan list is content the part states, not a sample.
      if (indented && !paragraphOpen && !/^(?:[-*+]|\d+[.)])\s/.test(item.text.trim())) {
        inIndentedCode = true;
        visible.push("");
        continue;
      }
    }
    const scanned = visibleMarkdown(item.text, inComment);
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md - An opener is indented at most three spaces;
    // four are an indented code block, so its marker neither opens nor closes a fence.
    const opener = /^ {0,3}(`{3,}|~{3,})/.exec(scanned.text)?.[1];
    if (opener !== undefined) {
      fence = { marker: opener[0]!, length: opener.length };
      inComment = false;
      visible.push("");
      paragraphOpen = false;
      continue;
    }
    inComment = scanned.inComment;
    const text = scanned.text.trim();
    visible.push(text);
    paragraphOpen = text !== "" && atxHeading(text) === null;
  }
  return visible;
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - One `## Goal Contract` section carrying the six parts,
 * visible in source order; the scanner is shared with criterion trace so both read the same visible text. */
function goalContractSectionViolations(
  body: ReadonlyArray<{ line: number; text: string }>,
  visible: readonly string[],
): ValidationResult[] {
  const sectionStarts = visible.flatMap((text, index) => {
    const heading = atxHeading(text);
    return heading !== null && heading.level === 2 && heading.name === "Goal Contract" ? [index] : [];
  });
  if (sectionStarts.length === 0) {
    return [
      violation(
        "high",
        "lint.plan.goal-contract.missing",
        `missing the ## Goal Contract section \u2014 the plan carries one section with the six parts: ${GOAL_CONTRACT_PART_LIST}`,
        "add a ## Goal Contract section and fill its six ### parts",
      ),
    ];
  }
  const violations: ValidationResult[] = [];
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - One visible section carries the contract, so a
  // second copy can never compete with it for the reader's intent.
  for (const extra of sectionStarts.slice(1)) {
    violations.push(
      violation(
        "high",
        "lint.plan.goal-contract.duplicate",
        `duplicate ## Goal Contract section at line ${body[extra]!.line} \u2014 the plan carries exactly one`,
        "remove the second ## Goal Contract section, or merge its intent into the first one",
      ),
    );
  }
  const parts = GOAL_CONTRACT_PARTS.map((name) => ({ name, present: false, filled: false }));
  let current: (typeof parts)[number] | null = null;
  for (const [offset, text] of visible.slice(sectionStarts[0]! + 1).entries()) {
    const line = body[sectionStarts[0]! + 1 + offset]!.line;
    const heading = atxHeading(text);
    if (heading !== null && heading.level <= 2) break;
    if (heading !== null && heading.level === 3) {
      const name = heading.name;
      const part = parts.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
      if (part === undefined) {
        // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The section carries the six named parts;
        // a peer heading is a different structure and could hide competing intent.
        violations.push(
          violation(
            "high",
            "lint.plan.goal-contract.heading",
            `unexpected heading "### ${name}" at line ${line} inside the Goal Contract \u2014 the section carries only ${GOAL_CONTRACT_PART_LIST}`,
            `remove "### ${name}" or move its content under one of: ${GOAL_CONTRACT_PART_LIST}`,
          ),
        );
        current = null;
        continue;
      }
      if (part.present) {
        violations.push(
          violation(
            "high",
            "lint.plan.goal-contract.duplicate",
            `duplicate Goal Contract part "### ${part.name}" at line ${line} \u2014 every part appears exactly once`,
            `consolidate the repeated "### ${part.name}" part into one`,
          ),
        );
      }
      part.present = true;
      current = part;
      continue;
    }
    // see skills/mstar-coding-behavior/references/comments.md - A nested heading opens structure inside a part; only text under it fills the part.
    if (current !== null && text !== "" && heading === null) current.filled = true;
  }
  for (const part of parts) {
    if (!part.present) {
      violations.push(
        violation(
          "high",
          "lint.plan.goal-contract.part",
          `missing Goal Contract part "### ${part.name}" \u2014 a complete contract carries ${GOAL_CONTRACT_PART_LIST}`,
          `add the "### ${part.name}" part with its text`,
        ),
      );
    } else if (!part.filled) {
      violations.push(
        violation(
          "high",
          "lint.plan.goal-contract.part",
          `Goal Contract part "### ${part.name}" is empty \u2014 every part states its content`,
          `write the content of "### ${part.name}" under its heading`,
        ),
      );
    }
  }
  return violations;
}

const ASYNC_VERIFICATION_FIELDS = ["base_sha", "bootstrap", "probe", "scenarios", "redaction"] as const;

/** One checkpoint declaration parsed from a visible `## Verification Checkpoints` section. Bullets,
 * headings, and table rows share this parse so plan admission and the verification runtime agree. */
export type CheckpointDeclaration = {
  id: string;
  body: string;
  goals: string[];
  probe: string | null;
  inSlice: string | null;
  deferred: string | null;
};

const CHECKPOINT_BULLET_RE = /^\s*[-*+]\s+(CP\d+)\s*:\s*(\S.*)$/i;
const CHECKPOINT_HEADING_RE = /^\s*#{3,6}\s+(CP\d+)\s*:?\s*(.*)$/i;
const CHECKPOINT_TABLE_RE = /^\s*\|\s*`?(CP\d+)`?\s*\|(.*)$/i;

/** see skills/mstar-phase-gates/references/verification.md - Parse each CP declaration form (bullet, heading,
 * table row) once. Goal references come from `goals=` when present, otherwise from any `G<N>` token in the
 * declaration so older plans keep their intent. */
export function parseCheckpointSection(lines: readonly string[]): CheckpointDeclaration[] {
  const declarations: CheckpointDeclaration[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "") continue;
    let rawId: string | null = null;
    let body = "";
    const bullet = CHECKPOINT_BULLET_RE.exec(line);
    if (bullet !== null) {
      rawId = bullet[1]!;
      body = bullet[2]!.trim();
    } else {
      const heading = CHECKPOINT_HEADING_RE.exec(line);
      if (heading !== null) {
        rawId = heading[1]!;
        body = heading[2]!.trim();
      } else {
        const table = CHECKPOINT_TABLE_RE.exec(line);
        if (table !== null) {
          rawId = table[1]!;
          body = table[2]!.replace(/\|\s*$/, "").trim();
        }
      }
    }
    if (rawId === null) continue;
    const goalsField = /\bgoals\s*=\s*([^;|]*)/i.exec(body);
    const goals = [...new Set((goalsField !== null ? goalsField[1]! : body).match(/\bG\d+\b/g) ?? [])].map((goal) => goal.toUpperCase());
    const probeMatch = /\bprobe\s*[=:]\s*([^;|]*)/i.exec(body);
    const inSliceMatch = /\bin[_-]?slice\s*=\s*([^;]*)/i.exec(body);
    const deferredMatch = /\bdeferred\s*=\s*([^;]*)/i.exec(body);
    declarations.push({
      id: rawId.toUpperCase(),
      body,
      goals,
      probe: probeMatch !== null ? probeMatch[1]!.trim() : null,
      inSlice: inSliceMatch?.[1]?.trim() || body || null,
      deferred: deferredMatch?.[1]?.trim() || null,
    });
  }
  return declarations;
}

/** see skills/mstar-phase-gates/references/verification.md - A cadence section must carry its required fields.
 * The section ends at the next level-1/2 heading; fenced, commented and guidance lines are already masked out. */
function level2Section(visible: readonly string[], name: string): string[] | null {
  const start = visible.findIndex((text) => {
    const heading = atxHeading(text);
    return heading !== null && heading.level === 2 && heading.name === name;
  });
  if (start === -1) return null;
  const lines: string[] = [];
  for (let index = start + 1; index < visible.length; index++) {
    const heading = atxHeading(visible[index]!);
    if (heading !== null && heading.level <= 2) break;
    const text = visible[index]!.trim();
    if (text !== "") lines.push(text);
  }
  return lines;
}

/** see skills/mstar-phase-gates/references/verification.md - Validate the declared cadence content in the plan body:
 * sync-checkpoint owes `## Verification Checkpoints`; async-sidecar owes `## Async Verification` with its five fields.
 * An invalid surface/cadence combination is already refused by the shared schema pass. */
function verificationCadenceViolations(visible: readonly string[], frontmatter: string): ValidationResult[] {
  let doc: JsonObject;
  try {
    doc = parseDocumentFrontmatter(frontmatter, "plan");
  } catch {
    return [];
  }
  const cadence = typeof doc.verification_cadence === "string" ? doc.verification_cadence : "";
  const surface = typeof doc.verification_surface === "string" ? doc.verification_surface : "";
  if (cadence === "external-e2e" || surface === "none") return [];
  if (cadence === "sync-checkpoint") {
    const section = level2Section(visible, "Verification Checkpoints");
    if (section === null) {
      return [
        violation(
          "high",
          "lint.plan.verification.section",
          "verification_cadence: sync-checkpoint requires a ## Verification Checkpoints section \u2014 declare each Verification Checkpoint at a high-risk pivot boundary",
          "add a ## Verification Checkpoints section with slice boundary, probe, gated dependents, In-slice claims and Deferred-to-later-CP exclusions, or set verification_cadence: final",
        ),
      ];
    }
    const declarations = parseCheckpointSection(section);
    const hasCheckpoint = declarations.some((decl) => {
      if (decl.goals.length === 0 || decl.probe === null) return false;
      const probeValue = decl.probe.trim();
      return probeValue !== "" && !/^<.*>$|^\[.*\]$/.test(probeValue);
    });
    if (!hasCheckpoint) {
      return [
        violation(
          "high",
          "lint.plan.verification.section",
          "## Verification Checkpoints has no complete Verification Checkpoint record \u2014 declare at least one `- CP<N>: goals=G<N>; probe=<...>` list item or set verification_cadence: final",
          "replace the section guidance with one `- CP<N>: goals=G<N>; probe=<observed probe and expected vs disproving observation>` list item per Verification Checkpoint",
        ),
      ];
    }
    const goalSection = level2Section(visible, "Goal Contract");
    if (goalSection === null) return [];
    const declaredGoals = new Set(declaredGoalIdsFromLines(goalSection));
    const goalViolations: ValidationResult[] = [];
    for (const decl of declarations) {
      for (const goal of decl.goals) {
        if (declaredGoals.has(goal)) continue;
        goalViolations.push(
          violation(
            "high",
            "lint.plan.verification.checkpoint-goal",
            `Verification checkpoint ${decl.id} references goal ${goal} that is not declared in ## Goal Contract`,
            `declare "- ${goal}: <outcome>" under ### Expected behavior change or ### Success signals in ## Goal Contract, or correct the ${decl.id} goal reference`,
          ),
        );
      }
    }
    return goalViolations;
  }
  if (cadence === "async-sidecar") {
    const section = level2Section(visible, "Async Verification");
    if (section === null) {
      return [
        violation(
          "high",
          "lint.plan.verification.section",
          "verification_cadence: async-sidecar requires a ## Async Verification section \u2014 declare base_sha, bootstrap, probe, scenarios and redaction",
          "add a ## Async Verification section with its required fields, or set verification_cadence: final",
        ),
      ];
    }
    return ASYNC_VERIFICATION_FIELDS.flatMap((field) => {
      const declaration = new RegExp(`^\\s*(?:[-*+]\\s+)?(?:\\*\\*)?${field}(?:\\*\\*)?\\s*:\\s*(.*)$`);
      const declared = section.some((line) => {
        const match = declaration.exec(line);
        if (match === null) return false;
        const value = match[1]!.trim();
        return value !== "" && !/^<.*>$|^\[.*\]$/.test(value);
      });
      if (declared) return [];
      return [
        violation(
          "high",
          "lint.plan.verification.field",
          `## Async Verification is missing or has an empty required field "${field}" \u2014 async-sidecar must declare ${ASYNC_VERIFICATION_FIELDS.join(", ")}`,
          `add "${field}: <concrete value>" on its own line under ## Async Verification (see mstar-phase-gates/references/verification.md \u00a7 async-sidecar)`,
        ),
      ];
    });
  }
  return [];
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The six criterion columns, in order; the header is
 * identified by name so a reworded or reordered column is a malformed table, never a silent column shift. */
const TRACE_COLUMNS = ["ID", "Contract revision", "Goal items", "Evidence type", "Prototype revision", "Definition"] as const;
const TRACE_COLUMN_LIST = TRACE_COLUMNS.join(", ");
const TRACE_SEPARATOR_ROW = `| ${TRACE_COLUMNS.map(() => "---").join(" | ")} |`;
/** see https://spec.commonmark.org/0.31.2/#tables - A header alone is a
 * paragraph of pipe-delimited text; the delimiter row is what makes it a table. */
const TRACE_SEPARATOR_REFUSAL: Readonly<Record<Exclude<TableSeparator, "valid">, { message: string; fix: string }>> = {
  missing: {
    message: "## Acceptance Criteria header is followed by no separator row \u2014 a Markdown table needs a delimiter row directly below its header",
    fix: `add the separator row ${TRACE_SEPARATOR_ROW} directly below the header`,
  },
  malformed: {
    message: "## Acceptance Criteria separator row is malformed \u2014 every cell needs at least three dashes, like | --- |",
    fix: `rewrite the separator row as ${TRACE_SEPARATOR_ROW}`,
  },
  "width-mismatch": {
    message: `## Acceptance Criteria separator row has a different cell count than the header \u2014 a delimiter row carries one cell per column (${TRACE_COLUMNS.length})`,
    fix: `rewrite the separator row as ${TRACE_SEPARATOR_ROW}`,
  },
};
const TRACE_EVIDENCE_TYPES: Readonly<Record<string, true>> = {
  "hermetic-e2e": true,
  "contract-integration": true,
  "invariant-unit": true,
  trace: true,
  "screenshot/video": true,
  "manual checklist": true,
};
const TRACE_EVIDENCE_LIST = "hermetic-e2e, contract-integration, invariant-unit, trace, screenshot/video, manual checklist";
const TRACE_NONVISUAL_EVIDENCE_LIST = "hermetic-e2e, contract-integration, invariant-unit, trace or manual checklist";
const TRACE_GOAL_PARTS: Readonly<Record<string, true>> = { "expected behavior change": true, "success signals": true };
/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A goal item is DECLARED by its own list item,
 * never by a prose mention, so "- **G2:** supersedes G1" declares G2 alone and a criterion can only map a declared id. */
const TRACE_GOAL_DECLARATION_RE = /^(?:[-*+]|\d+[.)])\s+\*{0,2}G(\d+)(?![\w-])/;

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Goal ids declared as list items
 * anywhere inside `## Goal Contract`; checkpoint goal references resolve against this universe. */
export function declaredGoalIdsFromLines(lines: readonly string[]): string[] {
  const goals = new Set<string>();
  for (const rawLine of lines) {
    const declared = TRACE_GOAL_DECLARATION_RE.exec(rawLine.trim());
    if (declared !== null) goals.add(`G${declared[1]!}`);
  }
  return [...goals].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}
/** see packages/engine/src/domains/run/compass.ts - Task recognition matches the SDD consumers' `^#+[ \t]+Task[ \t]+\d+`
 * on the trimmed heading text: any number of leading `#` is a heading there, and the number run ends at the first
 * non-digit, so `## Task 1_setup` is task 1 for SDD and a task block here. */
const TRACE_TASK_HEADING_RE = /^#+[ \t]+Task[ \t]+\d+/;
const TRACE_SATISFIES_RE = /^Satisfies:\s*(.*)$/;

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - The goal items the contract enumerates in Expected
 * behavior change and Success signals, numerically sorted for a deterministic report. `null` when no visible contract
 * section exists: its own refusal owns the fix, and no goal universe means coverage cannot be judged. */
function contractGoalItems(visible: readonly string[]): string[] | null {
  const start = visible.findIndex((text) => {
    const heading = atxHeading(text);
    return heading !== null && heading.level === 2 && heading.name === "Goal Contract";
  });
  if (start < 0) return null;
  const goals = new Set<string>();
  let part = "";
  for (const text of visible.slice(start + 1)) {
    const heading = atxHeading(text);
    if (heading !== null) {
      if (heading.level <= 2) break;
      if (heading.level === 3) part = heading.name.toLowerCase();
      continue;
    }
    if (TRACE_GOAL_PARTS[part] !== true) continue;
    const declared = TRACE_GOAL_DECLARATION_RE.exec(text);
    if (declared !== null) goals.add(`G${declared[1]!}`);
  }
  return [...goals].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - One task block's declared criteria, read from the
 * visible `Satisfies:` line inside the block. A fenced or commented line is not a declaration. */
export type PlanTaskBlock = { number: number; name: string; satisfies: string[] | null; start: number; end: number };

/** The one visible trace of a plan's body: source lines numbered as the document's own, their visible Markdown text,
 * and every task block in source order. Admission and every consumer that slices a task out of the same plan read this
 * single parse, so an indented, commented or fenced declaration means the same thing to all of them.
 * see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md */
export type PlanTaskTrace = {
  body: ReadonlyArray<{ line: number; text: string }>;
  visible: readonly string[];
  tasks: readonly PlanTaskBlock[];
};

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Criterion trace over one plan text: the visible
 * body it admits and the task blocks it traces. */
export function planTaskTrace(planText: string): PlanTaskTrace {
  const extraction = extractFrontmatterAndBody(planText);
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md - The body opens after the front
  // matter's closing fence, so the newline count before it is its 0-based line index.
  const start = (planText.slice(0, planText.length - extraction.body.length).match(/\n/g) ?? []).length;
  const texts = extraction.body.split(/\r?\n/);
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md - The final record belongs to the
  // closing newline, never to a line of its own.
  if (texts.at(-1) === "") texts.pop();
  const body = texts.map((text, index) => ({ line: start + index + 1, text }));
  const visible = visibleBodyLines(body);
  const tasks: PlanTaskBlock[] = [];
  for (let index = 0; index < visible.length; index++) {
    const line = visible[index]!;
    if (!TRACE_TASK_HEADING_RE.test(line)) continue;
    const name = atxHeading(line)?.name ?? line.replace(/^#+[ \t]+/, "").trim();
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md - A block ends where the next task begins, at
    // whatever level that task heading is: SDD slices a brief the same way, so a nested heading opens no new task.
    let end = index + 1;
    while (end < visible.length && !TRACE_TASK_HEADING_RE.test(visible[end]!)) end++;
    let satisfies: string[] | null = null;
    for (let inner = index + 1; inner < end; inner++) {
      const match = TRACE_SATISFIES_RE.exec(visible[inner]!);
      if (match === null) continue;
      satisfies = match[1]!
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id !== "");
      break;
    }
    tasks.push({ number: Number(/[0-9]+/.exec(line)![0]), name, satisfies, start: index, end });
  }
  return { body, visible, tasks };
}

const ROLLOUT_PLACEHOLDER_VALUE_RE =
  /^\(?\s*(?:n\/a|tbd|todo|none|not\s+applicable|not\s+required|out\s+of\s+scope|deferred|skipped|omitted)\s*\)?\s*[.!]*\s*$/i;
const ROLLBACK_HEADING_RE = /^rollback(?:\s+probe)?$/i;
const ROLLBACK_FIELD_RE = /^rollback(?:\s+probe)?\s*:\s*(.*)$/i;
const ATF_HEADING_RE = /^ability[- ]to[- ]fail(?:\s+(?:proof|probe|plan))?$/i;
const ATF_FIELD_RE = /^ability[- ]to[- ]fail(?:\s+(?:proof|probe|plan))?\s*:\s*(.*)$/i;
const STRUCTURED_PROBE_FIELD_RE = /^(?:probe|command|run|expected|verify)\s*:\s*(.*)$/i;
const INLINE_CODE_SPAN_RE = /`([^`]+)`/g;

/** see docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md - Strip whole-field or label-local
 * inline emphasis before matching `:`, so `**Rollback probe: ...**`, `- **Rollback probe:** N/A`,
 * `- **Rollback probe**: N/A`, and plain labels normalize to one shape without touching the field value. */
function normalizeLabeledLine(raw: string): string {
  const withoutBullet = raw.replace(/^[-*+]\s+/, "").trim();
  const unwrapped = withoutBullet.replace(/^(\*{1,2})([^*]+)\1$/, "$2").trim();
  return unwrapped.replace(/^([*`]{1,2})([^:`*]+?)(:?\1)(\s*:?)/, (_match, _mark, label, tail, after) => {
    if (tail.startsWith(":")) return `${label.trim()}:`;
    if (after.includes(":")) return `${label.trim()}:`;
    return _match;
  });
}

/** see docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md - Pure structural check for
 * rollout_safety probes outside Non-goals (zero prose regexes): accepts either (a) a dedicated Rollback Probe /
 * Ability-to-Fail section containing at least one non-placeholder structured field (`Probe:`/`Command:`/`Run:`/
 * `Expected:`/`Verify:` or the tier label) or inline code span, or (b) an explicit labeled field (`Rollback probe:`
 * or `Ability-to-Fail:`) outside Non-goals. Rejects free-form prose and exact placeholder values. */
function hasRolloutProbeDeclaration(
  visible: readonly string[],
  headingRe: RegExp,
  fieldRe: RegExp,
): boolean {
  let nonGoalsLevel: number | null = null;
  let probeSectionLevel: number | null = null;
  const isConcreteValue = (value: string): boolean => {
    const trimmed = value.trim();
    if (trimmed === "" || ROLLOUT_PLACEHOLDER_VALUE_RE.test(trimmed)) return false;
    return trimmed.replace(/[`_*()[\]{}.,;:'"<> -]/g, "").length >= 3;
  };
  for (const raw of visible) {
    const heading = atxHeading(raw);
    if (heading !== null) {
      if (nonGoalsLevel !== null && heading.level <= nonGoalsLevel) nonGoalsLevel = null;
      if (probeSectionLevel !== null && heading.level <= probeSectionLevel) probeSectionLevel = null;
      if (/^non[- ]goals$/i.test(heading.name)) {
        nonGoalsLevel = heading.level;
      } else if (nonGoalsLevel === null && headingRe.test(heading.name)) {
        probeSectionLevel = heading.level;
      }
      continue;
    }
    if (nonGoalsLevel !== null || raw === "") continue;
    if (probeSectionLevel !== null) {
      const normalized = normalizeLabeledLine(raw);
      const sectionField = fieldRe.exec(normalized) ?? STRUCTURED_PROBE_FIELD_RE.exec(normalized);
      if (sectionField !== null) {
        if (isConcreteValue(sectionField[1]!)) return true;
        continue;
      }
      for (const code of raw.matchAll(INLINE_CODE_SPAN_RE)) {
        if (isConcreteValue(code[1]!)) return true;
      }
      continue;
    }
    // see packages/engine/src/kernel/markdown-table.ts - Accept table rows with or without a trailing pipe.
    const cells = raw.startsWith("|")
      ? raw.slice(1, raw.endsWith("|") ? -1 : undefined).split("|").map((cell) => normalizeLabeledLine(cell))
      : [normalizeLabeledLine(raw)];
    for (const cell of cells) {
      const match = fieldRe.exec(cell);
      if (match !== null && isConcreteValue(match[1]!)) return true;
    }
  }
  return false;
}

/** see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Criterion and task trace: every criterion row names
 * the confirmed contract revision, at least one enumerated goal item and exactly one evidence type; every goal item is
 * served by a criterion; every task names only declared criteria. A visible contract always owes an enumerated goal
 * universe and a criterion table, so neither prose-only contract locks an untraced plan; only a plan with no contract
 * section keeps the trace check inert, because that contract refusal owns the fix. */
function goalTraceViolations(
  trace: PlanTaskTrace,
  frontmatter: string,
): ValidationResult[] {
  const goals = contractGoalItems(trace.visible);
  if (goals === null) return [];
  const table = compassTable(trace.visible, "Acceptance Criteria", trace.body.map((item) => item.text));
  const tasks = trace.tasks;
  const violations: ValidationResult[] = [];
  let declaredRevision = "";
  let declaredPrototype = "";
  let prototypeConfirmed = false;
  let declaredSurface = "";
  let declaredRolloutSafety = "";
  try {
    const doc = parseDocumentFrontmatter(frontmatter, "plan");
    if (typeof doc.goal_contract_revision === "string" && doc.goal_contract_revision.trim() !== "") {
      declaredRevision = doc.goal_contract_revision;
    }
    // see docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md - the prototype revision is TEXT and is
    // compared as text; a non-string declaration is the schema's refusal, never a coerced value.
    declaredPrototype = typeof doc.prototype_revision === "string" ? doc.prototype_revision.trim() : "";
    prototypeConfirmed = doc.prototype_confirmation === "owner-confirmed";
    declaredSurface = typeof doc.verification_surface === "string" ? doc.verification_surface : "";
    declaredRolloutSafety = typeof doc.rollout_safety === "string" ? doc.rollout_safety : "";
  } catch {
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md - The schema refusal owns an unreadable fence.
  }
  const goalList = goals.join(", ");
  const goalsDeclared = goals.length > 0;
  if (!goalsDeclared) {
    violations.push(
      violation(
        "high",
        "lint.plan.trace.enumeration",
        "## Goal Contract enumerates no goal item \u2014 every plan enumerates its goal items as G<N> list items in ### Expected behavior change or ### Success signals",
        `list each goal item as "- G1: <outcome>" under ### Expected behavior change or ### Success signals`,
      ),
    );
  }
  const declaredIds = new Set<string>();
  const covered = new Set<string>();
  const evidenceTypes = new Set<string>();
  let headerValid = false;
  let visualRows = 0;
  if (table === null) {
    violations.push(
      violation(
        "high",
        "lint.plan.trace.table",
        `missing the ## Acceptance Criteria table \u2014 criteria declare ${TRACE_COLUMN_LIST}`,
        "add a ## Acceptance Criteria table with the six columns in order and one row per criterion",
      ),
    );
  } else if (
    table.header.length !== TRACE_COLUMNS.length ||
    table.header.some((cell, index) => cellText(cell) !== TRACE_COLUMNS[index])
  ) {
    violations.push(
      violation(
        "high",
        "lint.plan.trace.table",
        `## Acceptance Criteria must carry exactly these six columns in order: ${TRACE_COLUMN_LIST} \u2014 found: ${table.header.map(cellText).join(", ") || "no header row"}`,
        `rewrite the header as | ${TRACE_COLUMNS.join(" | ")} |`,
      ),
    );
  } else if (table.separator !== "valid") {
    // see https://spec.commonmark.org/0.31.2/#tables - The delimiter row is what makes the header a table; without it
    // every reader sees a paragraph of pipe-delimited text.
    const refusal = TRACE_SEPARATOR_REFUSAL[table.separator];
    violations.push(violation("high", "lint.plan.trace.table", refusal.message, refusal.fix));
  } else {
    headerValid = true;
    for (const [offset, cells] of table.rows.entries()) {
      const row = offset + 2;
      if (cells.length !== TRACE_COLUMNS.length) {
        violations.push(
          violation(
            "high",
            "lint.plan.trace.table",
            `criterion row ${row} has ${cells.length} cells \u2014 every row carries the six columns in order: ${TRACE_COLUMN_LIST}`,
            "rewrite the row with one value per column",
          ),
        );
        continue;
      }
      const id = cellText(cells[0]!);
      const label = id === "" ? `criterion row ${row}` : `criterion ${id}`;
      if (id === "") {
        violations.push(
          violation("high", "lint.plan.trace.criterion", `criterion row ${row} has no ID`, "give the criterion a stable id in the ID column"),
        );
      } else if (declaredIds.has(id)) {
        violations.push(
          violation(
            "high",
            "lint.plan.trace.criterion",
            `duplicate criterion id "${id}" \u2014 every criterion id is stable and unique`,
            `merge the repeated "${id}" rows into one row or rename the second criterion`,
          ),
        );
      } else {
        declaredIds.add(id);
      }
      const revision = cellText(cells[1]!);
      if (declaredRevision !== "" && revision !== declaredRevision) {
        violations.push(
          violation(
            "high",
            "lint.plan.trace.revision",
            `${label} declares contract revision "${revision}" but the plan declares "${declaredRevision}"`,
            `set the ${label} Contract revision cell to "${declaredRevision}"`,
          ),
        );
      }
      const goalIds = cellText(cells[2]!)
        .split(",")
        .map((goal) => goal.trim())
        .filter((goal) => goal !== "");
      if (goalIds.length === 0) {
        violations.push(
          violation(
            "high",
            "lint.plan.trace.goal",
            `${label} names no goal item \u2014 every criterion serves at least one enumerated G<N>`,
            `name the goal item the ${label} serves in its Goal items cell`,
          ),
        );
      }
      for (const goal of goalIds) {
        // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - An empty enumeration is one root refusal:
        // reporting each named goal as unknown would repeat it per row.
        if (!goalsDeclared) continue;
        if (!goals.includes(goal)) {
          violations.push(
            violation(
              "high",
              "lint.plan.trace.goal",
              `${label} names unknown goal item "${goal}" \u2014 the Goal Contract enumerates ${goalList}`,
              `use one of ${goalList}, or enumerate "${goal}" in the Goal Contract during Prepare`,
            ),
          );
        } else {
          covered.add(goal);
        }
      }
      const evidence = cellText(cells[3]!);
      if (evidence === "") {
        violations.push(
          violation(
            "high",
            "lint.plan.trace.evidence",
            `${label} has no evidence type \u2014 name exactly one of ${TRACE_EVIDENCE_LIST}`,
            `name one evidence type for ${label}: ${TRACE_EVIDENCE_LIST}`,
          ),
        );
      } else if (TRACE_EVIDENCE_TYPES[evidence] !== true) {
        const isLegacyTest = evidence === "test";
        violations.push(
          violation(
            "high",
            "lint.plan.trace.evidence",
            isLegacyTest
              ? `${label} declares retired evidence type "test" \u2014 replace it with hermetic-e2e, contract-integration or invariant-unit (full enum: ${TRACE_EVIDENCE_LIST})`
              : `${label} declares invalid evidence type "${evidence}" \u2014 the enum is exactly ${TRACE_EVIDENCE_LIST}`,
            isLegacyTest
              ? `replace "test" with hermetic-e2e, contract-integration or invariant-unit (or another value from ${TRACE_EVIDENCE_LIST})`
              : `replace "${evidence}" with one of ${TRACE_EVIDENCE_LIST}`,
          ),
        );
      } else {
        evidenceTypes.add(evidence);
        // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A visual criterion names the confirmed
        // prototype revision it is judged against, so a capture is never judged against plan prose; every other
        // criterion records N/A in the same column.
        const prototype = cellText(cells[4]!);
        if (evidence === "screenshot/video") {
          visualRows += 1;
          // see docs/adr/implemented/process/2026-12-17-four-layer-skill-os.md - A capture exists only under the
          // owner-confirmed visual surface; another declared surface owes no capture task, so the row refuses.
          if (declaredSurface !== "visual") {
            const found = declaredSurface === "" ? "(none)" : `"${declaredSurface}"`;
            violations.push(
              violation(
                "high",
                "lint.plan.prototype.mode",
                `${label} declares evidence type "screenshot/video" but verification_surface is ${found} \u2014 a screenshot or video criterion is judged only under the owner-confirmed visual surface`,
                `set verification_surface: visual with verification_confirmation: owner-confirmed and follow its declared cadence's evidence contract (final runs the local capture task; sync-checkpoint/async-sidecar record the observation in their packet or paired evidence), or change the ${label} evidence type to ${TRACE_NONVISUAL_EVIDENCE_LIST}`,
              ),
            );
          }
          if (declaredPrototype !== "" && prototype !== declaredPrototype) {
            violations.push(
              violation(
                "high",
                "lint.plan.prototype.criterion",
                `${label} names prototype revision ${prototype === "" ? "(none)" : `"${prototype}"`} but the plan declares "${declaredPrototype}"`,
                `set the ${label} Prototype revision cell to "${declaredPrototype}"`,
              ),
            );
          }
        } else if (prototype !== "N/A") {
          violations.push(
            violation(
              "high",
              "lint.plan.prototype.nonvisual",
              `${label} declares evidence type "${evidence}" so it names no prototype revision \u2014 a nonvisual criterion keeps N/A`,
              `set the ${label} Prototype revision cell to N/A`,
            ),
          );
        }
      }
      // see https://spec.commonmark.org/0.31.2/#code-spans - a code span keeps its contents verbatim, so a backtick-delimited space is a blank Definition too.
      if (cellText(cells[5]!).trim() === "") {
        violations.push(
          violation(
            "high",
            "lint.plan.trace.definition",
            `${label} has no definition \u2014 the Definition column states the criterion prose`,
            `write the ${label} prose in its Definition column`,
          ),
        );
      }
    }
  }
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Prototype admission: a declared revision is the
  // baseline a capture is judged against, whatever frontend mode the plan declares, so an unconfirmed declaration is
  // refused on its own; a plan that judges a capture likewise owes a declared revision. The refusal names the
  // declaration to add, never a revision to invent.
  if (declaredPrototype !== "" && !prototypeConfirmed) {
    violations.push(
      violation(
        "high",
        "lint.plan.prototype.confirmation",
        `prototype_revision "${declaredPrototype}" is not owner-confirmed \u2014 a capture is judged only against a revision the owner confirmed`,
        `confirm "${declaredPrototype}" with the owner, then set prototype_confirmation: owner-confirmed`,
      ),
    );
  } else if (headerValid && visualRows > 0 && declaredPrototype === "") {
    violations.push(
      violation(
        "high",
        "lint.plan.prototype.declaration",
        `${visualRows === 1 ? "a criterion declares" : `${visualRows} criteria declare`} evidence type screenshot/video but the plan declares no prototype_revision \u2014 every capture is judged against a confirmed prototype revision`,
        "confirm the prototype revision with the owner, then add prototype_revision: <revision> and prototype_confirmation: owner-confirmed to the plan front matter",
      ),
    );
  }
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Coverage is judged only from a parsed table: a
  // missing or malformed header is one table violation, not one uncovered goal per row.
  if (headerValid) {
    for (const goal of goals) {
      if (covered.has(goal)) continue;
      violations.push(
        violation(
          "high",
          "lint.plan.trace.uncovered",
          `goal item ${goal} has no criterion \u2014 every enumerated goal item is served by at least one criterion row`,
          `add a criterion row serving ${goal}, or remove ${goal} from the Goal Contract during Prepare`,
        ),
      );
    }
    // see docs/adr/implemented/process/2026-12-25-blackbox-contract-e2e-testing.md - Enforce declared rollout_safety
    // against parsed AC evidence types and concrete rollback / Ability-to-Fail probe declarations outside Non-goals.
    if (declaredRolloutSafety === "feature-flagged") {
      if (!evidenceTypes.has("hermetic-e2e")) {
        violations.push(
          violation(
            "high",
            "lint.plan.rollout-safety.evidence",
            `rollout_safety "feature-flagged" requires at least one hermetic-e2e criterion covering the flagged path and default-off isolation`,
            `add a hermetic-e2e row to ## Acceptance Criteria, or change rollout_safety to match the declared verification`,
          ),
        );
      }
    } else if (declaredRolloutSafety === "reversible-migration") {
      if (!evidenceTypes.has("contract-integration")) {
        violations.push(
          violation(
            "high",
            "lint.plan.rollout-safety.evidence",
            `rollout_safety "reversible-migration" requires at least one contract-integration criterion across the old/new boundary`,
            `add a contract-integration row to ## Acceptance Criteria, or update rollout_safety`,
          ),
        );
      }
      if (!hasRolloutProbeDeclaration(trace.visible, ROLLBACK_HEADING_RE, ROLLBACK_FIELD_RE)) {
        violations.push(
          violation(
            "high",
            "lint.plan.rollout-safety.evidence",
            `rollout_safety "reversible-migration" requires a documented rollback probe outside Non-goals`,
            `add a "## Rollback Probe" section with a structured line ("Probe:", "Command:", "Run:", "Expected:", "Verify:", or inline command backticks), or a "Rollback probe: <concrete>" field outside Non-goals (placeholders N/A, TBD, TODO, none, out of scope, deferred, skipped, omitted are rejected)`,
          ),
        );
      }
    } else if (declaredRolloutSafety === "irreversible-contract") {
      if (!evidenceTypes.has("contract-integration") || !evidenceTypes.has("hermetic-e2e")) {
        const missing = [
          ...(!evidenceTypes.has("contract-integration") ? ["contract-integration"] : []),
          ...(!evidenceTypes.has("hermetic-e2e") ? ["hermetic-e2e"] : []),
        ].join(" and ");
        violations.push(
          violation(
            "high",
            "lint.plan.rollout-safety.evidence",
            `rollout_safety "irreversible-contract" requires both contract-integration and hermetic-e2e criteria (missing: ${missing})`,
            `add ${missing} rows to ## Acceptance Criteria, or lower rollout_safety only if rollback is genuinely reversible`,
          ),
        );
      }
      if (!hasRolloutProbeDeclaration(trace.visible, ATF_HEADING_RE, ATF_FIELD_RE)) {
        violations.push(
          violation(
            "high",
            "lint.plan.rollout-safety.evidence",
            `rollout_safety "irreversible-contract" requires an explicit Ability-to-Fail proof declaration outside Non-goals`,
            `add a "## Ability-to-Fail" section with a structured line ("Probe:", "Command:", "Run:", "Expected:", "Verify:", or inline command backticks), or an "Ability-to-Fail: <concrete>" field outside Non-goals (placeholders N/A, TBD, TODO, none, out of scope, deferred, skipped, omitted are rejected)`,
          ),
        );
      }
    }
  }
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - A task number addresses exactly one block: a
  // duplicate can be neither dispatched nor tracked as its own unit, so admission refuses it with both headings.
  const seenTasks = new Map<number, PlanTaskBlock>();
  for (const task of tasks) {
    const first = seenTasks.get(task.number);
    if (first === undefined) {
      seenTasks.set(task.number, task);
      continue;
    }
    violations.push(
      violation(
        "high",
        "lint.plan.trace.task",
        `Task ${task.number} is declared twice \u2014 "${first.name}" at line ${trace.body[first.start]!.line} and "${task.name}" at line ${trace.body[task.start]!.line}; one number cannot address both blocks`,
        `renumber one of the two Task ${task.number} headings so every task number is unique`,
      ),
    );
  }
  for (const task of tasks) {
    if (task.satisfies === null) {
      violations.push(
        violation(
          "high",
          "lint.plan.trace.task",
          `task "${task.name}" has no Satisfies line \u2014 every task names the criteria it satisfies`,
          `add "Satisfies: <criterion ids>" to task "${task.name}"`,
        ),
      );
      continue;
    }
    if (task.satisfies.length === 0) {
      violations.push(
        violation(
          "high",
          "lint.plan.trace.task",
          `task "${task.name}" names no criterion \u2014 every task names at least one criterion it satisfies`,
          `name at least one declared criterion on the Satisfies line of task "${task.name}"`,
        ),
      );
      continue;
    }
    if (!headerValid) continue;
    for (const id of task.satisfies) {
      if (declaredIds.has(id)) continue;
      violations.push(
        violation(
          "high",
          "lint.plan.trace.satisfies",
          `task "${task.name}" names unknown criterion "${id}" \u2014 not declared in ## Acceptance Criteria`,
          `declare "${id}" in ## Acceptance Criteria, or name a declared criterion on the task's Satisfies line`,
        ),
      );
    }
  }
  return violations;
}

/** see skills/mstar-coding-behavior/references/comments.md - Strip inline code spans (backticks) so `...` / tokens inside code are
 * exempt — file lists like `src/{core,path,...}.ts` are legitimate. */
function stripInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, " ");
}

/**
 * Plan quality bar — placeholder scan (mstar-artifacts
 * `references/plan-quality-bar.md` § Quality checklist + `templates/
 * plan.main.md` self-review "Placeholder scan: no TBD"). Every placeholder
 * token found becomes one `lint.plan-quality.placeholder` violation whose
 * message lists the token and location.
 *
 * Heuristic (documented, conservative):
 * - tokens: `TBD`, `TODO`, `TBA` (case-insensitive, word-boundary, plural
 * forms included) and the prose ellipsis `...`. One finding per line per
 * token (a line with two TBDs yields one finding).
 * - negation guard: a token preceded by a negation word (`no/not/without/
 * none`) in the same segment (split at `(`/`[`/`{`/`.`/`;`/`,`/line
 * start) is an absence assertion ("no TBD/placeholder/TODO" states the
 * rule), not a placeholder — not flagged.
 * - exemptions: fenced code blocks (```` ``` ```` / `~~~`) and inline code
 * spans are skipped — `...` in a file-list or example is not a placeholder;
 * a leading `---`-fenced frontmatter block is skipped too (a plan's
 * `status: Todo` value is not a placeholder — issue #499 item 5); a
 * lifecycle `Todo` anywhere (capital T, lower `odo`) is domain state, while
 * upper-case `TODO`/`TBD`/`TBA` still fail.
 * - verification set: a Files entry on a mapped code surface that names
 * none of that surface's mapped commands yields
 * `lint.plan-quality.verification-set` (surface map in
 * `plan-quality-bar.md` § Verification gates). Fenced examples and the
 * frontmatter block are not read, so a fenced entry adds no surface and a
 * fenced command satisfies no check.
 * - out of scope (judgment stays prompt): "add tests" without code, and
 * `FIXME`/`XXX` code markers.
 */
export function planQualityBar(planText: string, options?: PlanQualityOptions): PlanQualityResult {
  const findings: PlanQualityFinding[] = [];
  const violations: ValidationResult[] = [];
  // The front-matter boundary is discovered exactly once, here: the schema
  // check validates the extracted block and the body scan starts after it —
  // an unterminated fence never triggers a second walk of the document.
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  const extraction = extractFrontmatterAndBody(planText);
  // Plan schema check (document-schema.ts PLAN_SCHEMA): missing, unknown and
  // invalid plan front-matter fields are reported first under the lint
  // namespace. With no closed fence the whole document is the body, so an
  // unclosed fence is scanned as body exactly as before, and line numbers
  // stay the file's own (the body's start line is the newline count before
  // it, never a second fence search).
  // see docs/knowledge/conventions/plan-frontmatter-declarations.md
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - This shared pass also refuses a declared but
  // blank prototype_revision under every mode, so a direct planQualityBar caller shares the schema's nonblank rule.
  for (const schemaViolation of validateDocumentFrontmatterExtraction("plan", extraction, "plan").violations) {
    violations.push({
      ...schemaViolation,
      code: schemaViolation.code.replace(/^document\.frontmatter\./, "lint.plan.frontmatter."),
    });
  }
  const trace = planTaskTrace(planText);
  let inFence = false;
  // see skills/mstar-coding-behavior/references/comments.md - Body lines outside fences and frontmatter: the verification-set pass reads
  // only these, so a fenced example can neither add a surface nor supply a check.
  const bodyLines: string[] = [];
  for (const { line, text } of trace.body) {
    const trimmed = text.trim();
    if (/^```/.test(trimmed) || /^~~~/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    bodyLines.push(text);
    const stripped = stripInlineCode(text);
 // see skills/mstar-coding-behavior/references/comments.md - Negation guard: "no TBD/placeholder/TODO" asserts absence (a mention
 // of the rule), not a placeholder. A negation word earlier in the same
 // segment (split at `(`/`[`/`{`/`.`/`;`/`,`/line start) suppresses the
 // finding — the comma split keeps "no TBD yet, and TODO items remain"
     // flagging TODO.
    const segmentStartBefore = (index: number) =>
      Math.max(
        stripped.lastIndexOf("(", index - 1),
        stripped.lastIndexOf("[", index - 1),
        stripped.lastIndexOf("{", index - 1),
        stripped.lastIndexOf(".", index - 1),
        stripped.lastIndexOf(";", index - 1),
        stripped.lastIndexOf(",", index - 1),
      );
 // see skills/mstar-coding-behavior/references/comments.md - Every placeholder on the line is checked — a negated first token must
 // not hide a later unnegated one ("no TBD yet, and TODO remains").
    let token: string | null = null;
    for (const wordMatch of stripped.matchAll(PLACEHOLDER_TOKEN_RE)) {
      if (wordMatch.index === undefined) continue;
      // see skills/mstar-coding-behavior/references/comments.md - A lifecycle `Todo` (capital T, lower odo) is domain state, not a
      // placeholder; only the upper-case token fails.
      if (wordMatch[0] === "Todo") continue;
      const negated = NEGATION_RE.test(stripped.slice(segmentStartBefore(wordMatch.index) + 1, wordMatch.index));
      if (!negated) {
        token = wordMatch[0].replace(/s$/i, "").toUpperCase();
        break;
      }
    }
    if (token === null && ELLIPSIS_RE.test(stripped)) {
      token = "...";
    }
    if (token !== null) {
      const excerpt = trimmed.length > 80 ? `${trimmed.slice(0, 77)}...` : trimmed;
      findings.push({ token, line, text: excerpt });
      violations.push(
        violation(
          "medium",
          "lint.plan-quality.placeholder",
          `placeholder token "${token}" at line ${line}: "${excerpt}"`,
          "replace the placeholder with concrete content before locking the plan (mstar-artifacts/references/plan-quality-bar.md; templates/plan.main.md placeholder scan)",
        ),
      );
    }
  }
  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Goal Contract admission: the declared
  // revision must be the owner-confirmed one, and the body must carry the six
  // parts. An unfenced document is not a plan yet, so the schema refusal stands alone.
  if (extraction.fenced) {
    // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Contract completeness and criterion trace read one
    // visible-body scan, so a fenced example or hidden declaration can satisfy neither check.
    violations.push(
      ...goalContractRevisionViolations(extraction.frontmatter),
      ...goalContractSectionViolations(trace.body, trace.visible),
      ...goalTraceViolations(trace, extraction.frontmatter),
      ...verificationCadenceViolations(trace.visible, extraction.frontmatter),
    );
  }
  // see skills/mstar-coding-behavior/references/comments.md - Verification set: a Files entry on a mapped code surface must be paired
  // with the check that surface maps to, on a verification line. Only the
  // paths a Files entry lists as its subject are surfaces; prose or a quoted
  // command around them is a mention.
  const filesText = bodyLines
    .filter((line) => FILES_ENTRY_RE.test(line))
    .map((line) => line.replace(FILES_ENTRY_RE, ""))
    .filter((entry) => FILES_ENTRY_PATH_START_RE.test(entry))
    .flatMap((entry) => [...entry.matchAll(QUOTED_PATH_RE)].map((m) => m[1]!))
    .join("\n");
  const verificationText = bodyLines.filter((line) => VERIFICATION_LINE_RE.test(line)).join("\n");
  for (const { surface, missing } of SURFACE_CHECKS) {
    if (!surface.test(filesText)) continue;
    const missingChecks = missing(filesText, verificationText, options?.packageScripts);
    if (missingChecks.length === 0) continue;
    violations.push(
      violation(
        "medium",
        "lint.plan-quality.verification-set",
        `code surface named in Files without its mapped verification: expected ${missingChecks.map((command) => `\`${command}\``).join(", ")}`,
        "name the mapped local check for each code surface the task touches (mstar-artifacts/references/plan-quality-bar.md \u00a7 Verification gates surface map)",
      ),
    );
  }
  return { ok: violations.length === 0, violations, findings };
}

export function readPackageScripts(repoRoot: string): Readonly<Record<string, unknown>> | undefined {
  let raw: string;
  try {
    raw = readFileSync(path.join(repoRoot, "package.json"), "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? {} : undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const scripts = (parsed as Record<string, unknown>).scripts;
    if (scripts === null || typeof scripts !== "object" || Array.isArray(scripts)) return {};
    return scripts as Record<string, unknown>;
  } catch {
    return undefined;
  }
}
