import { afterAll, describe, expect, test } from "bun:test";
import { envelope, fillHoles, runCli } from "../../src/fixture-navigation.test-support.js";
import {
  assertOutcomeNavigation, cleanupAll, isUnreachableOutcome, newFixture, type Fixture, type Probe,
} from "../../src/navigation-fixtures/fixture-matrix.test-support.js";

function nextSlots(f: Fixture): Record<string, string> {
  return {
    "<harness>": f.harness,
    "<plan-file>": f.planFile,
    "<session-id>": f.sessionId,
    "<this-session-id>": f.sessionId,
    "<workflow-id>": f.workflowId,
    "<plan-id>": f.planId,
    "<branch>": "feature/walk",
    "<json-progress-object>": JSON.stringify({ status: "InProgress", summary: "matrix", evidence_paths: [] }),
    "<new-session-id>": "walk-replacement",
  };
}

// Producer cycles (status <-> progress) are followed to a bounded depth; the
// visited set stops a continuation that repeats an argv already executed.
const MAX_CONTINUATION_DEPTH = 2;

/**
 * Execute every emitted argv, including continuations of continuations. The
 * published command must be RUNNABLE: `usage` or `error` fail it, and so does a
 * refusal that merely repeats the one that published the argv. A different
 * refusal is a real outcome — a repair can name state this fixture does not
 * hold (no remote, another store generation) and that producer's own probe in
 * its own fixture already proves its positive path.
 */
function executeNext(
  f: Fixture,
  argv: readonly string[],
  ownCode: string | undefined,
  depth = 0,
  visited = new Set<string>(),
): void {
  const filled = fillHoles(argv, f, nextSlots(f));
  const key = filled.join("\0");
  if (depth > MAX_CONTINUATION_DEPTH || visited.has(key)) return;
  expect(depth, `continuation depth exceeded for ${filled.join(" ")}`).toBeLessThanOrEqual(MAX_CONTINUATION_DEPTH);
  const nextVisited = new Set(visited).add(key);
  const result = envelope(runCli(filled, f.root, f.sessionId).stdout);
  const label = `${filled.join(" ")} -> ${result.status} ${result.code}: ${result.message ?? ""}`;
  expect(result.status, label).not.toBe("usage");
  expect(result.status, label).not.toBe("error");
  // AC-3: a lifecycle bind/CAS refusal may never teach the operator to repeat the
  // invalid bind. Store and collaboration recoveries are state-dependent by design
  // (a backup needs a NEW destination, adoption a matching store generation), so
  // retrying unchanged operands lawfully reproduces the same code there.
  const lifecycleBind = ownCode !== undefined && /^(coordination|execution|workflow|session)\./.test(ownCode);
  if (result.status === "refused" && lifecycleBind) {
    expect(result.code, `${label} (repeats the publishing refusal)`).not.toBe(ownCode);
  }
  if (result.next !== undefined) {
    for (const next of result.next) executeNext(f, next, ownCode, depth + 1, nextVisited);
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
              for (const argv of outcome.next) executeNext(f, argv, outcome.code);
            }
          } finally {
            cleanupAll();
          }
        }, 120000);
      }
    }
  });
}
