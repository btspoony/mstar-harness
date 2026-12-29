import { describe, expect, test } from "bun:test";
import { recoveryAction, recoveryArgv, renderRecovery } from "../src/refusal-recovery.js";

/**
 * see packages/commands/src/refusal-recovery.ts (terminal) — the converted cells publish
 * ONE typed terminal action and no argv, so no operator is taught to repeat an invalid command.
 */
const CONVERTED = [
  {
    code: "collaboration.cutover-required",
    reason: "cutover-source-incomplete",
    guidance: /only the release that wrote it can stage/,
    details: {},
  },
  {
    code: "collaboration.cutover-conflict",
    reason: "cutover-manifest-foreign",
    guidance: /with the release that wrote the combined source/,
    details: {},
  },
  {
    code: "collaboration.not-initialized",
    reason: "collaboration-authority-absent",
    guidance: /No collaboration authority exists in this checkout/,
    details: { store_authority_absent: true },
  },
  {
    code: "collaboration.observation-stale",
    reason: "observation-refresh-required",
    guidance: /fresh host traversal/,
    details: {},
  },
  {
    code: "pr.merge-gate.unresolved",
    reason: "merge-threads-unresolved",
    guidance: /still unresolved/,
    details: {},
  },
] as const;

describe("self-looping recovery arms publish a typed terminal action", () => {
  for (const cell of CONVERTED) {
    test(`${cell.code} names ${cell.reason} and emits no argv`, () => {
      expect(recoveryArgv(cell.code, { ...cell.details })).toBeUndefined();
      expect(recoveryAction(cell.code, { ...cell.details })).toEqual({ kind: "terminal", reason: cell.reason });
      const text = renderRecovery(cell.code, { ...cell.details });
      expect(text).toBeDefined();
      expect(text).toMatch(cell.guidance);
      if (cell.code === "collaboration.not-initialized") {
        expect(text).toContain("mstar store collaboration restore --harness <abs> --backup <abs-manifest>");
        expect(text).not.toContain("run mstar store init");
      }
    });
  }
});

test("collaboration.cutover-required remains terminal with no argv", () => {
  expect(recoveryArgv("collaboration.cutover-required", {})).toBeUndefined();
});

describe("stale-binding names the observed generation so the adopt retry is executable", () => {
  test("producer details substitute the observed store id in argv and prose while harness stays a placeholder", () => {
    const details = { store_id: "store-observed-1", expected_store_id: "store-stale-0" };
    expect(recoveryArgv("collaboration.stale-binding", details)).toEqual([
      ["mstar", "store", "collaboration", "adopt", "--harness", "<abs>", "--expect-store", "store-observed-1"],
    ]);
    const rendered = renderRecovery("collaboration.stale-binding", details);
    expect(rendered).toContain("--harness <abs> --expect-store store-observed-1");
    expect(rendered).not.toContain("store-stale-0");
    expect(rendered).not.toContain("--expect-store <store-id>");
  });

  test("without an observed store id the registry keeps the placeholder", () => {
    expect(recoveryArgv("collaboration.stale-binding", {})).toEqual([
      ["mstar", "store", "collaboration", "adopt", "--harness", "<abs>", "--expect-store", "<store-id>"],
    ]);
    expect(renderRecovery("collaboration.stale-binding", {})).toContain("--expect-store <store-id>");
  });
});
