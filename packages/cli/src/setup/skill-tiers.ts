/**
 * Single Source of Truth for skill tiering: which skills a `core` install
 * exposes (default) versus an explicit `full` selection.
 * see packages/cli/src/setup/index.ts (runSetup) and packages/cli/src/adapters/omp.ts
 */

export type SkillLevel = "core" | "full";

export const SKILL_LEVELS = ["core", "full"] as const;

/** Entry and high-signal skills always exposed in the default `core` tier. */
export const CORE_ENTRY_SKILLS = [
  "orche",
  "pm",
  "pm-iteration",
  "mgr",
  "drt",
  "mstar-prepare",
  "mstar-verification",
  "mstar-coding-behavior",
  "mstar-harness-core",
] as const;

/** Curated non-`mstar-*` companion skills kept intact and exposed in both tiers. */
export const COMPANION_SKILLS = [
  "bro",
  "grill-me",
  "ketchup",
  "reframe",
  "sharpen",
  "teach",
  "technical-writing",
  "unslop",
  "why",
] as const;

const CORE_ENTRY_SET = new Set<string>(CORE_ENTRY_SKILLS);
const COMPANION_SET = new Set<string>(COMPANION_SKILLS);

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
 * `full` exposes every supplied skill; `core` exposes the nine core entry
 * skills, every curated companion skill, and any non-`mstar-*` skill.
 */
export function exposedSkillNames(allSkillNames: readonly string[], level: SkillLevel): string[] {
  const exposed = new Set<string>();
  for (const name of allSkillNames) {
    if (
      level === "full" ||
      CORE_ENTRY_SET.has(name) ||
      COMPANION_SET.has(name) ||
      !name.startsWith("mstar-")
    ) {
      exposed.add(name);
    }
  }
  return [...exposed].sort();
}

/** Adapter note for hosts without a native skill-tier surface; null for core. */
export function fullSkillLevelNote(level: SkillLevel): string | null {
  return level === "full"
    ? "Skill level: full (all skills exposed; default core exposes core entry and companion skills)."
    : null;
}
