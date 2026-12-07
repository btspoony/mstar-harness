/**
 * Engine skill-authoring module — frontmatter lint, 5-question body lint,
 * and skill-relative asset-path resolution (thin; roadmap §8.2
 * `skill-authoring` row, §4.5).
 *
 * Source skills (semantic SSOT — this module implements their deterministic
 * rules, it never redefines them; roadmap §8.5 C2):
 * - `mstar-skill-authoring` SKILL.md § Frontmatter Contract — `name` stable
 * lowercase-hyphen; `description` is the trigger contract (not a workflow
 * summary), third person.
 * - `mstar-skill-authoring` SKILL.md § Body 必须回答的 5 问 + § 默认 Body
 * 结构 — a SKILL.md body answers five questions via key sections (Load
 * Order, Workflow, Decision Rules, Evidence, References).
 * - `mstar-skill-authoring` SKILL.md § Skill-relative script and asset
 * paths ("skill `my-skill` → relative helper script") + `mstar-host` SKILL.md
 * § Resolve loaded skill root (per-host resolution).
 * see skills/mstar-skill-authoring/SKILL.md
 *
 * The SkillsBench six principles and trigger-contract reasoning stay prompt.
 */
import type { GateResult, Severity, ValidationResult } from "../../kernel/core.js";
import { resolveSkillRoot, type HostId } from "../../kernel/host.js";

/**
 * Lint a skill file's frontmatter (mstar-skill-authoring § Frontmatter
 * Contract): `name` lowercase-hyphen, `description` present / third-person /
 * not a workflow summary. Re-exports `lint.lintSkillFrontmatter` — the
 * single parser/heuristics implementation (one source of truth; the CLI
 * `mstar skill lint` calls this alias). Violations keep the `lint.frontmatter.*`
 * codes.
 */
export { lintSkillFrontmatter as lintFrontmatter } from "./lint.js";

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

/** One of the five body questions and the canonical section that answers it
 * (mstar-skill-authoring § Body 必须回答的 5 问 / § 默认 Body 结构). */
export type FiveQuestionSection = {
  key: string;
  label: string;
  question: string;
};

export const FIVE_QUESTION_SECTIONS: readonly FiveQuestionSection[] = [
  { key: "load-order", label: "Load Order", question: "when to load the skill (triggers / exclusions)" },
  { key: "workflow", label: "Workflow", question: "the order of execution and key decision points" },
  { key: "decision-rules", label: "Decision Rules", question: "constraints / invariants that must never be violated" },
  { key: "evidence", label: "Evidence", question: "what a correct result looks like (success criteria / evidence)" },
  { key: "references", label: "References", question: "additional resources to open when the main path is not enough" },
];

/** Strip a leading `---`-fenced YAML frontmatter block, returning the body
 * (the five-question lint takes the body; the frontmatter lint takes the
 * full doc). Returns the input unchanged when there is no closing fence —
 * an unparseable block is treated as body rather than destroyed. Canonical
 * helper shared by the CLI, drift-lint Guard 5 and the engine corpus test. */
export function stripFrontmatter(text: string): string {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines.length === 0 || lines[0].trim() !== "---") return text;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") return lines.slice(i + 1).join("\n");
  }
  return text;
}

const HEADING_RE = /^#{1,6}\s+[^\r\n]+$/;

/** see skills/mstar-skill-authoring/SKILL.md - Collect heading texts from a SKILL.md body, skipping lines inside
 * ` ``` ` / ` ~~~ ` fenced blocks (a `# ...` comment inside a code fence is
 * never a heading — fence state toggles on any line starting with the
 * three-character marker, both modes). */
