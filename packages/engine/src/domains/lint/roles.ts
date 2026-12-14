/**
 * Engine roles module — role mapping / parameter-table validation and the
 * load-order lint (thin; roadmap §8.2 `roles` row, §4.3).
 *
 * Source skills (semantic SSOT — this module implements their deterministic
 * rules, it never redefines them; roadmap §8.5 C2):
 * - `mstar-roles` SKILL.md § Role Reference Mapping — the 14 agent ids →
 * `references/<role>.md` table (shared families `fullstack-dev*` /
 * `qc-specialist*` on ONE shared file per § Maintenance Rules).
 * - `mstar-roles` SKILL.md § Parameter Table (SSOT) — dev track
 * `primary` / `parallel_secondary`; QC seats `reviewer_index` 1/2/3,
 * each with a `focus` and a `qc<index>` `report_suffix` landing at
 * `{SDD_DIR}/review/qc1.md`…`qc3.md`.
 * - `mstar-harness-core` SKILL.md § 与其它 `mstar-*` skill 的加载契约 —
 * core stays the lifecycle/authorization semantic authority and owns
 * entry / Boot resolution; the role-selection authority is `mstar-roles`
 * (Spec A2: single role-selection authority, no second mandatory-role
 * table). Direct topics declare core first in their Load Order / First
 * action section, except five exemptions keyed on exact names, each of
 * which skips both the section and the core-first check: standalone
 * `mstar-coding-behavior`, the standalone `mstar-doc-corpus` corpus
 * contract, the standalone `mstar-solution-options` advice contract, the
 * standalone `mstar-feedback` on-demand export contract, and the
 * inbound-only `mstar-engine-legacy` archive. The
 * `mstar-roles` hub keeps its section and declares its identity→preset
 * decision matrix there (identity-first, `Skill presets:` none/standard
 * arms, role-owned methods, unknown-preset refusal) plus the conditional
 * core conflict-authority pointer, in place of core-first.
 * - the engine-absent archive skill § Decision Rules (inbound-only) — the
 * engine-absent condition archive never names another `mstar-*` topic:
 * runtime skills may point at the archive, the archive never points at
 * them (`roles.loadorder.legacy.archive.reference`). Callers cover its whole
 * text face by merging its `references/*.md` through
 * `mergeLegacyArchiveReferences` (or `collectLegacyArchiveReferenceTexts`
 * for a skills root).
 *
 * The parameter tables live in `role-inventory.ts` as machine data
 * (roadmap §4.3: "parameter tables → data"); `validateRoleMapping` checks
 * the tables' integrity against the on-disk skill layout and the parameter
 * contract.
 *
 * see skills/mstar-roles/SKILL.md
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { GateResult, Severity, ValidationResult } from "../../kernel/core.js";
import {
  DEV_TRACK_PARAMS,
  QC_REVIEWER_PARAMS,
  ROLE_MAPPING,
  SHARED_FAMILIES,
  type DevTrackParam,
  type QcReviewerParam,
  type RoleFamily,
  type RoleMappingEntry,
} from "./role-inventory.js";

export {
  CANONICAL_ROLE_IDS,
  DEV_TRACK_PARAMS,
  LEAD_ROLE_ID,
  QC_REVIEWER_PARAMS,
  ROLE_MAPPING,
  SHARED_FAMILIES,
  type DevTrackParam,
  type QcReviewerParam,
  type RoleFamily,
  type RoleMappingEntry,
} from "./role-inventory.js";

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

/** Override point for tests / future role-table extensions; every slot
 * defaults to the canonical tables in `role-inventory.ts`. */
export type RoleMappingOptions = {
  mapping?: readonly RoleMappingEntry[];
  families?: readonly RoleFamily[];
  devTrack?: readonly DevTrackParam[];
  qcReviewers?: readonly QcReviewerParam[];
};

