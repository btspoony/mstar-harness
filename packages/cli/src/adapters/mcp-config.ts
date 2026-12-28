import { ensureObject, readJson, writeJson } from "../utils";
import type { McpProfile } from "../types";

export const MCP_PROFILES = ["runtime", "full"] as const;

export function isMcpProfile(value: string): value is McpProfile {
  return (MCP_PROFILES as readonly string[]).includes(value);
}

export const DEFAULT_MCP_PROFILE: McpProfile = "runtime";

/** The `npx` argv for the explicit `--with-mcp` opt-in launcher. */
export function mcpLauncherArgs(version: string, profile: McpProfile, extraArgs: readonly string[] = []): string[] {
  return [
    "-y",
    `@mstar-harness/cli@${version}`,
    "mcp",
    ...(profile === "full" ? ["--profile", "full"] : []),
    ...extraArgs,
  ];
}

export function mcpServerConfig(
  version: string,
  profile: McpProfile,
  opts: { local?: boolean; extraArgs?: readonly string[] } = {},
): Record<string, unknown> {
  const args = mcpLauncherArgs(version, profile, opts.extraArgs);
  return opts.local
    ? { type: "local", command: ["npx", ...args] }
    : { command: "npx", args };
}

/** Merge the opt-in Morning Star server into an `mcpServers` JSON file. */
export function writeMcpServersFile(
  filePath: string,
  version: string,
  profile: McpProfile,
  opts: { dryRun: boolean; notes: string[]; extraArgs?: readonly string[] },
): void {
  if (opts.dryRun) {
    opts.notes.push(`Would write MCP config: ${filePath}`);
    return;
  }
  const existing = readJson(filePath);
  const servers = ensureObject(existing.mcpServers);
  servers["morning-star"] = mcpServerConfig(version, profile, { extraArgs: opts.extraArgs });
  existing.mcpServers = servers;
  writeJson(filePath, existing);
  opts.notes.push(`Wrote MCP config: ${filePath}`);
}
