import { describe, expect, test } from "bun:test";
import { CLI_ONLY_COMMANDS, isCliOnlyCommand } from "./cli-only.js";
import { getCommandDefinitions } from "./definitions.js";
import type { CommandDefinition } from "./types.js";
import {
  DEFAULT_TOOL_PROFILE,
  MAINTENANCE_TOOL_PROFILE,
  RUNTIME_TOOL_PROFILE,
  TOOL_PROFILES,
  isToolProfile,
  selectToolProfile,
  toolProfileOf,
} from "./tool-profiles.js";

const CATALOGUE = getCommandDefinitions();
const MCP_PUBLISHED = CATALOGUE.map(({ id }) => id).filter((id) => !isCliOnlyCommand(id));

function coverageProblems(
  definitions: readonly CommandDefinition[],
  runtime: readonly string[],
  maintenance: readonly string[],
): string[] {
  const catalogue = new Set(definitions.map(({ id }) => id));
  const problems: string[] = [];
  for (const id of [...runtime, ...maintenance]) {
    if (!catalogue.has(id)) problems.push(`${id}: not a canonical command id`);
    if (isCliOnlyCommand(id)) problems.push(`${id}: CLI-only commands belong to neither profile`);
  }
  for (const id of runtime) if (maintenance.includes(id)) problems.push(`${id}: listed in both profiles`);
  for (const id of catalogue) {
    if (isCliOnlyCommand(id)) continue;
    const listed = runtime.includes(id) || maintenance.includes(id);
    if (!listed) problems.push(`${id}: MCP-published but in neither profile`);
  }
  return problems;
}

describe("tool profile declaration", () => {
  test("declares the two profile names and defaults to runtime", () => {
    expect(TOOL_PROFILES).toEqual(["runtime", "full"]);
    expect(DEFAULT_TOOL_PROFILE).toBe("runtime");
    expect(isToolProfile("runtime")).toBe(true);
    expect(isToolProfile("full")).toBe(true);
    expect(isToolProfile("store")).toBe(false);
    expect(isToolProfile("")).toBe(false);
  });

  test("covers every MCP-published id exactly once and leaves the CLI-only set alone", () => {
    expect(coverageProblems(CATALOGUE, RUNTIME_TOOL_PROFILE, MAINTENANCE_TOOL_PROFILE)).toEqual([]);
    expect(new Set([...RUNTIME_TOOL_PROFILE, ...MAINTENANCE_TOOL_PROFILE]).size).toBe(MCP_PUBLISHED.length);
    for (const id of Object.keys(CLI_ONLY_COMMANDS)) {
      expect(toolProfileOf(id)).toBe("cli-only");
      expect(MAINTENANCE_TOOL_PROFILE).not.toContain(id);
      expect(RUNTIME_TOOL_PROFILE).not.toContain(id);
    }
  });

  test("runtime is exactly the core control-plane families and full holds the remainder", () => {
    const core = CATALOGUE.filter((definition) =>
      ["status", "run", "planboard", "verify", "view", "schema"].includes(definition.cli.path[0] ?? "")
      && !isCliOnlyCommand(definition.id)
      && !MAINTENANCE_TOOL_PROFILE.includes(definition.id));
    expect([...RUNTIME_TOOL_PROFILE].sort()).toEqual(core.map(({ id }) => id).sort());
    for (const id of ["lint", "issue.list", "roles.validate", "host.plugin", "artifact.pack"]) {
      expect([id, MAINTENANCE_TOOL_PROFILE.includes(id)]).toEqual([id, true]);
      expect([id, RUNTIME_TOOL_PROFILE.includes(id)]).toEqual([id, false]);
    }
    for (const family of ["worktree", "issue", "milestone", "audit", "roles", "review", "pr", "harness", "host"]) {
      const familyIds = MCP_PUBLISHED.filter((id) => id.split(".")[0] === family);
      expect(familyIds.length).toBeGreaterThan(0);
      for (const id of familyIds) expect([id, MAINTENANCE_TOOL_PROFILE.includes(id)]).toEqual([id, true]);
    }
    expect(MAINTENANCE_TOOL_PROFILE).toContain("lint");
    expect(MAINTENANCE_TOOL_PROFILE).not.toContain("schema");
  });

  test("runtime includes run and status snapshot while lint stays full-profile", () => {
    expect(RUNTIME_TOOL_PROFILE).toContain("status.snapshot");
    expect(RUNTIME_TOOL_PROFILE).toContain("run.status");
    expect(toolProfileOf("status.snapshot")).toBe("runtime");
    expect(toolProfileOf("lint")).toBe("full");
  });

  test("an id missing from the catalogue, a duplicated id and an unclassified id each fail", () => {
    const absent = coverageProblems(CATALOGUE, [...RUNTIME_TOOL_PROFILE, "run.not-a-command"], MAINTENANCE_TOOL_PROFILE);
    expect(absent).toEqual(["run.not-a-command: not a canonical command id"]);

    const duplicated = coverageProblems(CATALOGUE, [...RUNTIME_TOOL_PROFILE, "lint"], MAINTENANCE_TOOL_PROFILE);
    expect(duplicated).toEqual(["lint: listed in both profiles"]);

    const unclassified = coverageProblems(
      CATALOGUE,
      RUNTIME_TOOL_PROFILE.filter((id) => id !== "run.status"),
      MAINTENANCE_TOOL_PROFILE,
    );
    expect(unclassified).toEqual(["run.status: MCP-published but in neither profile"]);

    const cliOnlyMember = coverageProblems(CATALOGUE, [...RUNTIME_TOOL_PROFILE, "store.upgrade"], MAINTENANCE_TOOL_PROFILE);
    expect(cliOnlyMember).toEqual(["store.upgrade: CLI-only commands belong to neither profile"]);
  });

  test("an id in neither list is refused rather than defaulted to runtime", () => {
    expect(() => toolProfileOf("run.not-a-command")).toThrow(RangeError);
    expect(toolProfileOf("run.status")).toBe("runtime");
    expect(toolProfileOf("lint")).toBe("full");
  });
});

describe("selectToolProfile", () => {
  test("runtime publishes exactly the non-maintenance catalogue and hides the maintenance set", () => {
    const { published, hidden } = selectToolProfile(CATALOGUE, "runtime");
    const expected = CATALOGUE.filter(({ id }) => !MAINTENANCE_TOOL_PROFILE.includes(id)).map(({ id }) => id).sort();
    expect(published.map(({ id }) => id).sort()).toEqual(expected);
    expect(hidden.map(({ id }) => id).sort()).toEqual([...MAINTENANCE_TOOL_PROFILE].sort());
  });

  test("full publishes the whole catalogue and hides nothing", () => {
    const { published, hidden } = selectToolProfile(CATALOGUE, "full");
    expect(hidden).toEqual([]);
    expect(published.map(({ id }) => id).sort()).toEqual(CATALOGUE.map(({ id }) => id).sort());
  });

  test("CLI-only definitions stay published on both profiles", () => {
    const cliOnly = Object.keys(CLI_ONLY_COMMANDS).sort();
    for (const profile of TOOL_PROFILES) {
      const { published } = selectToolProfile(CATALOGUE, profile);
      expect(published.map(({ id }) => id).filter((id) => cliOnly.includes(id)).sort()).toEqual(cliOnly);
    }
  });
});