/**
 * Validate the role mapping + parameter tables against the on-disk skill
 * layout (mstar-roles § Role Reference Mapping / § Parameter Table (SSOT)
 * / § Maintenance Rules):
 * - every mapped agent id resolves to `references/<role>.md` under
 * `rolesDir`;
 * - shared families (`fullstack-dev*`, `qc-specialist*`) resolve to ONE
 * shared reference file each;
 * - every parameter row references a mapped role, exactly once;
 * - dev track values are `primary` / `parallel_secondary`;
 * - the QC parameter table contract holds: reviewer_index is exactly
 * {1, 2, 3} across the three seats, each seat has a focus, and
 * `report_suffix === qc<reviewer_index>`.
 *
 * Violations:
 * - `roles.mapping.reference.missing` — mapped reference file not on disk
 * - `roles.mapping.family.member.missing` — family member absent from mapping
 * - `roles.mapping.family.shared` — family members resolve to different files
 * - `roles.param.role.missing` — parameter row names an unmapped role
 * - `roles.param.role.duplicate` — role appears in two parameter rows
 * - `roles.param.track` — dev track value not primary/parallel_secondary
 * - `roles.param.qc.index.set` — reviewer_index set ≠ {1, 2, 3} (high)
 * - `roles.param.qc.focus.missing` — QC seat without a focus
 * - `roles.param.qc.suffix` — report_suffix ≠ qc<reviewer_index>
 */
/** Parse the pipe table under the first heading whose text starts with
 * `prefix`; header and separator rows are skipped.
 * see skills/mstar-roles/SKILL.md */
function hubTableRows(text: string, prefix: string): string[][] {
  const rows: string[][] = [];
  let active = false;
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^#{2,3}\s+(.*)$/);
    if (heading !== null) {
      active = heading[1].trim().startsWith(prefix);
      continue;
    }
    if (!active || !line.trim().startsWith("|")) continue;
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
    if (cells.length < 2) continue;
    const first = cells[0].toLowerCase();
    if (first === "agent id" || first === "role_id" || /^:?-{2,}:?$/.test(cells[0])) continue;
    rows.push(cells);
  }
  return rows;
}

