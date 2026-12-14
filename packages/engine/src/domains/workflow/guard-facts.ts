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
    symbol: "checkoutRetentionBlocker",
    fact: "the temporary checkout carries no Git lock",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a locked temporary checkout is preserved with its unlock step",
    },
    neutralize: "delete the `record.locked` branch of checkoutRetentionBlocker, so a locked checkout is removed",
  },
  {
    id: "delivery-checkout-identity",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "checkoutRetentionBlocker",
    fact: "the directory is still this check's checkout root at the head record",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a moved head holding a commit no surviving ref contains is preserved",
    },
    neutralize: "delete the checkout-root and recorded-head branches of checkoutRetentionBlocker, so a relocated checkout is removed",
  },
  {
    id: "delivery-checkout-unreachable-commit",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "checkoutRetentionBlocker",
    fact: "a surviving ref still contains the checkout head",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a checkout whose head no surviving ref holds is preserved even though it did not move",
    },
    neutralize: "delete the surviving-ref branches of checkoutRetentionBlocker, so a commit no ref holds leaves with its checkout",
  },
  {
    id: "delivery-checkout-baseline",
    source: "packages/engine/src/domains/workflow/delivery-check.ts",
    symbol: "checkoutRetentionBlocker",
    fact: "every dirty path is absent from the baseline probe, so the run owns it",
    testSelector: {
      file: "packages/engine/test/delivery-check.test.ts",
      test: "a checkout that was already dirty before the command is preserved, not cleared",
    },
    neutralize: "delete the `!baseline.clean` branch of checkoutRetentionBlocker, so a foreign dirty tree is cleared as the command's own output",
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
