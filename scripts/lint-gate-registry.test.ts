import { describe, expect, test } from "bun:test";
import {
  REFUSAL_RECOVERIES,
  GateRegistryError,
  validateGateRegistry,
  type GateCommandShape,
  type GateRecord,
} from "@mstar-harness/engine/kernel";
import { recoveryArgv } from "../packages/commands/src/refusal-recovery";
import { argvFailure, extractCliGrammar } from "./lint-refusal-quality";
import {
  checkGateRegistry,
  describeFinding,
  elevatedRecords,
  gateFindings,
  registeredRecoveryCodes,
} from "./lint-gate-registry";

const REGISTERED: Readonly<Record<string, true>> = {
  "coordination.invalid-transition": true,
  "worktree.cleanup.refused": true,
};
const registered = new Set(Object.keys(REGISTERED));

function gate(
  id: string,
  overrides: Partial<Omit<Extract<GateRecord, { risk: "destructive-or-privileged" }>, "id" | "risk">> = {},
): Extract<GateRecord, { risk: "destructive-or-privileged" }> {
  return {
    id,
    risk: "destructive-or-privileged",
    owner: "project-manager",
    trigger: "publishes to a shared destination",
    protectedRisk: "an external effect the checkout cannot undo",
    recovery: { registrationId: "coordination.invalid-transition" },
    testSelector: "scripts/lint-gate-registry.test.ts::a joined gate reports nothing",
    ...overrides,
  };
}

const io = {
  exists: (path: string) => path === "present.test.ts",
  read: (path: string) => (path === "present.test.ts" ? 'test("the named proof", () => {});' : ""),
};

describe("the gate registry checker", () => {
  test("a joined gate with a real proof reports nothing", () => {
    const record = gate("a.gate", { testSelector: "present.test.ts::the named proof" });
    expect(gateFindings(record, registered, io)).toEqual([]);
  });

  test("refuses a gate whose recovery registration is absent, naming command, id and owner", () => {
    const finding = gateFindings(gate("a.gate", { recovery: { registrationId: "nobody.registered-this" } }), registered, io)[0]!;
    expect(finding.commandId).toBe("a.gate");
    expect(finding.field).toBe("recovery.registrationId");
    expect(finding.found).toBe("nobody.registered-this");
    expect(finding.correction).toContain("20261214-refusal-recovery-matrix");
    // The checker never proposes a substitute registration of its own.
    expect(finding.correction).toContain("invents no fallback");
    expect(describeFinding(finding)).toContain("a.gate");
  });

  test("refuses a prose-only recovery: a sentence is not a registered code", () => {
    const prose = "Run mstar workflow resume and try again";
    expect(gateFindings(gate("a.gate", { recovery: { registrationId: prose } }), registered, io))
      .toContainEqual(expect.objectContaining({ field: "recovery.registrationId", found: prose }));
  });

  test("refuses a selector whose file is missing, naming the command", () => {
    const finding = gateFindings(gate("a.gate", { testSelector: "gone.test.ts::a test" }), registered, io)[0]!;
    expect(finding.field).toBe("testSelector");
    expect(finding.correction).toContain("does not exist");
  });

  test("refuses a selector whose file declares no such test, naming the selector", () => {
    const finding = gateFindings(gate("a.gate", { testSelector: "present.test.ts::invented proof" }), registered, io)[0]!;
    expect(finding.field).toBe("testSelector");
    expect(finding.correction).toContain("declares no test named");
  });

  test("refuses a selector that is not <file>::<test name>", () => {
    const finding = gateFindings(gate("a.gate", { testSelector: "packages/commands/test/plan.test.ts" }), registered, io)[0]!;
    expect(finding.field).toBe("testSelector");
    expect(finding.correction).toContain("<test-file>::<test name>");
  });

  test("reports every problem in command-id order across the registry", () => {
    const records: Readonly<Record<string, GateRecord>> = {
      "z.gate": gate("z.gate", { recovery: { registrationId: "unregistered.z" } }),
      "a.gate": gate("a.gate", { recovery: { registrationId: "unregistered.a" } }),
      "m.read": { id: "m.read", risk: "read" },
    };
    const findings = checkGateRegistry(records, registered);
    expect(findings.map((one) => one.commandId)).toEqual(["a.gate", "z.gate"]);
    // Reads carry no gate obligation, so they never appear.
    expect(findings.some((one) => one.commandId === "m.read")).toBe(false);
  });

  test("registered codes are derived from the registry, never pinned", () => {
    expect(registeredRecoveryCodes().size).toBeGreaterThan(0);
    expect(registeredRecoveryCodes([{ code: "only.one" }]).has("only.one")).toBe(true);
    expect(registeredRecoveryCodes([{ code: "only.one" }]).size).toBe(1);
  });
});