function plainCell(value: string): string {
  return value.replace(/`/g, "").trim();
}

/** The hub's shared mapping/parameter tables are a checked projection of the
 * canonical inventory, never a second authority.
 * see skills/mstar-roles/SKILL.md */
function hubViolations(
  text: string,
  mapping: readonly RoleMappingEntry[],
  devTrack: readonly DevTrackParam[],
  qcReviewers: readonly QcReviewerParam[],
): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const compareRows = (
    kind: string,
    expected: Map<string, string>,
    rows: string[][],
    valueOf: (cells: string[]) => string,
  ): void => {
    const seen = new Set<string>();
    for (const cells of rows) {
      const id = plainCell(cells[0] ?? "");
      const value = valueOf(cells);
      if (seen.has(id)) {
        violations.push(
          violation(
            "medium",
            "roles.hub.mapping.duplicate",
            `mstar-roles hub ${kind} table repeats role id "${id}"`,
            "keep one hub row per role id; the table is a projection of the canonical inventory",
          ),
        );
      }
      seen.add(id);
      const wanted = expected.get(id);
      if (wanted === undefined) {
        violations.push(
          violation(
            "medium",
            "roles.hub.mapping.mismatch",
            `mstar-roles hub ${kind} row "${id}" is not in the canonical inventory`,
            "remove the hub row or add the matching canonical role mapping",
          ),
        );
      } else if (wanted !== value) {
        violations.push(
          violation(
            "medium",
            "roles.hub.mapping.mismatch",
            `mstar-roles hub ${kind} row "${id}" says "${value || "(empty)"}" but the canonical inventory says "${wanted}"`,
            `make the hub row a checked projection of the canonical inventory: "${id}" \u2192 "${wanted}"`,
          ),
        );
      }
    }
    for (const [id, value] of expected) {
      if (seen.has(id)) continue;
      violations.push(
        violation(
          "medium",
          "roles.hub.mapping.mismatch",
          `mstar-roles hub ${kind} table has no row for "${id}" which the canonical inventory declares as "${value}"`,
          `add the hub row: "${id}" \u2192 "${value}"`,
        ),
      );
    }
  };
  compareRows(
    "role reference",
    new Map(mapping.map((row) => [row.agentId, row.reference])),
    hubTableRows(text, "Role Reference Mapping"),
    (cells) => plainCell(cells[1] ?? ""),
  );
  compareRows(
    "dev track parameter",
    new Map(devTrack.map((row) => [row.roleId, row.track])),
    hubTableRows(text, "Dev track"),
    (cells) => plainCell(cells[1] ?? ""),
  );
  compareRows(
    "QC parameter",
    new Map(qcReviewers.map((row) => [row.roleId, `${row.reviewerIndex} | ${row.focus} | ${row.reportSuffix}`])),
    hubTableRows(text, "QC reviewer"),
    (cells) => `${plainCell(cells[1] ?? "")} | ${plainCell(cells[2] ?? "")} | ${plainCell(cells[3] ?? "").split(/\s|\u2192/)[0]}`,
  );
  return violations;
}

export function validateRoleMapping(rolesDir: string, options: RoleMappingOptions = {}): GateResult {
  const mapping = options.mapping ?? ROLE_MAPPING;
  const families = options.families ?? SHARED_FAMILIES;
  const devTrack = options.devTrack ?? DEV_TRACK_PARAMS;
  const qcReviewers = options.qcReviewers ?? QC_REVIEWER_PARAMS;
  const violations: ValidationResult[] = [];

  const referenceById = new Map(mapping.map((m) => [m.agentId, m.reference]));

 // 1) Every mapped agent id resolves to references/<role>.md on disk.
  for (const { agentId, reference } of mapping) {
    if (!existsSync(join(rolesDir, reference))) {
      violations.push(
        violation(
          "medium",
          "roles.mapping.reference.missing",
          `role "${agentId}" maps to ${reference} which does not exist under ${rolesDir} (mstar-roles \u00a7 Role Reference Mapping)`,
          `create ${join(rolesDir, reference)} or fix the mapping row`,
        ),
      );
    }
  }

 // 2) Shared families point at ONE shared reference file.
  for (const { family, memberIds } of families) {
    const absent = memberIds.filter((id) => !referenceById.has(id));
    for (const id of absent) {
      violations.push(
        violation(
          "medium",
          "roles.mapping.family.member.missing",
          `shared family "${family}" member "${id}" is absent from the role mapping (mstar-roles \u00a7 Role Reference Mapping)`,
          `add "${id}" to the mapping`,
        ),
      );
    }
    if (absent.length === 0) {
      const refs = new Set(memberIds.map((id) => referenceById.get(id)));
      if (refs.size !== 1) {
        violations.push(
          violation(
            "medium",
            "roles.mapping.family.shared",
            `shared family "${family}" (${memberIds.join(", ")}) must resolve to ONE shared reference file \u2014 got ${[...refs].join(", ")} (mstar-roles \u00a7 Maintenance Rules: "Keep shared-family roles on one shared reference file")`,
            `point every "${family}" member at the same references/<role>-shared.md`,
          ),
        );
      }
    }
  }

 // 3) Parameter rows reference mapped roles, exactly once per role.
  const tableByRole = new Map<string, string>();
  const checkParamRoles = (rows: readonly { roleId: string }[], table: string): void => {
    for (const row of rows) {
      const existing = tableByRole.get(row.roleId);
      if (existing !== undefined) {
        violations.push(
          violation(
            "medium",
            "roles.param.role.duplicate",
            `role "${row.roleId}" appears in both the ${existing} and ${table} parameter rows (mstar-roles \u00a7 Parameter Table (SSOT))`,
            "remove the duplicate row",
          ),
        );
      } else {
        tableByRole.set(row.roleId, table);
      }
      if (!referenceById.has(row.roleId)) {
        violations.push(
          violation(
            "medium",
            "roles.param.role.missing",
            `${table} parameter row references unknown role "${row.roleId}" (mstar-roles \u00a7 Parameter Table (SSOT))`,
            `add "${row.roleId}" to the role mapping or drop the row`,
          ),
        );
      }
    }
  };
  checkParamRoles(devTrack, "dev track");
  checkParamRoles(qcReviewers, "QC reviewer");

 // 4) Dev track values.
  for (const row of devTrack) {
    if (row.track !== "primary" && row.track !== "parallel_secondary") {
      violations.push(
        violation(
          "medium",
          "roles.param.track",
          `dev track for "${row.roleId}" is "${String(row.track)}" \u2014 must be primary or parallel_secondary (mstar-roles \u00a7 Parameter Table (SSOT))`,
          'set track to "primary" or "parallel_secondary"',
        ),
      );
    }
  }

 // 5) QC parameter table contract: reviewer_index exactly {1, 2, 3} with
 // matching focus / report_suffix.
  const indices = qcReviewers.map((r) => r.reviewerIndex).sort((a, b) => a - b);
  const unique = new Set(indices);
  if (indices.length !== 3 || unique.size !== 3 || indices[0] !== 1 || indices[1] !== 2 || indices[2] !== 3) {
    violations.push(
      violation(
        "high",
        "roles.param.qc.index.set",
        `QC reviewer_index must be exactly {1, 2, 3} across the three qc-specialist* seats \u2014 got [${indices.join(", ")}] (mstar-roles \u00a7 Parameter Table (SSOT))`,
        "assign reviewer_index 1/2/3 to qc-specialist / qc-specialist-2 / qc-specialist-3",
      ),
    );
  }
  for (const row of qcReviewers) {
    if (row.focus.trim() === "") {
      violations.push(
        violation(
          "medium",
          "roles.param.qc.focus.missing",
          `QC seat "${row.roleId}" (reviewer_index ${row.reviewerIndex}) has an empty focus (mstar-roles \u00a7 Parameter Table (SSOT))`,
          "add the review focus",
        ),
      );
    }
    if (row.reportSuffix !== `qc${row.reviewerIndex}`) {
      violations.push(
        violation(
          "medium",
          "roles.param.qc.suffix",
          `QC seat "${row.roleId}" report_suffix "${row.reportSuffix}" must equal qc${row.reviewerIndex} \u2014 tri reports land at {SDD_DIR}/review/qc1.md\u2026qc3.md (mstar-roles \u00a7 Parameter Table (SSOT))`,
          `set report_suffix to qc${row.reviewerIndex}`,
        ),
      );
    }
  }

  const hubFile = join(rolesDir, "SKILL.md");
  if (existsSync(hubFile)) {
    try {
      violations.push(...hubViolations(readFileSync(hubFile, "utf8"), mapping, devTrack, qcReviewers));
    } catch (error) {
      violations.push(
        violation(
          "medium",
          "roles.hub.unreadable",
          `mstar-roles hub ${hubFile} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
          "make the hub readable or fix the roles directory",
        ),
      );
    }
  }

  return { ok: violations.length === 0, violations };
}

