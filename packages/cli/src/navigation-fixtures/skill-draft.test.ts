import { afterAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCommandDefinitions } from "../../../commands/src/definitions.js";
import { defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import { cleanupAll, run, type Fixture, type Probe } from "../../test/support/fixture-matrix.js";

export const GROUP_IDS = ["skill-draft.generate", "skill-draft.promote"] as const;

const DATE = "2026-12-27";
const NAME = "fixture-skill";

afterAll(() => cleanupAll());

function draftInput(f: Fixture): string {
  const input = join(f.scratch, "sample.md");
  writeFileSync(input, "## Fixture sample\nSummarize the merged release.\n", "utf8");
  return input;
}

export const PROBES: Record<string, Probe> = {
  "skill-draft.generate": {
    ok: (f) => run(f, "skill-draft.generate", { name: NAME, input: [draftInput(f)], date: DATE }),
    refused: (f) => run(f, "skill-draft.generate", { name: NAME, input: [join(f.scratch, "missing.md")], date: DATE }),
  },
  "skill-draft.promote": {
    ok: async (f) => {
      const generated = await run(f, "skill-draft.generate", { name: NAME, input: [draftInput(f)], date: DATE });
      if (generated.status !== "ok") throw new Error(`skill-draft.generate fixture failed: ${generated.code}`);
      return run(f, "skill-draft.promote", { draft: join(f.harness, "notes", DATE, "skill-drafts", NAME), target: join(f.scratch, "promoted-skill") });
    },
    refused: (f) => run(f, "skill-draft.promote", { draft: join(f.scratch, "missing-draft") }),
  },
};

describe("skill-draft inventory", () => {
  test("skill-draft family commands match GROUP_IDS", () => {
    const live = getCommandDefinitions()
      .map((definition) => definition.id)
      .filter((id) => id.startsWith("skill-draft."))
      .sort();
    expect(live).toEqual([...GROUP_IDS].sort());
  });
});

defineGroupMatrix("skill-draft navigation fixtures", GROUP_IDS, PROBES);