describe("load-time validation stays the one authority for registry shape", () => {
  // The checker consumes these tables; it does not re-implement their rules.
  const definition = (id: string): GateCommandShape => ({ id, cli: { options: [] } });

  test("missing elevated metadata is refused at load", () => {
    expect(() => validateGateRegistry([definition("a.gate")], [
      gate("a.gate", { owner: "" }),
    ])).toThrow(/missing owner/);
  });

  test("an unknown command id is refused at load", () => {
    expect(() => validateGateRegistry([definition("a.gate")], [
      gate("a.gate"),
      gate("retired.gate"),
    ])).toThrow(/does not declare/);
  });

  test("a duplicate id is refused at load", () => {
    expect(() => validateGateRegistry([definition("a.gate")], [
      gate("a.gate"),
      gate("a.gate"),
    ])).toThrow(/duplicate gate record/);
  });

  test("a registry defect surfaces with the command id", () => {
    let failure: unknown;
    try {
      validateGateRegistry([definition("a.gate")], [gate("a.gate", { trigger: "" })]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(GateRegistryError);
    expect((failure as GateRegistryError).commandId).toBe("a.gate");
  });
});

describe("the live registry", () => {
  test("every joined gate's registered step publishes argv the live grammar accepts", () => {
    // AC-5's executable half: a joined gate's repair must be real argv, not prose.
    const grammar = extractCliGrammar();
    const codes = registeredRecoveryCodes();
    const joined = elevatedRecords().filter((record) => codes.has(record.recovery.registrationId));
    expect(joined.length).toBeGreaterThan(0);
    for (const record of joined) {
      const registration = REFUSAL_RECOVERIES.find((one) => one.code === record.recovery.registrationId);
      expect(registration, record.id).toBeDefined();
      const steps = registration!.stateIndependent === true ? registration!.recoveries.slice(0, 1) : registration!.recoveries;
      for (const step of steps) {
        const argv = recoveryArgv(registration!.code, {
          workflow_id: "wf-g", plan_id: "plan-g", path: "/repo/wt", repo_root: "/repo",
          status: step.producingState, active_checkout_paths: ["/repo/wt"],
        });
        expect(argv, `${registration!.code}@${step.producingState}`).toBeDefined();
        for (const one of argv!) {
          if (one[0] !== "mstar") continue;
          expect(argvFailure(one, grammar), `${registration!.code}@${step.producingState}: ${one.join(" ")}`).toBeUndefined();
        }
      }
    }
  });

  test("the live registry reports the unjoined gates rather than hiding them", () => {
    // A gate whose recovery is unregistered is a finding, so the checker's own
    // output is the assertion: joined gates stay silent, unjoined ones name their id.
    const codes = registeredRecoveryCodes();
    const findings = checkGateRegistry();
    for (const record of elevatedRecords()) {
      const joined = codes.has(record.recovery.registrationId);
      const reported = findings.some((one) => one.commandId === record.id && one.field === "recovery.registrationId");
      expect(reported, `${record.id} joined=${String(joined)}`).toBe(!joined);
    }
  });
});
