import { afterAll, describe, expect, test } from "bun:test";
import { envelope, fillHoles, runCli } from "./fixture-navigation.js";
import {
  assertOutcomeNavigation, cleanupAll, isUnreachableOutcome, newFixture, type Fixture, type Probe,
} from "./fixture-matrix.js";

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

// see docs/specs/architecture/agent-navigation.md — Producer cycles (status <-> progress) are followed to a bounded depth; the
// visited set stops a continuation that repeats an argv already executed.
const MAX_CONTINUATION_DEPTH = 2;

/** see packages/cli/test/support/navigation-group-matrix.ts — per-test memo of executed argv keys; never shared across fixtures. */
let activeExecutedToOk: Set<string> | undefined;

/** see packages/cli/test/support/navigation-group-matrix.ts — bind one memo to one test's probe and continuation run. */
export async function withExecutionMemo<T>(memo: Set<string>, fn: () => Promise<T>): Promise<T> {
  const previous = activeExecutedToOk;
  activeExecutedToOk = memo;
  try {
    return await fn();
  } finally {
    activeExecutedToOk = previous;
  }
}

/**
 * Execute one emitted argv and every continuation it publishes, requiring `ok`
 * at each step. `run` executes one argv in whichever fixture owns its operands.
 */
export function assertContinuationsOk(
  argv: readonly string[],
  run: (argv: readonly string[]) => { status: string; code: string; message?: string; next?: string[][] },
  depth = 0,
  visited = new Set<string>(),
  memo: Set<string> | undefined = activeExecutedToOk,
): void {
  const key = argv.join("\0");
  if (visited.has(key)) return;
  expect(depth, `continuation depth exceeded for ${argv.join(" ")}`).toBeLessThanOrEqual(MAX_CONTINUATION_DEPTH);
  const nextVisited = new Set(visited).add(key);
  const result = run(argv);
  expect(result.status, `${argv.join(" ")} -> ${result.status} ${result.code}: ${result.message ?? ""}`).toBe("ok");
  memo?.add(key);
  if (result.next !== undefined) {
    for (const next of result.next) assertContinuationsOk(next, run, depth + 1, nextVisited, memo);
  }
}

/**
 * see docs/specs/architecture/agent-navigation.md — Execute every emitted argv, including continuations of continuations, in the
 * shared fixture. AC-2: each one must SUCCEED.
 */
function executeNext(f: Fixture, argv: readonly string[], executedToOk: Set<string>): void {
  // see packages/cli/test/support/navigation-group-matrix.ts — one recovery is one chain: the memo carries the manifest an `--out` step wrote
  // into the `--manifest` step that applies it, and `run` resolves every argv
  // (nested continuations included) from the same fixture facts.
  const chain = new Map<string, string>();
  const resolve = (one: readonly string[]): string[] => fillHoles(one, f, nextSlots(f), chain);
  assertContinuationsOk(argv, (one) => envelope(runCli(resolve(one), f.root, f.sessionId).stdout), 0, new Set<string>(), executedToOk);
}

/**
 * see docs/specs/architecture/agent-navigation.md — An argv whose operands all belong to the shared fixture is executed here; one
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
          const executedToOk = new Set<string>();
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
            const outcome = await withExecutionMemo(executedToOk, () => probe(f));
            assertOutcomeNavigation(outcome, id, kind);
            if (outcome.next !== undefined) {
              for (const argv of outcome.next) {
                if (executedToOk.has(argv.join("\0"))) continue;
                if (!ownsOperands(f, argv)) {
                  throw new Error(`${id}.${kind}: ${argv.join(" ")} names operands this fixture does not own and the probe did not execute it to ok`);
                }
                executeNext(f, argv, executedToOk);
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
