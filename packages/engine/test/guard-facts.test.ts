import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COVERED_GUARD_FACTS, guardSources, validateGuardFacts, type GuardFactRecord } from "../src/domains/workflow/guard-facts.js";

const REPO = join(import.meta.dir, "../../../");

describe("covered-guard registry", () => {
  test("every covered guard is complete and uniquely registered", () => {
    expect(validateGuardFacts()).toEqual([]);
    expect(COVERED_GUARD_FACTS.map((record) => record.id)).toEqual([
      "review-rollback-identity",
      "delivery-checkout-locked",
      "delivery-checkout-identity",
      "delivery-checkout-unreachable-commit",
      "delivery-checkout-baseline",
    ]);
  });

  test("each record's source and test resolve at HEAD", () => {
    for (const record of COVERED_GUARD_FACTS) {
      expect(existsSync(join(REPO, record.source))).toBe(true);
      expect(existsSync(join(REPO, record.testSelector.file))).toBe(true);
    }
  });

  test("each record names the symbol its source actually declares", () => {
    for (const record of COVERED_GUARD_FACTS) {
      const text = readFileSync(join(REPO, record.source), "utf8");
      expect(text).toContain(`function ${record.symbol}(`);
    }
  });

  test("each recorded counterfactual test exists under its declared selector", () => {
    for (const record of COVERED_GUARD_FACTS) {
      expect(readFileSync(join(REPO, record.testSelector.file), "utf8")).toContain(`test("${record.testSelector.test}"`);
    }
  });

  test("a guard whose fact, source, test or neutralization is unnamed is refused", () => {
    const base = COVERED_GUARD_FACTS[0]!;
    const blank: readonly [string, GuardFactRecord][] = [
      ["fact", { ...base, fact: "  " }],
      ["source", { ...base, source: "" }],
      ["symbol", { ...base, symbol: "" }],
      ["neutralize", { ...base, neutralize: "" }],
      ["testSelector.test", { ...base, testSelector: { ...base.testSelector, test: "" } }],
      ["testSelector.file", { ...base, testSelector: { ...base.testSelector, file: "" } }],
    ];
    for (const [field, record] of blank) {
      expect(validateGuardFacts([record]).map((problem) => problem.field)).toEqual([field]);
    }
  });

  test("a duplicate id and a test file registered as its own guarded source are refused", () => {
    const base = COVERED_GUARD_FACTS[0]!;
    expect(validateGuardFacts([base, { ...base, symbol: "other" }]).map((problem) => problem.message))
      .toEqual(["id is registered twice"]);
    expect(validateGuardFacts([{ ...base, source: base.testSelector.file }]).map((problem) => problem.message))
      .toEqual(["source must be the guarded module, not a test file"]);
  });

  test("the scanned sources are one per guarded file", () => {
    expect(guardSources()).toEqual([
      "packages/commands/src/families/process.ts",
      "packages/engine/src/domains/workflow/delivery-check.ts",
    ]);
  });
});
