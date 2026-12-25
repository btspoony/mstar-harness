import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { getCommandDefinitions } from "../../../commands/src/definitions.js";
import { defineGroupMatrix } from "../../test/support/navigation-group-matrix.js";
import {
  cleanupAll, run,
  type Fixture, type Probe,
} from "../../test/support/fixture-matrix.js";

export const GROUP_IDS = ["view.serve", "view.decisions", "view.list"] as const;

afterAll(() => cleanupAll());

function ensureViewRoots(f: Fixture): void {
  for (const root of ["notes", "iterations", "evidence"]) {
    mkdirSync(join(f.harness, root), { recursive: true });
  }
}

export const PROBES: Record<string, Probe> = {
  "view.serve": {
    ok: (f) => run(f, "view.serve", { harness: f.harness }, {
      startView: async () => ({
        url: "http://127.0.0.1:1234/?token=fixture",
        port: 1234,
        close: async () => {},
      }),
    }),
    refused: (f) => run(f, "view.serve", { harness: f.harness }, {
      startView: async () => {
        throw Object.assign(new Error("fixture view refusal"), { code: "view.harness-unavailable" });
      },
    }),
  },
  "view.decisions": {
    ok: async (f) => {
      ensureViewRoots(f);
      return run(f, "view.decisions", { harness: f.harness });
    },
    refused: async (f) => {
      ensureViewRoots(f);
      return run(f, "view.decisions", { harness: f.harness, bundle: "missing" });
    },
  },
  "view.list": {
    ok: async (f) => {
      ensureViewRoots(f);
      return run(f, "view.list", { harness: f.harness });
    },
    refused: async (f) => {
      return run(f, "view.list", { harness: join(f.harness, "missing-harness") });
    },
  },
};

describe("view inventory", () => {
  test("view family commands match GROUP_IDS", () => {
    const live = getCommandDefinitions()
      .map((definition) => definition.id)
      .filter((id) => id.startsWith("view."))
      .sort();
    expect(live).toEqual([...GROUP_IDS].sort());
  });
});

defineGroupMatrix("view navigation fixtures", GROUP_IDS, PROBES);
