import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getCommandDefinitions } from "../../../commands/src/definitions.js";
import { defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import { cleanupAll, run, type Fixture, type Probe } from "../../test/support/fixture-matrix.js";

export const GROUP_IDS = ["artifact.pack", "artifact.verify", "artifact.unpack"] as const;

afterAll(() => cleanupAll());

function writeAnchor(f: Fixture): string {
  const anchor = join(f.scratch, "anchor");
  mkdirSync(anchor, { recursive: true });
  writeFileSync(join(anchor, "goal-contract.md"), "# Goal\nFixture anchor.\n", "utf8");
  return anchor;
}

async function packFixtureBundle(f: Fixture, name: string): Promise<string> {
  const anchor = writeAnchor(f);
  const bundle = join(f.scratch, name);
  const packed = await run(f, "artifact.pack", { out: bundle, anchor });
  if (packed.status !== "ok") throw new Error(`artifact.pack fixture failed: ${packed.code}`);
  return bundle;
}

export const PROBES: Record<string, Probe> = {
  "artifact.pack": {
    ok: async (f) => {
      const anchor = writeAnchor(f);
      return run(f, "artifact.pack", { out: join(f.scratch, "bundle"), anchor });
    },
    refused: (f) => run(f, "artifact.pack", { out: join(f.scratch, "empty-bundle") }),
  },
  "artifact.verify": {
    ok: async (f) => run(f, "artifact.verify", { bundle: await packFixtureBundle(f, "verify-bundle") }),
    refused: (f) => run(f, "artifact.verify", { bundle: join(f.scratch, "missing-bundle") }),
  },
  "artifact.unpack": {
    ok: async (f) => {
      const bundle = await packFixtureBundle(f, "unpack-bundle");
      return run(f, "artifact.unpack", { bundle, out: join(f.scratch, "unpacked") });
    },
    refused: (f) =>
      run(f, "artifact.unpack", {
        bundle: join(f.scratch, "missing-bundle"),
        out: join(f.scratch, "unpacked-missing"),
      }),
  },
};

describe("artifact inventory", () => {
  test("artifact family commands match GROUP_IDS", () => {
    const live = getCommandDefinitions()
      .map((definition) => definition.id)
      .filter((id) => id.startsWith("artifact."))
      .sort();
    expect(live).toEqual([...GROUP_IDS].sort());
  });
});

defineGroupMatrix("artifact navigation fixtures", GROUP_IDS, PROBES);