function collectHeadings(bodyText: string): string[] {
  const headings: string[] = [];
  let inFence = false;
  for (const line of bodyText.split(/\r?\n/)) {
    if (line.startsWith("```") || line.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && HEADING_RE.test(line)) {
      headings.push(line.replace(/^#{1,6}\s+/, "").trim().toLowerCase());
    }
  }
  return headings;
}

/** Lint mode: `authoring` uses canonical headings; `runtime` also accepts
 * the locked aliases. `standalone` keeps canonical headings but omits
 * mandatory Load Order for exact `mstar-coding-behavior`. */
export type FiveQuestionMode = "authoring" | "runtime" | "standalone";

/** Skill-lint profile kind (spec A4): `core` = the `mstar-harness-core` hub
 * (five-question exempt), `runtime` = shipped `mstar-*` topic skills, and
 * `authoring` = the standard plus every non-`mstar-*`/unknown input. */
export type SkillLintKind = "core" | "runtime" | "authoring";

/** Classification result: the profile kind plus the five-question mode to
 * apply — `null` mode means the five-question check is skipped entirely
 * (core exemption only; every other check stays active). */
export type SkillLintProfile = { kind: SkillLintKind; mode: FiveQuestionMode | null };

/**
 * One lint-classification policy (spec A4
 * the single profile SSOT the CLI, dsh and drift Guard 5 consume.
 * Semantics preserve the CLI `skill lint` selection verbatim:
 * - exact `mstar-harness-core` → `core` / `null` (five-question exempt by
 * design — hub headings; frontmatter + ephemeral checks still run);
 * - exact `mstar-skill-authoring` → `authoring` (the standard's own
 * definition stays strict despite the `mstar-` prefix);
 * - exact `mstar-coding-behavior` → `runtime` / `standalone` (only the
 * mandatory Load Order heading is exempt; triggers remain in frontmatter);
 * - any other `mstar-*` → `runtime` (locked alias table applies);
 * - unknown / non-`mstar-*` / missing identity → `authoring` (strict
 * default — greenfield inputs are never loosened).
 * The `skillId` is the resolved target directory basename at the CLI and
 * dsh configured skill-root boundaries — never an arbitrary YAML `name`
 * alone (a misleading frontmatter name must not select a looser profile).
 * These are lint profiles only: not authorization, not trusted origin.
 */
export function classifySkillLint(skillId: string | undefined): SkillLintProfile {
  const id = skillId ?? "";
  if (id === "mstar-harness-core") return { kind: "core", mode: null };
  if (id === "mstar-skill-authoring") return { kind: "authoring", mode: "authoring" };
  if (id === "mstar-coding-behavior") return { kind: "runtime", mode: "standalone" };
  if (id.startsWith("mstar-")) return { kind: "runtime", mode: "runtime" };
  return { kind: "authoring", mode: "authoring" };
}

/**
 * Locked runtime alias table: heading synonyms that answer the same question
 * for shipped topic skills, verified against the shipped-skill corpus. Tokens are
 * case-insensitive heading substrings (any heading level); the `decision-rules`
 * breadth is bounded by the corpus regression test pinning current state.
 * `load-order` has no aliases. Exact standalone coding behavior omits that
 * heading requirement without changing the alias table. Chinese tokens
 * use `\uXXXX` escapes (ASCII-only literals; runtime values are identical).
 */
export const RUNTIME_HEADING_ALIASES: Readonly<Record<string, readonly string[]>> = {
  workflow: ["process", "playbook"],
  "decision-rules": [
    "hard rules",
    "core rules",
    "rule",
    "gate",
    "not to do",
    "red flags",
    "\u53cd\u6a21\u5f0f", // see skills/mstar-skill-authoring/SKILL.md - 反模式
    "\u7ea2\u7ebf", // see skills/mstar-skill-authoring/SKILL.md - 红线
    "\u89c4\u5219", // see skills/mstar-skill-authoring/SKILL.md - 规则
    "\u95e8\u7981", // see skills/mstar-skill-authoring/SKILL.md - 门禁
  ],
  evidence: ["output format", "\u8bc1\u636e"], // see skills/mstar-skill-authoring/SKILL.md - 证据
  references: ["dependencies", "\u5173\u7cfb"], // see skills/mstar-skill-authoring/SKILL.md - 关系
};

/**
 * Lint a SKILL.md body for the 5-question contract (mstar-skill-authoring
 * § Body 必须回答的 5 问). Heuristic: each of the five questions must be
 * answered by the presence of its canonical section heading (case-
 * insensitive substring match on heading text, any heading level — so
 * "## Load Order (Required)" and "### Workflow — main path" both match).
 * `mode: "runtime"` additionally accepts the locked `RUNTIME_HEADING_ALIASES`
 * synonyms for shipped topic skills; `authoring` (default) stays canonical-
 * only. `standalone` omits only the mandatory Load Order heading; all
 * remaining headings stay canonical. Content judgment stays prompt.
 * Advisory: violations are `low` severity (v1 non-blocking).
 *
 * Violations: `skill-authoring.five-question.<key>` for each uncovered
 * question.
 */
export function lintFiveQuestion(bodyText: string, mode: FiveQuestionMode = "authoring"): GateResult {
  const headings = collectHeadings(bodyText);
  const violations: ValidationResult[] = [];
  for (const section of FIVE_QUESTION_SECTIONS) {
    if (mode === "standalone" && section.key === "load-order") continue;
    const label = section.label.toLowerCase();
    const aliases = mode === "runtime" ? (RUNTIME_HEADING_ALIASES[section.key] ?? []) : [];
    const covered = headings.some(
      (heading) => heading.includes(label) || aliases.some((alias) => heading.includes(alias)),
    );
    if (!covered) {
      violations.push(
        violation(
          "low",
          `skill-authoring.five-question.${section.key}`,
          `body does not answer "${section.question}" \u2014 no "${section.label}" section (mstar-skill-authoring \u00a7 Body \u5fc5\u987b\u56de\u7b54\u7684 5 \u95ee / \u00a7 \u9ed8\u8ba4 Body \u7ed3\u6784)`,
          `add a "## ${section.label}" section covering ${section.question}`,
        ),
      );
    }
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Resolve a skill-relative asset path (mstar-skill-authoring § Skill-
 * relative script and asset paths: name assets as skill `<name>` →
 * `scripts/…` / `references/…`; never a literal `skills/<name>/…` path from
 * a consumer cwd) into the host-specific resolution instruction
 * (mstar-host § Resolve loaded skill root). No filesystem access — this is
 * an instruction string an agent reads to find the asset.
 */
export function resolveAssetPath(skillName: string, relPath: string, host: HostId): string {
  return `skill \`${skillName}\` \u2192 ${relPath} (${resolveSkillRoot(host, { skill: skillName, rel: relPath })})`;
}
