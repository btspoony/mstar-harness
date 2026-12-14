import { describe, expect, test } from "bun:test";
import { recoveryAction, recoveryArgv, renderRecovery } from "../src/refusal-recovery.js";

/**
 * The seven cells whose retry provably lands on the refusal that published it.
 * Each publishes ONE typed terminal action and no argv, so no operator is taught
 * to repeat an invalid command. The guidance names the fact that must change.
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
    details: {},
  },
  {
    code: "collaboration.observation-stale",
    reason: "observation-refresh-required",
    guidance: /fresh host traversal/,
    details: {},
  },
  {
    code: "remote.dispatch-refused",
    reason: "dispatch-observation-incomplete",
    guidance: /complete traversal that began after the conflict evidence/,
    details: {},
  },
  {
    code: "remote.operation-conflict",
    reason: "receipt-conflicts-with-recorded-attempt",
    guidance: /match that recorded attempt/,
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
    });
  }
});

describe("stale-binding names the observed generation so the adopt retry is executable", () => {
  test("the registry substitutes the producer's own store id", () => {
    const details = { store_id: "store-observed-1", expected_store_id: "store-stale-0" };
    expect(recoveryArgv("collaboration.stale-binding", details)).toEqual([
      ["mstar", "store", "collaboration", "adopt", "--harness", "<harness>", "--expect-store", "store-observed-1"],
    ]);
    expect(renderRecovery("collaboration.stale-binding", details)).toContain("--expect-store store-observed-1");
  });
});
