/**
 * Single Source of Truth for skill tiering: which skills a `core` install
 * exposes (default) versus an explicit `full` selection.
 * see packages/cli/src/setup/index.ts (runSetup) and packages/cli/src/adapters/omp.ts
 */
import { COMPANION_SKILLS, CORE_ENTRY_SKILLS, isCoreTierSkill } from "@mstar-harness/engine/kernel";

export { COMPANION_SKILLS, CORE_ENTRY_SKILLS };

export type SkillLevel = "core" | "full";

export const SKILL_LEVELS = ["core", "full"] as const;

/** Full-only skills bundled in the CLI catalog: orchestration entries plus topic skills. */
export const TOPIC_SKILLS = [
  "mgr",
  "mstar-artifacts",
  "mstar-audit",
  "mstar-blast-radius",
  "mstar-branch-worktree",
  "mstar-collaboration",
  "mstar-conventions",
  "mstar-delivery",
  "mstar-design-md",
  "mstar-design-system",
  "mstar-dispatch-gates",
  "mstar-doc-corpus",
  "mstar-e2e",
  "mstar-feedback",
  "mstar-harness-core",
  "mstar-host",
  "mstar-iteration",
  "mstar-knowledge",
  "mstar-man",
  "mstar-perf",
  "mstar-phase-gates",
  "mstar-pr-loop",
  "mstar-prose",
  "mstar-roles",
  "mstar-sdd",
  "mstar-skill-authoring",
  "mstar-solution-options",
  "mstar-use-cli",
  "mstar-wish",
  "orche",
  "pm",
  "pm-iteration",
] as const;

/** Complete bundled skill catalog reported by `mstar setup`. */
export const SKILL_CATALOG = [...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS, ...TOPIC_SKILLS] as const;

const TOPIC_SKILL_SET = new Set<string>(TOPIC_SKILLS);

export function isSkillLevel(value: string): value is SkillLevel {
  return value === "core" || value === "full";
}

export function resolveSkillLevel(value: string | undefined): SkillLevel {
  if (value === undefined || value.trim() === "") return "core";
  if (isSkillLevel(value)) return value;
  throw new Error(`Invalid skill level "${value}": expected core or full.`);
}

/**
 * Deterministic sorted names exposed for `level`.
 * `full` exposes every supplied skill; `core` exposes the core entry skills,
 * curated companion skills, and custom non-`mstar-*` skills, excluding
 * declared full-only topic skills.
 */
export function exposedSkillNames(allSkillNames: readonly string[], level: SkillLevel): string[] {
  const exposed = new Set<string>();
  for (const name of allSkillNames) {
    if (level === "full" || (isCoreTierSkill(name) && !TOPIC_SKILL_SET.has(name))) exposed.add(name);
  }
  return [...exposed].sort();
}

/** Adapter note for hosts without a native skill-tier surface; null for core. */
export function fullSkillLevelNote(level: SkillLevel): string | null {
  return level === "full"
    ? "Skill level: full (all skills exposed; default core exposes core entry and companion skills)."
    : null;
}
