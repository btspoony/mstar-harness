import type { AssignmentFields, IntegrationMergeLease } from "./contracts.js";
import type { GateResult, ValidationResult } from "./core.js";

/** All hosts the engine knows about. */
export const HOST_IDS = [
  "opencode",
  "omp",
  "pi",
  "dsh",
  "cursor",
  "codex",
  "kimi",
  "zcode",
  "devin",
  "agy",
  "qoder",
  "stepcode",
  "claude",
] as const;
export type HostId = (typeof HOST_IDS)[number];

/** Result of `detectHost`: a detectable host or `ambiguous`. */
export type DetectResult = Exclude<HostId, "pi"> | "ambiguous";

/** Tool-shape and explicit identity tokens accepted by `detectHost`. */
export const TOOL_SIGNALS = [
  "claude",
  "qoder",
  "stepcode",
  "cron_create",
  "create_goal",
  "run_subagent",
  "read_subagent",
  "message_user",
  "devin_*",
  "invoke_subagent",
  "define_subagent",
  "manage_subagents",
  "ask_question",
  "update_steps",
  "swarm",
  "post_message",
  "read_board",
  "swarm_wait",
  "run_workflow",
  "subagent_type",
  "question",
  "task_subagent",
  "task_agent_batch",
  "ask",
  "hub",
  "subagent",
  "team_task_create",
  "Agent",
  "AgentSwarm",
  "AskUserQuestion",
  "EnterPlanMode",
  "TodoWrite",
  "plan_slash",
  "goal",
  "functions.*",
  "tool_search",
] as const;
export type ToolSignal = (typeof TOOL_SIGNALS)[number];

/**
 * Detect the active host from explicit session identity or tool shapes.
 */
export function detectHost(signals: readonly ToolSignal[]): DetectResult {
  const s = new Set(signals);
  if (s.has("stepcode") || s.has("cron_create") || s.has("create_goal")) return "stepcode";
  if (s.has("qoder")) return "qoder";
  if (s.has("claude")) return "claude";
  if (s.has("run_subagent") || s.has("read_subagent") || s.has("message_user") || s.has("devin_*")) return "devin";
  if (
    s.has("invoke_subagent") ||
    s.has("define_subagent") ||
    s.has("manage_subagents") ||
    s.has("ask_question") ||
    s.has("update_steps") ||
    s.has("swarm") ||
    s.has("post_message") ||
    s.has("read_board") ||
    s.has("swarm_wait") ||
    s.has("run_workflow")
  ) return "agy";
  if (s.has("subagent_type")) return "cursor";
  if (s.has("question") || s.has("task_subagent")) return "opencode";
  if (s.has("task_agent_batch") || s.has("ask") || s.has("hub")) return "omp";
  if (s.has("subagent") && s.has("goal") && !s.has("team_task_create")) return "ambiguous";
  if (s.has("subagent") || s.has("team_task_create")) return "dsh";
  if (s.has("AgentSwarm")) return "kimi";
  if (s.has("Agent") || s.has("AskUserQuestion") || s.has("EnterPlanMode") || s.has("TodoWrite")) return "zcode";
  if (s.has("plan_slash") || s.has("goal") || s.has("functions.*") || s.has("tool_search")) return "codex";
  return "ambiguous";
}

/** Core entry skills exposed in the `core` tier. */
export const CORE_ENTRY_SKILLS = [
  "mstar-prepare",
  "mstar-coding-behavior",
  "mstar-verification",
  "mstar-design-md",
  "mstar-design-system",
  "drt",
] as const;

/** Curated non-`mstar-*` companion skills exposed in both tiers. */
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

/** Full-only orchestrator skills bundled outside the `core` tier. */
export const FULL_ONLY_SKILLS = ["orche", "pm", "pm-iteration", "mgr"] as const;

const CORE_TIER_SKILL_SET = new Set<string>([...CORE_ENTRY_SKILLS, ...COMPANION_SKILLS]);
const FULL_ONLY_SKILL_SET = new Set<string>(FULL_ONLY_SKILLS);

/** Whether `skill` is part of the `core` tier. */
export function isCoreTierSkill(skill: string): boolean {
  if (FULL_ONLY_SKILL_SET.has(skill)) return false;
  return CORE_TIER_SKILL_SET.has(skill) || !skill.startsWith("mstar-");
}

/** Skill name + optional skill-relative path for skill-root resolution. */
export type SkillRootPaths = { skill: string; rel?: string };

/**
 * Resolve the loaded skill root for a host (mstar-host § Runtime Capability Protocol).
 */
export function resolveSkillRoot(host: HostId, paths: SkillRootPaths): string {
  const { skill, rel } = paths;
  const suffix = rel === undefined || rel === "" ? "" : `/${rel}`;
  switch (host) {
    case "omp":
      return `skill://${skill}${suffix}`;
    case "cursor":
      return `~/.cursor/plugins/local/morning-star-harness/skills/${skill}${suffix}`;
    case "agy":
      return `~/.gemini/config/plugins/morning-star-harness/skills/${skill}${suffix}`;
    case "codex":
      return `skills/${skill}${suffix}`;
    case "opencode":
      return `harness-skills/${skill}${suffix}`;
    case "kimi":
    case "devin":
    case "qoder":
    case "stepcode":
    case "zcode":
      return `./skills/${skill}${suffix}`;
    case "claude":
      return `\${CLAUDE_SKILL_DIR}/../${skill}${suffix}`;
    case "dsh":
      return `$DSH_BUNDLED_SKILL_DIR/${skill}${suffix}`;
    case "pi":
      return `deferred: pi has no plugin API in v1 \u2014 skill-root resolution lands with its adapter (roadmap \u00a78.4)`;
  }
}

/**
 * Shared host-adapter contract (roadmap §8.4).
 */
export interface HostAdapter {
  host: HostId;
  beforeStatusWrite?: (path: string, doc: unknown) => Promise<ValidationResult>;
  beforeDispatch?: (assignment: AssignmentFields) => Promise<GateResult>;
  beforeMerge?: (lease: IntegrationMergeLease) => Promise<GateResult>;
  log: (level: "info" | "warn" | "error", msg: string) => void;
}
