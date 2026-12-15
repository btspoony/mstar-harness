import { describe, expect, test } from "bun:test";
import {
  GATE_RECEIPT_SURFACES,
  GateRegistryError,
  OPERATION_RISKS,
  riskForDefinition,
  validateGateRegistry,
  type GateCommandShape,
  type GateRecord,
} from "./gate-registry.js";

function definition(id: string, options: readonly { key: string; required: boolean }[] = []): GateCommandShape {
  return { id, cli: { options } };
}

const read = (id: string): GateRecord => ({ id, risk: "read" });

const elevated = (
  id: string,
  overrides: Partial<Omit<Extract<GateRecord, { risk: "destructive-or-privileged" }>, "id" | "risk">> = {},
): GateRecord => ({
  id,
  risk: "destructive-or-privileged",
  owner: "project-manager",
  trigger: "publishes to a shared destination",
  protectedRisk: "an external effect the checkout cannot undo",
  recovery: { registrationId: "destination.refused" },
  testSelector: "packages/commands/test/fixture.test.ts::the gate holds",
  ...overrides,
});

describe("gate registry validation", () => {
  test("a complete registry over the live command set passes", () => {
    expect(() => validateGateRegistry([definition("a.read"), definition("b.write"), definition("c.post")], [
      read("a.read"),
      { id: "b.write", risk: "reversible-local-write", receipt: "execution_operations" },
      elevated("c.post"),
    ])).not.toThrow();
  });

  test("refuses an unclassified command, naming it and the correction", () => {
    let failure: unknown;
    try {
      validateGateRegistry([definition("a.read"), definition("b.write")], [read("a.read")]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(GateRegistryError);
    expect((failure as GateRegistryError).commandId).toBe("b.write");
    expect((failure as Error).message).toContain("no gate record classifies it");
  });

  test("refuses a record whose command the catalogue no longer declares, naming it", () => {
    let failure: unknown;
    try {
      validateGateRegistry([definition("a.read")], [read("a.read"), read("retired.command")]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(GateRegistryError);
    expect((failure as GateRegistryError).commandId).toBe("retired.command");
    expect((failure as Error).message).toContain("does not declare");
  });

  test("refuses two records for one command, so the tier is never ambiguous", () => {
    expect(() => validateGateRegistry([definition("a.read")], [
      read("a.read"),
      { id: "a.read", risk: "reversible-local-write", receipt: "collaboration_operations" },
    ])).toThrow(/duplicate gate record/);
  });

  test("refuses an unknown risk tier", () => {
    expect(() => validateGateRegistry([definition("a.read")], [
      { id: "a.read", risk: "write" } as unknown as GateRecord,
    ])).toThrow(/unknown risk/);
  });

  test("refuses a reversible local write that names no known receipt", () => {
    expect(() => validateGateRegistry([definition("b.write")], [
      { id: "b.write", risk: "reversible-local-write", receipt: "somewhere" } as unknown as GateRecord,
    ])).toThrow(/must name the operation receipt/);
  });

  test("accepts every declared receipt surface", () => {
    for (const receipt of GATE_RECEIPT_SURFACES) {
      expect(() => validateGateRegistry([definition("b.write")], [
        { id: "b.write", risk: "reversible-local-write", receipt },
      ])).not.toThrow();
    }
  });

  test("refuses a plain file write presented as an audited receipt", () => {
    // see docs/specs/architecture/agent-navigation.md — AC-3: a reversible local write proves
    // one transaction and one receipt; a file the handler wrote is refused, not accepted as
    // weaker proof.
    for (const fake of ["filesystem", "file", "directory", "stdout"]) {
      let failure: unknown;
      try {
        validateGateRegistry([definition("b.write")], [
          { id: "b.write", risk: "reversible-local-write", receipt: fake } as unknown as GateRecord,
        ]);
      } catch (error) {
        failure = error;
      }
      expect(failure, fake).toBeInstanceOf(GateRegistryError);
      expect((failure as Error).message).toContain("must name the operation receipt");
    }
  });

  test("does not offer a file surface among the audited receipts", () => {
    expect(GATE_RECEIPT_SURFACES).not.toContain("filesystem");
    expect([...GATE_RECEIPT_SURFACES]).toEqual(["execution_operations", "collaboration_operations"]);
  });

  test("refuses an elevated gate missing any one of its five facts, naming the command", () => {
    const incomplete: readonly [string, Partial<Omit<Extract<GateRecord, { risk: "destructive-or-privileged" }>, "id" | "risk">>][] = [
      ["owner", { owner: " " }],
      ["trigger", { trigger: "" }],
      ["protectedRisk", { protectedRisk: "" }],
      ["testSelector", { testSelector: "" }],
    ];
    for (const [field, overrides] of incomplete) {
      let failure: unknown;
      try {
        validateGateRegistry([definition("c.post")], [elevated("c.post", overrides)]);
      } catch (error) {
        failure = error;
      }
      expect(failure).toBeInstanceOf(GateRegistryError);
      expect((failure as GateRegistryError).commandId).toBe("c.post");
      expect((failure as Error).message).toContain(field);
    }
  });

  test("refuses an elevated gate whose recovery registration id is blank", () => {
    expect(() => validateGateRegistry([definition("c.post")], [
      elevated("c.post", { recovery: { registrationId: "  " } }),
    ])).toThrow(/recovery\.registrationId/);
  });
});

describe("read-tier ceremony", () => {
  test("refuses a read that requires an execution token", () => {
    let failure: unknown;
    try {
      validateGateRegistry([definition("r.status", [{ key: "expect", required: true }])], [read("r.status")]);
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(GateRegistryError);
    expect((failure as GateRegistryError).commandId).toBe("r.status");
    expect((failure as Error).message).toContain("cannot require --expect");
  });

  test("refuses a read that publishes an execution-token requirement", () => {
    const definition_: GateCommandShape = {
      id: "r.status",
      cli: { options: [] },
      requirements: [{ name: "expect", tokenKind: "workflow", required: false }],
    };
    expect(() => validateGateRegistry([definition_], [read("r.status")]))
      .toThrow(/cannot publish a "workflow" execution token/);
  });

  test("accepts a read that tolerates an optional expect with no token kind", () => {
    const definition_: GateCommandShape = {
      id: "r.status",
      cli: { options: [{ key: "expect", required: false }] },
      requirements: [{ name: "expect", tokenKind: "none", required: false }],
    };
    expect(() => validateGateRegistry([definition_], [read("r.status")])).not.toThrow();
  });
});

describe("riskForDefinition", () => {
  test("answers the declared tier of each command", () => {
    const records: readonly GateRecord[] = [
      read("a.read"),
      { id: "b.write", risk: "reversible-local-write", receipt: "collaboration_operations" },
      elevated("c.post"),
    ];
    expect(riskForDefinition(definition("a.read"), records)).toBe("read");
    expect(riskForDefinition(definition("b.write"), records)).toBe("reversible-local-write");
    expect(riskForDefinition(definition("c.post"), records)).toBe("destructive-or-privileged");
    expect(OPERATION_RISKS).toContain(riskForDefinition(definition("c.post"), records));
  });

  test("refuses an unclassified command instead of defaulting it to a read", () => {
    expect(() => riskForDefinition(definition("d.unknown"), [read("a.read")]))
      .toThrow(/no gate record declares its operational risk/);
  });
});
