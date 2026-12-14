import { afterAll, describe, expect, test } from "bun:test";
import { envelope, fillHoles, runCli } from "../../src/fixture-navigation.test-support.js";
import {
  assertOutcomeNavigation, cleanupAll, isUnreachableOutcome, newFixture, type Fixture, type Probe,
} from "../../src/navigation-fixtures/fixture-matrix.test-support.js";

function nextSlots(f: Fixture): Record<string, string> {
  return {
    "<harness>": f.harness,
    "<plan-file>": f.planFile,
    "<workflow-id>": f.workflowId,
    "<plan-id>": f.planId,
    "<absolute-path>": f.root,
    "<branch>": "feature/walk",
    "<json-progress-object>": JSON.stringify({ status: "InProgress", summary: "matrix", evidence_paths: [] }),
    "<json-array>": "[]",
    "<new-session-id>": "walk-replacement",
  };
}

function executeNext(f: Fixture, argv: readonly string[], depth = 0): void {
  const filled = fillHoles(argv, f, nextSlots(f));
  const result = envelope(runCli(filled, f.root, "walk-holder").stdout);
  expect({ command: filled.join(" "), status: result.status }).not.toMatchObject({ status: "usage" });
  expect(result.status, `${filled.join(" ")} -> ${result.code}: ${result.message}`).not.toBe("error");
  // Execute each emitted continuation once; nested continuations are followed
  // to a bounded depth so producer cycles (status <-> progress) cannot loop.
  if (result.next !== undefined && depth < 2) {
    for (const next of result.next) executeNext(f, next, depth + 1);
  }
}

/** Register a fail-closed fixture matrix for one group; every id needs both ok and refused probes. */
export function defineGroupMatrix(groupName: string, ids: readonly string[], probes: Record<string, Probe>): void {
  const expected = [...ids].sort();
  const supplied = Object.keys(probes).sort();
  if (JSON.stringify(expected) !== JSON.stringify(supplied)) {
    throw new Error(`${groupName}: probe inventory mismatch; missing [${expected.filter((id) => !supplied.includes(id)).join(", ")}]; extra [${supplied.filter((id) => !expected.includes(id)).join(", ")}]`);
  }
  afterAll(() => cleanupAll());
  describe(groupName, () => {
    for (const id of ids) {
      for (const kind of ["ok", "refused"] as const) {
        test(`${id} ${kind} executes emitted next[] or proves terminal`, async () => {
          const f = await newFixture();
          try {
            const probe = probes[id]![kind];
            if (isUnreachableOutcome(probe)) {
              if (probe.source.trim() === "") throw new Error(`${id}.${kind}: unreachable outcome needs a concrete source reason`);
              const observed = await probe.observe(f);
              expect(observed.status, `${id}.${kind}: declared unreachable, observed ${observed.status}`).toBe(probe.observedStatus);
              expect(observed.status).not.toBe(kind);
              if (observed.status === "ok" || observed.status === "refused") {
                assertOutcomeNavigation(observed, id, observed.status);
              } else {
                expect(observed.next).toBeUndefined();
                expect(observed.details?.navigation).toBeUndefined();
              }
              return;
            }
            const outcome = await probe(f);
            assertOutcomeNavigation(outcome, id, kind);
            if (outcome.next !== undefined) {
              for (const argv of outcome.next) executeNext(f, argv);
            }
          } finally {
            cleanupAll();
          }
        }, 120000);
      }
    }
  });
}
