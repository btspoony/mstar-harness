import type { SkillLevel } from "./setup/skill-tiers";

export const SUPPORTED_TARGETS = ["opencode", "cursor", "codex", "zcode", "omp", "dsh", "kimi", "agy"] as const;
export type Target = (typeof SUPPORTED_TARGETS)[number];
export type Scope = "global" | "project";

export type McpProfile = "runtime" | "full";

export type InitOptions = {
  target?: Target;
  scope?: Scope;
  output?: string;
  level?: SkillLevel;
  withMcp?: boolean;
  mcpProfile?: McpProfile;
  dryRun?: boolean;
  noFallbacks?: boolean;
  noGlobalCli?: boolean;
  orcheModel?: string;
  strategicModels?: string;
  devModels?: string;
  otherModels?: string;
};

/**
 * Injectable subprocess seam for executable lookup and generation probes.
 * The runner receives a command and timeout hint; the default runner aborts
 * the child, and callers independently race its promise so a runner that
 * ignores the hint cannot block indefinitely.
 */
export type ProbeCommandRunner = (
  command: readonly string[],
  opts: { timeoutMs: number },
) => Promise<string>;

/** Optional write-set opts for the opencode config-mode adapter. */
export type MutateConfigForInitOptions = {
  pluginVersion?: string;
  dryRun?: boolean;
  level?: SkillLevel;
  withMcp?: boolean;
  mcpProfile?: McpProfile;
  /** Test seam overriding executable-PATH lookup; absent in production.
   *  see packages/cli/test/command-adapter.test.ts */
  presenceRunner?: ProbeCommandRunner;
};

export type ModelSelections = {
  orche: string[];
  strategic: string[];
  dev: string[];
  others: string[];
};

/** What an install-mode run left behind. `pluginVersion` is the version that is
 *  actually installed or linked afterwards, not the one that was requested.
 *  see packages/cli/test/dsh-adapter.test.ts */
type InstallInitResult = {
  location: string;
  notes: string[];
  pluginVersion?: string;
};

/** Flags forwarded to an install-mode adapter's runInstallInit. */
export type InstallInitFlags = {
  noFallbacks?: boolean;
  level?: SkillLevel;
  withMcp?: boolean;
  mcpProfile?: McpProfile;
  /** Version the host install must pin, resolved by the CLI before any
   *  host mutation (published latest when newer, else the running version).
   *  see packages/cli/test/global-cli.test.ts */
  pluginVersion?: string;
};

export type AgentAdapter = {
  /** Whether this target installs a host plugin at the chosen version. Targets
   *  that only register a marketplace or write config must not be reported as
   *  having installed one.
   *  see packages/cli/test/agy-adapter.test.ts */
  installsPlugin?: boolean;
  /** The scope this target installs into when the caller passes none. Defaults
   *  to `project`; a target whose host has only one installation says so here.
   *  see packages/cli/test/omp-adapter.test.ts */
  defaultScope?: Scope;
  target: Target;
  mode: "config" | "install";
  resolveConfigPath?: (scope: Scope, outputPath?: string) => string;
  mutateConfigForInit?: (
    config: Record<string, unknown>,
    assignments: Record<string, string>,
    opts?: MutateConfigForInitOptions,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  validateConfig?: (config: Record<string, unknown>, opts?: MutateConfigForInitOptions) => string[];
  runInstallInit?: (
    scope: Scope,
    dryRun: boolean,
    initFlags?: InstallInitFlags,
  ) => InstallInitResult | Promise<InstallInitResult>;
  printPostSetupSummary?: (config: Record<string, unknown>, opts?: MutateConfigForInitOptions) => void;
};
