import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DOCTOR_TARGETS = ["opencode", "cursor", "codex", "zcode", "omp", "dsh", "kimi", "agy"] as const;
export type DoctorTarget = (typeof DOCTOR_TARGETS)[number];
export type DoctorScope = "global" | "project";
export type DetectedDoctorTarget = { target: DoctorTarget; scope: DoctorScope };

/**
 * Auto-detect configured host targets for bare `mstar doctor` (no `--target`).
 * Checks project-local markers first when scope is omitted, falling back to
 * global host roots only when no project-local target is configured.
 * see packages/commands/src/families/local.ts
 */
export function detectDoctorTargets(options: {
  projectRoot: string;
  home?: string;
  scope?: DoctorScope;
}): DetectedDoctorTarget[] {
  const home = options.home ?? os.homedir();
  const envDir = (name: string): string | undefined => {
    const value = process.env[name]?.trim();
    return value ? value : undefined;
  };
  const projectCandidates: Array<{ target: DoctorTarget; markers: string[] }> = [
    { target: "opencode", markers: [path.join(options.projectRoot, "opencode.json")] },
    { target: "cursor", markers: [path.join(options.projectRoot, ".cursor-plugin"), path.join(options.projectRoot, ".cursor")] },
    { target: "codex", markers: [path.join(options.projectRoot, ".codex")] },
    { target: "agy", markers: [path.join(options.projectRoot, ".agents", "agents")] },
    { target: "zcode", markers: [path.join(options.projectRoot, ".zcode")] },
  ];
  const globalCandidates: Array<{ target: DoctorTarget; markers: string[] }> = [
    { target: "opencode", markers: [path.join(home, ".config", "opencode", "opencode.json")] },
    { target: "cursor", markers: [path.join(home, ".cursor")] },
    { target: "codex", markers: [path.join(home, ".codex")] },
    {
      target: "agy",
      markers: [
        path.join(home, ".gemini", "config", "plugins", "morning-star-harness"),
        path.join(home, ".gemini", "config", "agents"),
      ],
    },
    { target: "omp", markers: [path.join(home, ".omp")] },
    { target: "dsh", markers: [envDir("DSH_HOME") ?? path.join(home, ".dsh")] },
    { target: "zcode", markers: [path.join(home, ".zcode")] },
    { target: "kimi", markers: [envDir("KIMI_CODE_HOME") ?? path.join(home, ".kimi-code")] },
  ];
  const exists = (markers: string[]) => markers.some((candidate) => fs.existsSync(candidate));
  if (options.scope === "project") {
    return projectCandidates.filter((entry) => exists(entry.markers)).map((entry) => ({ target: entry.target, scope: "project" }));
  }
  if (options.scope === "global") {
    return globalCandidates.filter((entry) => exists(entry.markers)).map((entry) => ({ target: entry.target, scope: "global" }));
  }
  const projectHits = projectCandidates.filter((entry) => exists(entry.markers)).map((entry) => ({ target: entry.target, scope: "project" as const }));
  if (projectHits.length > 0) return projectHits;
  return globalCandidates.filter((entry) => exists(entry.markers)).map((entry) => ({ target: entry.target, scope: "global" as const }));
}
