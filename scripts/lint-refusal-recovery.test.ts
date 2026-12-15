import { describe, expect, test } from "bun:test";
import { REFUSAL_RECOVERIES, preconditionContext } from "@mstar-harness/engine/kernel";
import { extractCliGrammar } from "./lint-refusal-quality";
import { declaredCoveredCodes, evaluateLiveRegistry, gateFindings, type GateInputs } from "./lint-refusal-recovery";
import { matrixCases, undrivenRows } from "./generate-refusal-recovery-matrix";

const grammar = extractCliGrammar();
const live: GateInputs = {
  registrations: REFUSAL_RECOVERIES,
  declaredCodes: declaredCoveredCodes(),
  matrixRows: matrixCases(),
  undriven: undrivenRows(),
  grammar,
};

describe("the refusal recovery coverage gate", () => {
  test("the live registry passes with no findings and derives the declared surface", () => {
    expect(evaluateLiveRegistry()).toEqual([]);
    // Derived from the cleanup REASON table and the delivery check, never pinned. see docs/specs/architecture/agent-navigation.md
    const declared = declaredCoveredCodes();
    expect(declared.length).toBeGreaterThan(0);
    for (const code of declared) expect(REFUSAL_RECOVERIES.some((one) => one.code === code), code).toBe(true);
  });

  test("an unregistered declared-surface code fails naming the code and correction", () => {
    const findings = gateFindings({ ...live, declaredCodes: [...live.declaredCodes, "cleanup.refuse.unknown-fixture"] });
    expect(findings).toContainEqual(expect.objectContaining({
      code: "cleanup.refuse.unknown-fixture", problem: "unregistered-code",
    }));
  });

  test("a registration without an admissible context fails", () => {
    const broken = {
      code: "fixture.empty-step", family: "shared-guard" as const, sources: ["scripts/lint-refusal-recovery.ts"],
      recoveries: [{ producingContext: preconditionContext("fixture"), intent: "input.correct" as const, admissibleContexts: [] }],
    };
    const findings = gateFindings({ ...live, registrations: [...live.registrations, broken] });
    expect(findings.some((one) => one.code === "fixture.empty-step" && one.problem === "invalid-registration")).toBe(true);
  });

  test("a prose-only step and a malformed argv fail closed", () => {
    const proseOnly = {
      code: "fixture.prose-only", family: "shared-guard" as const, sources: ["scripts/lint-refusal-recovery.ts"],
      recoveries: [{
        producingContext: preconditionContext("fixture"),
        intent: "unknown.never-rendered" as never,
        admissibleContexts: [preconditionContext("fixture")],
      }],
    };
    const findings = gateFindings({
      ...live, registrations: [...live.registrations, proseOnly],
      matrixRows: [...live.matrixRows, { code: "fixture.prose-only", state: "fixture" }],
    });
    expect(findings.some((one) => one.code === "fixture.prose-only" && one.problem === "prose-only")).toBe(true);

    // A grammar without the registered verbs rejects every mstar argv. see docs/specs/architecture/agent-navigation.md
    const badFindings = gateFindings({ ...live, grammar: { verbs: new Set<string>(), flagsByVerb: new Map() } });
    expect(badFindings.some((one) => one.problem === "invalid-argv")).toBe(true);
  });

  test("a registered row without a matrix driver fails", () => {
    const findings = gateFindings({
      ...live,
      undriven: [...live.undriven, `${REFUSAL_RECOVERIES[0]!.code}@${REFUSAL_RECOVERIES[0]!.recoveries[0]!.producingContext.kind === "lifecycle-state" ? REFUSAL_RECOVERIES[0]!.recoveries[0]!.producingContext.state : ""}`],
    });
    expect(findings.some((one) => one.problem === "missing-matrix-row")).toBe(true);
  });
});

describe("gateFindings resolves the step under test, not a global code lookup", () => {
  test("a synthetic registration carrying a real intent is not falsely prose-only", () => {
    const inputs: GateInputs = {
      declaredCodes: [], matrixRows: [], undriven: [], grammar,
    };
    const findings = gateFindings({
      ...inputs,
      registrations: [{
        code: "fixture.step-resolution", family: "checkout-lifecycle" as const, sources: ["scripts/lint-refusal-recovery.ts"],
        recoveries: [{ producingContext: { kind: "lifecycle-state" as const, state: "running" as const }, intent: "workflow.resume" as const, admissibleContexts: [{ kind: "lifecycle-state" as const, state: "running" as const }] }],
      }],
      matrixRows: [{ code: "fixture.step-resolution", state: "running" }],
    });
    // A global lookup by code would find no registration and report prose-only.
    // see scripts/lint-refusal-recovery.ts (gateFindings)
    expect(findings.some((one) => one.problem === "prose-only")).toBe(false);
  });
});
