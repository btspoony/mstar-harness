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

/**
 * see packages/commands/src/tool-profiles.ts — the coverage rule, held here so
 * the declaration is checked against the catalogue the transport loads. A
 * profile list that names a command the catalogue no longer has, lists one
 * twice, or leaves an MCP-published id unclassified is a defect, not a default.
 */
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

  test("names the maintenance set the plan declared", () => {
    expect([...MAINTENANCE_TOOL_PROFILE].sort()).toEqual([
      "artifact.pack",
      "artifact.unpack",
      "artifact.verify",
      "host.plugin",
      "issue-sync.apply",
      "issue-sync.ingest",
      "issue-sync.pending",
      "issue.tech-debt",
      "iteration.planboard",
      "persist.delete",
      "persist.get",
      "persist.list",
      "persist.write",
      "plan.findings-cleanup",
      "roles.validate",
    ]);
    for (const id of ["artifact.pack", "artifact.unpack", "artifact.verify"]) {
      expect(RUNTIME_TOOL_PROFILE).not.toContain(id);
    }
  });

  // Executing-unit procedures call these two: `status.validate` is the
  // coordinator's CAS read and `lint` the acceptance/close corpus gate, so the
  // default connection must publish them.
  // see docs/knowledge/architecture-patterns/tool-surface-folding-and-seat-derivation.md
  test("the executing-unit corpus read and lint ids stay on the runtime profile", () => {
    expect(RUNTIME_TOOL_PROFILE).toContain("status.validate");
    expect(RUNTIME_TOOL_PROFILE).toContain("lint");
    expect(toolProfileOf("status.validate")).toBe("runtime");
    expect(toolProfileOf("lint")).toBe("runtime");
  });

  test("an id missing from the catalogue, a duplicated id and an unclassified id each fail", () => {
    const absent = coverageProblems(CATALOGUE, [...RUNTIME_TOOL_PROFILE, "plan.not-a-command"], MAINTENANCE_TOOL_PROFILE);
    expect(absent).toEqual(["plan.not-a-command: not a canonical command id"]);

    const duplicated = coverageProblems(CATALOGUE, [...RUNTIME_TOOL_PROFILE, "roles.validate"], MAINTENANCE_TOOL_PROFILE);
    expect(duplicated).toEqual(["roles.validate: listed in both profiles"]);

    const unclassified = coverageProblems(
      CATALOGUE,
      RUNTIME_TOOL_PROFILE.filter((id) => id !== "plan.prepare"),
      MAINTENANCE_TOOL_PROFILE,
    );
    expect(unclassified).toEqual(["plan.prepare: MCP-published but in neither profile"]);

    const cliOnlyMember = coverageProblems(CATALOGUE, [...RUNTIME_TOOL_PROFILE, "store.init"], MAINTENANCE_TOOL_PROFILE);
    expect(cliOnlyMember).toEqual(["store.init: CLI-only commands belong to neither profile"]);
  });

  test("an id in neither list is refused rather than defaulted to runtime", () => {
    expect(() => toolProfileOf("plan.not-a-command")).toThrow(RangeError);
    expect(toolProfileOf("plan.prepare")).toBe("runtime");
    expect(toolProfileOf("iteration.planboard")).toBe("full");
  });
});

describe("selectToolProfile", () => {
  test("runtime publishes exactly the non-maintenance catalogue and hides the maintenance set", () => {
    const { published, hidden } = selectToolProfile(CATALOGUE, "runtime");
    expect(published.map(({ id }) => id)).toEqual(CATALOGUE.map(({ id }) => id).filter((id) => !MAINTENANCE_TOOL_PROFILE.includes(id)));
    expect(hidden.map(({ id }) => id)).toEqual([...MAINTENANCE_TOOL_PROFILE]);
    expect(published).toHaveLength(CATALOGUE.length - MAINTENANCE_TOOL_PROFILE.length);
  });

  test("full publishes the whole catalogue and hides nothing", () => {
    const { published, hidden } = selectToolProfile(CATALOGUE, "full");
    expect(published.map(({ id }) => id)).toEqual(CATALOGUE.map(({ id }) => id));
    expect(hidden).toEqual([]);
  });

  test("CLI-only definitions stay published on both profiles", () => {
    for (const profile of TOOL_PROFILES) {
      const { published } = selectToolProfile(CATALOGUE, profile);
      const ids = published.map(({ id }) => id);
      for (const id of Object.keys(CLI_ONLY_COMMANDS)) expect([profile, id, ids.includes(id)]).toEqual([profile, id, true]);
    }
  });
});
