/**
 * Asset loaders + frontmatter projection for the OpenCode V2 native package.
 *
 * Consumes the bundled asset trees synced by `packages/opencode-v2/scripts/bundle-harness-assets.ts`
 * (`harness-skills/` core exposure, `harness-skills-full/` full-only topic
 * skills, `harness-agents/`, `harness-commands/` — repo-root
 * `skills/`/`agents/`/`commands/` plus this package's V2-only `agents/`
 * overlays) and produces the loader/projection API the entry registers through
 * the V2 editor surface (`ctx.agent.update` upserts, `ctx.command.add`,
 * `ctx.skill.add`).
 *
 * Package-local resolution: every loader takes an explicit directory anchored
 * at this package's root (see `packageRoot`), never `process.cwd()` — the
 * OpenCode project cwd must not influence which assets load (same rule as the
 * V2 entry `packages/opencode-v2/src/entry.ts`).
 *
 * Projection semantics (shared contract §Q2, pinned from upstream tag `v2.5.1`:
 * https://github.com/anomalyco/opencode/blob/v2.5.1/packages/schema/src/config/agent.ts
 * and https://github.com/anomalyco/opencode/blob/v2.5.1/packages/schema/src/permission.ts):
 * - agent frontmatter `prompt` (the markdown body) → V2 `system`;
 * - legacy `tools` and `permission.*` actions are projected to ordered V2 permission
 *   rules (`{action, resource, effect}`, last-match-wins); legacy `bash` and `task`
 *   become V2 `shell` and `subagent`;
 * - legacy `tools` enables become `effect: "allow"` rules first, then legacy
 *   permission-tree entries in source order;
 * - `mode` passes through only when it is one of the V2 agent-mode literals
 *   `["subagent", "primary", "all"]` (the enum expresses the V1 seat
 *   semantics: primary PM seat, subagent leaves); anything else is dropped;
 * - all other frontmatter keys are preserved verbatim.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractFrontmatterAndBody, parseSimpleFrontmatter } from "@mstar-harness/engine/kernel";
import type { JsonObject } from "@mstar-harness/engine/kernel";

/** V2 agent-mode literals at v2.5.1
 * (installed: `@opencode/schema@2.5.1` `dist/config/agent.d.ts:26`):
 * `mode: Schema.Literals(["subagent", "primary", "all"])`.
 * https://github.com/anomalyco/opencode/blob/v2.5.1/packages/schema/src/config/agent.ts */
const V2_AGENT_MODES = ["subagent", "primary", "all"] as const;
type V2AgentMode = (typeof V2_AGENT_MODES)[number];

/** V2 permission rule at v2.5.1
 * (installed: `@opencode/schema@2.5.1` `dist/permission.d.ts:288-302`):
 * `Rule = { action: string, resource: string, effect: "allow"|"deny"|"ask" }`,
 * `Ruleset = Rule[]` (ordered, last-match-wins).
 * https://github.com/anomalyco/opencode/blob/v2.5.1/packages/schema/src/permission.ts */
type PermissionRule = {
  action: string;
  resource: string;
  effect: "allow" | "deny" | "ask";
};

type ProjectedAgent = JsonObject & {
  system: string;
  mode?: V2AgentMode;
  permissions: PermissionRule[];
};

export type CommandDefinition = JsonObject & {
  template: string;
  description?: string;
  agent?: string;
  model?: string;
};

export type SkillEntry = { name: string; location: string };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** Published layout: `dist/mstar.js` (or `src/assets.ts`) -> package root is one level up. */
export const packageRoot = path.resolve(__dirname, "..");

const bundledSkillsDir = path.join(packageRoot, "harness-skills");
const bundledFullSkillsDir = path.join(packageRoot, "harness-skills-full");
const bundledAgentsDir = path.join(packageRoot, "harness-agents");
const bundledCommandsDir = path.join(packageRoot, "harness-commands");

/** Join a readdir-derived entry name under the bundled directory it was listed
 * from; refuses a result that resolves outside that directory.
 * see packages/opencode-v2/README.md */
const joinBundledEntry = (dir: string, name: string): string => {
  const base = path.resolve(dir);
  const resolved = path.resolve(base, name);
  const withinEntry =
    resolved === base ||
    resolved.startsWith(base + path.sep) ||
    (base.endsWith(path.sep) && resolved.startsWith(base));
  if (!withinEntry) {
    throw new Error(`bundled entry escapes ${base}: ${name}`);
  }
  return resolved;
};

/** Explicit missing-directory behavior: a missing bundled directory yields an
 * empty result — overlay/optional trees legitimately may be absent — while a
 * listed entry that cannot be READ is a hard error naming the path. */
