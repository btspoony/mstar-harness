/**
 * The covered guard surface: each record names the fact one guard proves, the
 * source that still has to declare that predicate, the existing test that must
 * turn red when the guard is neutralized, and the neutralization itself. Pure
 * data with no import, so a guard that lives in commands and a guard that lives
 * in the engine share one registry shape and the shape lint can read `source`
 * to pick its scan set.
 *
 * see docs/knowledge/testing-patterns/fail-closed-recovery-argv-proof.md
 * see .mstar/plans/20261214-guard-counterfactuals.md
 */

/** One covered guard: facts to a blocker, proven by one named test. */
export type GuardFactRecord = Readonly<{
  id: string;
  /** Repository-relative source file that declares `symbol`. */
  source: string;
  symbol: string;
  /** The fact the guard proves, stated so a reader can judge whether it is true. */
  fact: string;
  testSelector: Readonly<{ file: string; test: string }>;
  /** The edit that must turn `testSelector` red, in the words of the predicate. */
  neutralize: string;
}>;

/** The five guards the plan covers, in plan order. */
export const COVERED_GUARD_FACTS: readonly GuardFactRecord[] = [
  {
    id: "review-rollback-identity",
    source: "packages/commands/src/families/process.ts",
    symbol: "rollbackIdentityBlocker",
    fact: "the review checkout is still registered at the head and branch the setup created, and a detached setup claims only the empty branch",
    testSelector: {
      file: "packages/commands/test/process.test.ts",
      test: "review setup retains a detached checkout that became attached, in both detached modes",
    },
    neutralize: "return undefined instead of the identity blocker, so a checkout that moved is treated as this setup's own",
  },
  {
    id: "delivery-checkout-locked",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "retentionDecision",
    fact: "the temporary checkout carries no Git lock",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a locked temporary checkout is preserved with its unlock step",
    },
    neutralize: "delete the `locked` branch of retentionDecision, so a locked checkout is removed",
  },
  {
    id: "delivery-checkout-identity",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "retentionDecision",
    fact: "the directory is still this check's checkout root at the head record",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a moved head holding a commit no surviving ref contains is preserved",
    },
    neutralize: "delete the root-mismatch and head-moved branches of retentionDecision, so a relocated checkout is removed",
  },
  {
    id: "delivery-checkout-unreachable-commit",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "retentionDecision",
    fact: "a surviving ref still contains the checkout head",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a checkout whose head no surviving ref holds is preserved even though it did not move",
    },
    neutralize: "delete the refs-unreachable branch of retentionDecision, so a commit no ref holds leaves with its checkout",
  },
  {
    id: "delivery-checkout-baseline",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "retentionDecision",
    fact: "every dirty path is absent from the baseline probe, so the run owns it",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a checkout that was already dirty before the command is preserved, not cleared",
    },
    neutralize: "treat every dirty path as owned: drop the baseline split that consults `baseline.entries`, so a foreign dirty tree is cleared as the command's own output",
  },
  {
    id: "delivery-checkout-baseline-capture",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "captureCheckoutBaseline",
    fact: "the checkout's pre-command working tree is captured as a per-path map before the final command runs",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a checkout that was already dirty before the command is preserved, not cleared",
    },
    neutralize: "capture a whole-tree cleanliness flag instead of the path map, so only an empty porcelain read is attributed to the run",
  },
  {
    id: "delivery-checkout-retention-probe",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "checkoutRetentionBlocker",
    fact: "the retention probes read the checkout's root, head, surviving refs and dirty paths under the short probe budget and map them to one decision",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "an unreadable working tree state preserves the checkout and never calls remove",
    },
    neutralize: "return the retention decision without probing the checkout root, head, surviving refs and working tree state",
  },
];

/** One reason a record cannot join the covered surface. */
export type GuardFactProblem = Readonly<{ id: string; field: string; message: string }>;

/** Empty when every record names its fact, source, test and neutralization exactly once. */
export function validateGuardFacts(records: readonly GuardFactRecord[] = COVERED_GUARD_FACTS): readonly GuardFactProblem[] {
  const problems: GuardFactProblem[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    for (const field of ["id", "source", "symbol", "fact", "neutralize"] as const) {
      if (record[field].trim() === "") problems.push({ id: record.id, field, message: `${field} must name a non-empty value` });
    }
    for (const field of ["file", "test"] as const) {
      if (record.testSelector[field].trim() === "") {
        problems.push({ id: record.id, field: `testSelector.${field}`, message: `testSelector.${field} must name a non-empty value` });
      }
    }
    if (seen.has(record.id)) problems.push({ id: record.id, field: "id", message: "id is registered twice" });
    seen.add(record.id);
    if (record.source.endsWith(".test.ts")) {
      problems.push({ id: record.id, field: "source", message: "source must be the guarded module, not a test file" });
    }
  }
  return problems;
}

/** The files the guard-shape lint scans: one per source, in first-seen order. */
export function guardSources(records: readonly GuardFactRecord[] = COVERED_GUARD_FACTS): readonly string[] {
  return [...new Set(records.map((record) => record.source))];
}

/** A registry record whose guard the source no longer declares, so coverage is unproven. */
export type GuardCoverageProblem = Readonly<{
  code: "guard-facts.source-unreadable" | "guard-facts.symbol-missing";
  id: string;
  message: string;
  recovery: string;
}>;

/**
 * Registry coverage against the source text: every record's `symbol` must still
 * be a function declared in its `source`, or the guard it names is unknown and
 * the scan set would silently shrink. The caller supplies the text so this
 * module stays import-free.
 * see packages/engine/src/domains/workflow/guard-facts.ts (COVERED_GUARD_FACTS)
 */
export function validateGuardCoverage(
  records: readonly GuardFactRecord[],
  readSource: (file: string) => string | undefined,
): readonly GuardCoverageProblem[] {
  const problems: GuardCoverageProblem[] = [];
  for (const record of records) {
    const text = readSource(record.source);
    if (text === undefined) {
      problems.push({
        code: "guard-facts.source-unreadable",
        id: record.id,
        message: `the guarded source ${record.source} cannot be read, so guard ${record.symbol} is unproven`,
        recovery: `Restore ${record.source} or point record ${record.id} at the file that now holds ${record.symbol}; never scan a set that omits a covered guard.`,
      });
      continue;
    }
    if (!new RegExp(`\\bfunction\\s+${record.symbol}\\s*\\(`).test(text)) {
      problems.push({
        code: "guard-facts.symbol-missing",
        id: record.id,
        message: `${record.source} declares no function ${record.symbol}, so the registered guard is unknown`,
        recovery: `Keep the pure predicate named ${record.symbol} in ${record.source} or update record ${record.id} to the guard that replaced it; register the guard again rather than dropping the check.`,
      });
    }
  }
  return problems;
}
