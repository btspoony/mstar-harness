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
 * Every argv this run executed to `ok`, keyed by its own tokens. A group whose
 * probes build their own specialized store executes continuations there; the
 * runner still requires that execution to have happened.
 */
const executedToOk = new Set<string>();

/**
 * Execute one emitted argv and every continuation it publishes, requiring `ok`
 * at each step. `run` executes one argv in whichever fixture owns its operands.
 */
export function assertContinuationsOk(
  argv: readonly string[],
  run: (argv: readonly string[]) => { status: string; code: string; message?: string; next?: string[][] },
  depth = 0,
  visited = new Set<string>(),
): void {
  const key = argv.join("\0");
  if (depth > MAX_CONTINUATION_DEPTH || visited.has(key)) return;
  expect(depth, `continuation depth exceeded for ${argv.join(" ")}`).toBeLessThanOrEqual(MAX_CONTINUATION_DEPTH);
  const nextVisited = new Set(visited).add(key);
  const result = run(argv);
  expect(result.status, `${argv.join(" ")} -> ${result.status} ${result.code}: ${result.message ?? ""}`).toBe("ok");
  executedToOk.add(key);
  if (result.next !== undefined) {
    for (const next of result.next) assertContinuationsOk(next, run, depth + 1, nextVisited);
  }
}

/**
 * Execute every emitted argv, including continuations of continuations, in the
 * shared fixture. AC-2: each one must SUCCEED.
 */
function executeNext(f: Fixture, argv: readonly string[]): void {
  // One recovery is one chain: the memo carries the manifest an `--out` step wrote
  // into the `--manifest` step that applies it, and `run` resolves every argv
  // (nested continuations included) from the same fixture facts.
  const chain = new Map<string, string>();
  const resolve = (one: readonly string[]): string[] => fillHoles(one, f, nextSlots(f), chain);
  assertContinuationsOk(argv, (one) => envelope(runCli(resolve(one), f.root, f.sessionId).stdout));
}

/**
 * An argv whose operands all belong to the shared fixture is executed here; one
 * that names a store, worktree or manifest this fixture does not own is executed
 * by the probe in the fixture that does. Either way it must be recorded as having
 * reached `ok`.
 */
function ownsOperands(f: Fixture, argv: readonly string[]): boolean {
  const owned = [f.root, f.harness, f.scratch];
  return argv.every((token) => !token.startsWith("/")
    || owned.some((base) => token === base || token.startsWith(`${base}/`)));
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
              for (const argv of outcome.next) {
                if (executedToOk.has(argv.join("\0"))) continue;
                if (!ownsOperands(f, argv)) {
                  throw new Error(`${id}.${kind}: ${argv.join(" ")} names operands this fixture does not own and the probe did not execute it to ok`);
                }
                executeNext(f, argv);
              }
            }
          } finally {
            cleanupAll();
          }
        }, 120000);
      }
    }
  });
}