/** Heading of a Load Order / First action section ("## Load Order
 * (Required)", "## Load order（必读顺序）", "## First action"). */
const LOAD_ORDER_HEADING_RE = /^#{1,6}\s+[^\r\n]*\b(?:load[\s-]*order|first\s+action)\b[^\r\n]*$/i;

/** Required bootstrap assertions of the `mstar-roles` hub Load Order
 * section (mstar-roles § Load Order = single role-selection authority;
 * Spec A2 "identity→none/standard/methods assertions"): the identity
 * boundary, the Assignment `Skill presets:` decision field with its
 * `none` and `standard` arms, role-owned methods that load regardless of
 * preset, and the unknown-preset / missing-identity refusal arm.
 * Case-insensitive substring tokens — the hub declares the decision, the
 * lint verifies each arm is declared.
 *
 * see skills/mstar-roles/SKILL.md § Load Order */
const HUB_BOOTSTRAP_ASSERTIONS: ReadonlyArray<{ marker: string; why: string }> = [
  { marker: "identity-first", why: "identity boundary before any skill list" },
  { marker: "skill presets", why: "Assignment Skill presets decision field" },
  { marker: "none", why: "explicit none => identity only, no optional topic preset" },
  { marker: "standard", why: "omitted on a substantive round => standard preset" },
  { marker: "role-owned", why: "role-owned methods / evidence obligations load regardless of preset" },
  { marker: "unknown preset", why: "unknown preset / missing identity => Needs Context / Blocked, never infer PM" },
];