export function loadAgentsFromDir(agentsDirPath: string): Record<string, JsonObject> {
  if (!fs.existsSync(agentsDirPath)) return {};

  const files = fs
    .readdirSync(agentsDirPath)
    .filter((name: string) => name.endsWith(".md"))
    .sort((a, b) => a.localeCompare(b));

  const result: Record<string, JsonObject> = {};
  for (const file of files) {
    const filePath = joinBundledEntry(agentsDirPath, file);
    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch (error) {
      throw new Error(`bundled agent unreadable: ${filePath} (${String((error as Error).message)})`, { cause: error });
    }
    const { frontmatter, body } = extractFrontmatterAndBody(content);
    // The loader names its file as the reader's source label, so a refusal
    // attributes the violation to this asset (path, document line and fix).
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const parsed = parseSimpleFrontmatter(frontmatter, filePath);
    const id = file.replace(/\.md$/, "");

    result[id] = {
      ...parsed,
      prompt: body.trim(),
    };
  }

  return result;
}

/** Seat a command runs as, read from its own `## Entry` block: a direct pack
 * binds its declared View (a coordination or `none` View binds no seat).
 * see skills/mstar-harness-core/references/entry-contract.md */
const entrySeat = (body: string): string | undefined => {
  const entry = body.split(/^## /m).find((part) => /^Entry\b/.test(part)) ?? "";
  const mode = entry.match(/^- Mode: `([^`]+)`/m)?.[1];
  if (mode === undefined || !/^direct · (?:read-only|writable|verification)$/.test(mode)) return undefined;
  const view = entry.match(/View: `([^`]+)`/)?.[1];
  return view === undefined || view === "none" ? undefined : view;
};

export function loadCommandsFromDir(commandsDirPath: string): Record<string, CommandDefinition> {
  if (!fs.existsSync(commandsDirPath)) return {};

  const files = fs
    .readdirSync(commandsDirPath)
    .filter((name: string) => /\.(?:md|mdc|markdown|txt)$/.test(name))
    .sort((a, b) => a.localeCompare(b));

  const result: Record<string, CommandDefinition> = {};
  for (const file of files) {
    const filePath = joinBundledEntry(commandsDirPath, file);
    let content: string;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch (error) {
      throw new Error(`bundled command unreadable: ${filePath} (${String((error as Error).message)})`, { cause: error });
    }
    const { frontmatter, body } = extractFrontmatterAndBody(content);
    const parsed = parseSimpleFrontmatter(frontmatter, filePath);
    const parsedName =
      typeof parsed.name === "string" ? parsed.name : file.replace(/\.(?:md|mdc|markdown|txt)$/, "");

    const commandDef: CommandDefinition = {
      template: body.trim(),
    };
    if (typeof parsed.description === "string") {
      commandDef.description = parsed.description;
    }
    const seat = typeof parsed.agent === "string" ? parsed.agent : entrySeat(body);
    if (seat !== undefined) {
      commandDef.agent = seat;
    }
    if (typeof parsed.model === "string") {
      commandDef.model = parsed.model;
    }

    result[parsedName] = commandDef;
  }

  return result;
}

/** Skill discovery: one `SkillEntry` per bundled skill directory containing a
 * `SKILL.md`, with the `location` resolved package-locally (absolute path under
 * the given skills dir) so the entry registers a location that resolves from
 * the installed package, never from consumer cwd. */
export function loadSkillsFromDir(skillsDirPath: string): SkillEntry[] {
  if (!fs.existsSync(skillsDirPath)) return [];

  const entries = fs
    .readdirSync(skillsDirPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const result: SkillEntry[] = [];
  for (const name of entries) {
    const skillDir = joinBundledEntry(skillsDirPath, name);
    const skillFile = path.join(skillDir, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;
    result.push({ name, location: skillFile });
  }

  return result;
}

export function loadBundledAgents(): Record<string, JsonObject> {
  return loadAgentsFromDir(bundledAgentsDir);
}

export function loadBundledCommands(): Record<string, CommandDefinition> {
  return loadCommandsFromDir(bundledCommandsDir);
}

export type SkillLevel = "core" | "full";

/** Explicit full selection comes from `MSTAR_SKILL_LEVEL=full`; default is core. */
export function resolveSkillLevel(value: string | undefined): SkillLevel {
  const normalized = value?.trim();
  if (normalized === undefined || normalized === "" || normalized === "core") return "core";
  if (normalized === "full") return "full";
  throw new Error(`Invalid skill level "${value}": expected core or full.`);
}

export function loadBundledSkills(level: SkillLevel = "core"): SkillEntry[] {
  const core = loadSkillsFromDir(bundledSkillsDir);
  if (level === "core") return core;
  return [...core, ...loadSkillsFromDir(bundledFullSkillsDir)].sort((a, b) => a.name.localeCompare(b.name));
}

export type WorkspaceSkillEntry = SkillEntry & { content: string };

/**
 * Scan workspace-local `.agents/skills/<slug>/SKILL.md` regular directories
 * (rejecting symlinks and skipping unreadable files or names already owned by
 * bundled skills so repo-local skills never collide with or break plugin setup).
 */
export function loadWorkspaceSkills(
  workspaceDir: string | undefined,
  excludeNames: ReadonlySet<string> = new Set(),
): WorkspaceSkillEntry[] {
  if (workspaceDir === undefined || workspaceDir.trim() === "") return [];
  const resolvedRoot = path.resolve(workspaceDir);
  const agentsDir = path.join(resolvedRoot, ".agents");
  const skillsDir = path.join(agentsDir, "skills");
  if (!fs.existsSync(skillsDir)) return [];
  try {
    if (fs.lstatSync(agentsDir).isSymbolicLink() || fs.lstatSync(skillsDir).isSymbolicLink()) return [];
  } catch {
    return [];
  }
  let dirNames: string[];
  try {
    dirNames = fs.readdirSync(skillsDir).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
  const result: WorkspaceSkillEntry[] = [];
  for (const slug of dirNames) {
    const skillDir = path.join(skillsDir, slug);
    const skillFile = path.join(skillDir, "SKILL.md");
    try {
      const dirStat = fs.lstatSync(skillDir);
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
      if (!fs.existsSync(skillFile)) continue;
      const fileStat = fs.lstatSync(skillFile);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
    } catch {
      continue;
    }
    let content: string;
    try {
      content = fs.readFileSync(skillFile, "utf8");
    } catch {
      continue;
    }
    let name = slug;
    try {
      const { frontmatter } = extractFrontmatterAndBody(content);
      const parsed = parseSimpleFrontmatter(frontmatter, skillFile);
      if (typeof parsed.name === "string" && parsed.name.trim() !== "") {
        name = parsed.name.trim();
      }
    } catch {
      name = slug;
    }
    if (excludeNames.has(name)) continue;
    result.push({ name, location: skillFile, content });
  }
  return result;
}

const isV2AgentMode = (value: unknown): value is V2AgentMode =>
  typeof value === "string" && (V2_AGENT_MODES as readonly string[]).includes(value);

const isPermissionEffect = (value: unknown): value is PermissionRule["effect"] =>
  value === "allow" || value === "deny" || value === "ask";

// Legacy harness actions map to V2 permission actions declared at
// https://github.com/anomalyco/opencode/blob/v2.5.1/packages/schema/src/permission.ts.
// The legacy `edit` action covers BOTH V2 file-mutation tools: the V2 plugin
// grants reviewer/QC roles `write:* = allow`, so an `edit`-only restriction
// would leave ordinary repository files writable outside the role's declared
// outputs.
const V2_PERMISSION_ACTION: Record<string, string[]> = {
  bash: ["shell"],
  task: ["subagent"],
  edit: ["edit", "write"],
};

const v2PermissionActions = (action: string): string[] => V2_PERMISSION_ACTION[action] ?? [action];

/** Legacy frontmatter -> V2 agent info (conversion table; §Q2 semantics above).
 * Fails closed: a permission value that is not an effect literal throws naming
 * the offending action/resource — silent projection drift is never acceptable
 * on a claimed seam. */
export function projectAgentDefinition(raw: JsonObject): ProjectedAgent {
  const projected: JsonObject = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "prompt" || key === "tools" || key === "permission") continue;
    projected[key] = value;
  }

  if (typeof raw.prompt === "string" && raw.prompt.trim() !== "") {
    projected.system = raw.prompt;
  }
  delete projected.mode;
  if (isV2AgentMode(raw.mode)) {
    projected.mode = raw.mode;
  }

  const rules: PermissionRule[] = [];

  if (typeof raw.tools === "object" && raw.tools !== null && !Array.isArray(raw.tools)) {
    for (const [action, enabled] of Object.entries(raw.tools)) {
      for (const v2Action of v2PermissionActions(action)) {
        rules.push({ action: v2Action, resource: "*", effect: enabled === true ? "allow" : "deny" });
      }
    }
  }
  if (typeof raw.permission === "object" && raw.permission !== null && !Array.isArray(raw.permission)) {
    for (const [action, resourceMap] of Object.entries(raw.permission)) {
      if (typeof resourceMap !== "object" || resourceMap === null || Array.isArray(resourceMap)) {
        throw new Error(
          `agent projection: permission.${action} must be a resource -> effect map`,
        );
      }
      for (const [resource, effect] of Object.entries(resourceMap)) {
        if (!isPermissionEffect(effect)) {
          throw new Error(
            `agent projection: permission.${action}.${resource} carries non-effect value ${JSON.stringify(effect)} (expected allow|deny|ask)`,
          );
        }
        for (const v2Action of v2PermissionActions(action)) {
          rules.push({ action: v2Action, resource, effect });
        }
      }
    }
  }

  projected.permissions = rules;
  return projected as ProjectedAgent;
}
