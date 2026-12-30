/** see docs/adr/implemented/architecture/2026-12-30-default-full-skill-exposure-and-plugin-core-opt-in.md */
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { getPluginSettings } from "@oh-my-pi/pi-coding-agent/extensibility/plugins";
import { isCoreTierSkill } from "@mstar-harness/engine/kernel";

const PLUGIN_NAME = "@mstar-harness/omp";
const SKILL_TIER_ENV = "MSTAR_SKILL_LEVEL";

export type SkillTier = "full" | "core";

/** Trim + lowercase the raw value; unknown or missing values fall back to full. */
export function resolveSkillTier(value: unknown): SkillTier {
  if (typeof value !== "string") return "full";
  return value.trim().toLowerCase() === "core" ? "core" : "full";
}

/** Plugin setting wins over `MSTAR_SKILL_LEVEL`; unreadable settings fall back to the env value. */
export async function readSkillTier(cwd: string): Promise<SkillTier> {
  let settings: unknown;
  try {
    settings = await getPluginSettings(PLUGIN_NAME, cwd);
  } catch {
    settings = undefined;
  }
  const record = settings !== null && typeof settings === "object" && !Array.isArray(settings)
    ? (settings as Record<string, unknown>)
    : undefined;
  const raw = record?.skillTier !== undefined ? record.skillTier : process.env[SKILL_TIER_ENV];
  return resolveSkillTier(raw);
}

export default function skillTierExtension(pi: ExtensionAPI): void {
  const hidden = new Set<string>();

  const apply = async (ctx: ExtensionContext): Promise<void> => {
    const tier = await readSkillTier(ctx.cwd);
    if (tier === "core") {
      for (const skill of ctx.skills) {
        if (isCoreTierSkill(skill.name)) continue;
        await ctx.hideSkill(skill.name);
        hidden.add(skill.name);
      }
      return;
    }
    for (const name of [...hidden]) {
      await ctx.unhideSkill(name);
      hidden.delete(name);
    }
  };

  pi.on("session_start", async (_event, ctx) => {
    await apply(ctx);
  });
  pi.on("session_switch", async (_event, ctx) => {
    await apply(ctx);
  });
}