/** Bounded-boot contract of the one registered standalone task pack. The
 * exception is keyed on the skill name and its Closure target, so a copy of
 * the marker or shape on another topic still needs core-first; a pack must
 * also declare the excluded core and a verifiable stop-and-handoff, and
 * naming an excluded skill outside `excluded=` contradicts that handoff.
 *
 * see skills/mstar-harness-core/references/entry-contract.md § Standalone task-pack boot */
const STANDALONE_PACK_SKILL = "mstar-wish";
const STANDALONE_PACK_MARKER = "standalone task pack";
const STANDALONE_PACK_HANDOFF = "stop and hand off";
const STANDALONE_PACK_CLOSURE_RE = /(?:^|[\s`])skill=mstar-wish(?:[;\s`]|$)/;
const STANDALONE_PACK_SHAPE_RE = /(?:^|[\s`])skill=mstar-[a-z0-9-]+/;
const STANDALONE_PACK_EXCLUDED_CORE_RE = /excluded=[a-z0-9+-]*\bmstar-harness-core\b/;
const STANDALONE_PACK_EXCLUDED_LIST_RE = /excluded=[a-z0-9+-]*/g;
const EXCLUDED_SKILL_NAME_RE = /\bmstar-(?:harness-core|roles|host)\b/;

/**
 * Extract the first Load Order / First action section (heading + body until
 * the next heading of the same or a shallower level). Returns `null` when no
 * such heading exists.
 */
function extractLoadOrderSection(text: string): string | null {
  const lines = text.split(/\r?\n/);
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+/.exec(lines[i]);
    if (m === null) continue;
    if (LOAD_ORDER_HEADING_RE.test(lines[i])) {
      start = i;
      level = m[1].length;
      break;
    }
  }
  if (start === -1) return null;
  const section = [lines[start]];
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#{1,6})\s+/.exec(lines[i]);
    if (m !== null && m[1].length <= level) break;
    section.push(lines[i]);
  }
  return section.join("\n");
}

/**
 * The engine-absent archive skill id: exempt from core-first by exact name and
 * inbound-only over its whole text face.
 */
export const LEGACY_ARCHIVE_SKILL = "mstar-engine-legacy";

/**
 * Merge the engine-absent archive's reference texts into `skillTexts` so the
 * inbound-only rule covers `SKILL.md` **and** any `references/*.md` it ships.
 * Unconditional in the archive's favor:
 * whenever reference texts exist the `mstar-engine-legacy` key is present and
 * linted even when its `SKILL.md` was not collected; with no references the
 * input is copied unchanged (no key is invented). Pure — the caller's map is
 * left alone for its own reporting.
 */
export function mergeLegacyArchiveReferences(
  skillTexts: Record<string, string>,
  referenceTexts: readonly string[],
): Record<string, string> {
  if (referenceTexts.length === 0) return { ...skillTexts };
  const skill = skillTexts[LEGACY_ARCHIVE_SKILL];
  return {
    ...skillTexts,
    [LEGACY_ARCHIVE_SKILL]: (skill === undefined ? [...referenceTexts] : [skill, ...referenceTexts]).join("\n"),
  };
}

/**
 * Best-effort read of `mstar-engine-legacy/references/*.md` under
 * `skillsRoot` (deterministic file-name order). A missing or unreadable
 * directory yields `[]` and an unreadable file is skipped, so callers may
 * pass a partial skills root without guarding — the same best-effort shape as
 * the sibling `SKILL.md` reads, because this lint must never take a gate down.
 */
export function collectLegacyArchiveReferenceTexts(skillsRoot: string): string[] {
  const dir = join(skillsRoot, LEGACY_ARCHIVE_SKILL, "references");
  let names: string[];
  try {
    names = readdirSync(dir)
      .filter((name) => name.endsWith(".md"))
      .sort();
  } catch {
    return [];
  }
  const texts: string[] = [];
  for (const name of names) {
    try {
      texts.push(readFileSync(join(dir, name), "utf8"));
    } catch {
      // skip unreadable reference — best-effort read
    }
  }
  return texts;
}

/**
 * Lint load-order declarations across skill texts (mstar-harness-core
 * § 与其它 `mstar-*` skill 的加载契约 + mstar-roles § Load Order; Spec A2 —
 * single role-selection authority).
 *
 * Input: `skillTexts` maps skill name → full SKILL.md text. `mstar-harness-
 * core` itself and non-`mstar-*` skills are exempt.
 *
 * - `mstar-coding-behavior` is independently usable: exempt by exact name
 * from both the Load Order section and the core-first requirement.
 * - `mstar-doc-corpus` is the standalone document-corpus contract: exempt by
 * exact name from both checks, because corpus authoring precedes — and
 * never requires — lifecycle loading.
 * - `mstar-solution-options` is the standalone owner-facing advice contract:
 * exempt by exact name from both checks, because presenting advice must not
 * require a lifecycle topic, a phase gate, a plan row or a store.
 * - `mstar-feedback` is the standalone on-demand export contract: exempt by
 * exact name from both checks, because exporting one finished or interrupted
 * task's feedback must not require a lifecycle topic, a plan row, a store or
 * prior recording.
 * - `mstar-engine-legacy` is exempt by exact name from both checks (the
 * engine-absent condition archive declares its own conditional-load
 * boundary) and is inbound-only: its text must not contain any other
 * `mstar-*` name present in the linted corpus (the candidate names are the
 * corpus keys, so `@mstar-harness/engine` package prose and `mstar` CLI
 * examples never match).
 * - Every other `mstar-*` topic skill (reached by direct invocation) must
 * have a Load Order / First action section naming `mstar-harness-core`
 * as its first dependency (mentions in later sections do not count).
 * - The `mstar-roles` hub bootstrap declares the preset decision matrix
 * instead of core-first (`roles.loadorder.hub.bootstrap.missing` when
 * tokens are missing) and retains the conditional core conflict-authority
 * pointer (`roles.loadorder.core.missing`). Broad exemptions are rejected.
 * - The registered standalone task pack (`mstar-wish`) replaces core-first
 * only with the explicit marker, a matching `skill=mstar-wish` closure, an
 * `excluded=` core and a verifiable stop-and-handoff; any other skill
 * claiming that shape fails as unregistered, and naming an excluded skill
 * outside `excluded=` fails as a contradiction.
 *
 * see skills/mstar-harness-core/references/entry-contract.md
 *
 * Violations:
 * - `roles.loadorder.section.missing` — no Load Order / First action section
 * - `roles.loadorder.core.missing` — topic section without the core-first
 * declaration, or hub section without the core conflict-authority pointer
 * - `roles.loadorder.hub.bootstrap.missing` — hub section missing the
 * identity→none/standard/methods/unknown-preset decision matrix
 * - `roles.loadorder.standalone.unregistered` — a topic other than the
 * registered `mstar-wish` copies the standalone marker or closure shape
 * - `roles.loadorder.standalone.missing` — the registered pack lacks the
 * marker, the matching closure target, the excluded core or the handoff
 * - `roles.loadorder.standalone.contradiction` — the pack names an excluded
 * skill outside `excluded=`, an in-pack load its handoff forbids
 * - `roles.loadorder.legacy.archive.reference` — the archive names another
 * corpus skill instead of describing the runtime behavior
 */
export function lintLoadOrder(skillTexts: Record<string, string>): GateResult {
  const violations: ValidationResult[] = [];
  for (const [name, text] of Object.entries(skillTexts)) {
    if (!name.startsWith("mstar-") || name === "mstar-harness-core") continue;
    if (name === "mstar-coding-behavior") continue;
    // Standalone corpus skill: skips both the Load Order section and the
    // core-first check — it owns document shape and loads no lifecycle topic.
    if (name === "mstar-doc-corpus") continue;
    // Standalone advice contract: it owns no lifecycle topic, so it skips both checks — see skills/mstar-solution-options/SKILL.md.
    if (name === "mstar-solution-options") continue;
    // Standalone export contract: an on-demand report of one task owns no lifecycle topic — see skills/mstar-feedback/SKILL.md.
    if (name === "mstar-feedback") continue;
    if (name === "mstar-engine-legacy") {
      // Inbound-only archive: core-first-exempt by exact name, and its text
      // must never name another mstar-* skill of the linted corpus.
      // Candidates are the corpus keys (exact names), so the
      // `@mstar-harness/engine` package name and `mstar` CLI examples in
      // the historical prose never match.
      for (const referenced of Object.keys(skillTexts)) {
        if (referenced === name || !referenced.startsWith("mstar-") || !text.includes(referenced)) continue;
        violations.push(
          violation(
            "medium",
            "roles.loadorder.legacy.archive.reference",
            `skill "${name}" names the runtime skill "${referenced}" \u2014 the engine-absent archive is inbound-only: runtime skills may point at it, it never names another topic (mstar-harness-core load contract)`,
            `describe the behavior instead of naming the skill (e.g. "the runtime dispatch rules", "the current field reference", "the host references")`,
          ),
        );
      }
      continue;
    }
    const section = extractLoadOrderSection(text);
    if (section === null) {
      violations.push(
        violation(
          "medium",
          "roles.loadorder.section.missing",
          `skill "${name}" has no Load Order / First action section \u2014 mstar-* topics require a load declaration except the exact-name exemptions mstar-coding-behavior, mstar-doc-corpus, mstar-solution-options, mstar-feedback and mstar-engine-legacy (mstar-harness-core load contract; mstar-roles \u00a7 Load Order)`,
          `add a "## Load Order" section: topics name mstar-harness-core first; mstar-roles declares the Skill presets decision matrix`,
        ),
      );
      continue;
    }
    if (name === "mstar-roles") {
 // The one hub-bootstrap exception (Spec A2): the hub OWNS load
 // selection, so it does not declare core-first; it must declare the
 // identity→preset decision matrix and keep the conditional core
 // conflict-authority pointer. The exemption is keyed on the skill
 // name — any other topic claiming this bootstrap style still fails
 // the core-first check below (broad exemptions are rejected).
      const lower = section.toLowerCase();
      const missing = HUB_BOOTSTRAP_ASSERTIONS.filter((a) => !lower.includes(a.marker.toLowerCase()));
      if (missing.length > 0) {
        violations.push(
          violation(
            "medium",
            "roles.loadorder.hub.bootstrap.missing",
            `skill "${name}" Load Order section is missing the hub bootstrap decision matrix: ${missing
              .map((m) => `"${m.marker}" (${m.why})`)
              .join("; ")} (mstar-roles \u00a7 Load Order = single role-selection authority)`,
            "declare identity-first, the Skill presets none/standard decision, role-owned methods, and the unknown-preset / missing-identity refusal in the Load Order section",
          ),
        );
      }
      if (!section.includes("mstar-harness-core")) {
        violations.push(
          violation(
            "medium",
            "roles.loadorder.core.missing",
            `skill "${name}" Load Order section does not point at mstar-harness-core \u2014 the hub bootstrap is exempt from core-first, but core remains the lifecycle/authorization conflict authority and global entry whenever loaded`,
            "keep the conditional mstar-harness-core pointer (global entry / conflict authority) in the Load Order section",
          ),
        );
      }
      continue;
    }
 // Bounded-boot exception: the registered standalone task pack only. It
 // needs the explicit marker, a matching `skill=mstar-wish` closure, an
 // excluded core and a verifiable stop-and-handoff; naming an excluded
 // skill outside `excluded=` contradicts that handoff.
 // see skills/mstar-harness-core/references/entry-contract.md
    const lowerSection = section.toLowerCase();
    if (lowerSection.includes(STANDALONE_PACK_MARKER) || STANDALONE_PACK_SHAPE_RE.test(section)) {
      if (name !== STANDALONE_PACK_SKILL) {
        violations.push(
          violation(
            "medium",
            "roles.loadorder.standalone.unregistered",
            `skill "${name}" declares the standalone task pack, but only the registered skill \`${STANDALONE_PACK_SKILL}\` may use that bounded boot (mstar-harness-core load contract; entry contract \u00a7 Entry inventory)`,
            `name mstar-harness-core first like every other topic; a new standalone pack is registered in the entry inventory and this lint together`,
          ),
        );
        continue;
      }
      const gaps = [
        ...(lowerSection.includes(STANDALONE_PACK_MARKER) ? [] : ["the explicit `standalone task pack` marker"]),
        ...(STANDALONE_PACK_CLOSURE_RE.test(section)
          ? []
          : [`the matching \`skill=${STANDALONE_PACK_SKILL}\` closure target`]),
        ...(STANDALONE_PACK_EXCLUDED_CORE_RE.test(section)
          ? []
          : ["`excluded=mstar-harness-core` in the Closure contract"]),
        ...(lowerSection.includes(STANDALONE_PACK_HANDOFF) ? [] : ["an explicit `stop and hand off` declaration"]),
      ];
      if (gaps.length > 0) {
        violations.push(
          violation(
            "medium",
            "roles.loadorder.standalone.missing",
            `skill "${name}" declares the standalone task pack but its Load Order section is missing: ${gaps.join(
              "; ",
            )} (mstar-harness-core load contract; entry contract \u00a7 Standalone task-pack boot)`,
            `declare the marker, the matching \`skill=${STANDALONE_PACK_SKILL}\` closure, the excluded core and the stop-and-handoff, or name mstar-harness-core first`,
          ),
        );
      }
      if (EXCLUDED_SKILL_NAME_RE.test(section.replace(STANDALONE_PACK_EXCLUDED_LIST_RE, ""))) {
        violations.push(
          violation(
            "medium",
            "roles.loadorder.standalone.contradiction",
            `skill "${name}" declares the stop-and-handoff but also names an excluded skill outside the \`excluded=\` list \u2014 an in-pack escalation load contradicts the handoff (entry contract \u00a7 Standalone task-pack boot)`,
            "state the handoff only; the pack never loads the excluded skills in-pack",
          ),
        );
      }
      continue;
    }
    if (!section.includes("mstar-harness-core")) {
      violations.push(
        violation(
          "medium",
          "roles.loadorder.core.missing",
          `skill "${name}" Load Order section does not declare mstar-harness-core as its first dependency (mstar-harness-core load contract: exceptions are the mstar-roles hub bootstrap, the exact standalone mstar-coding-behavior, mstar-doc-corpus, mstar-solution-options and mstar-feedback, and the inbound-only mstar-engine-legacy archive)`,
          "name mstar-harness-core first in the Load Order section",
        ),
      );
    }
  }
  return { ok: violations.length === 0, violations };
}
