import { describe, expect, test } from "bun:test";
import {
  REFUSAL_RECOVERIES,
  GATE_RECEIPT_SURFACES,
  GateRegistryError,
  validateGateRegistry,
  type GateCommandShape,
  type GateRecord,
  type RefusalRecoveryRegistration,
} from "@mstar-harness/engine/kernel";
import { existsSync, readFileSync } from "node:fs";
import { recoveryArgv } from "../packages/commands/src/refusal-recovery";
import { GATE_RECORDS, GATE_RECORD_LIST } from "../packages/commands/src/gate-registry";
import { getCommandDefinitions } from "../packages/commands/src/definitions.js";
import { getCommandSchemas } from "../packages/commands/src/families/schema.js";
import { argvFailure, extractCliGrammar } from "./lint-refusal-quality";
import {
  checkGateRegistry,
  describeFinding,
  elevatedRecords,
  gateFindings,
  declaredTestNames,
  missingRegistrations,
  recoveryShapeFindings,
  registeredRecoveryCodes,
  type RecoveryResolver,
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
    owner: "pm",
    trigger: "publishes to a shared destination",
    protectedRisk: "an external effect the checkout cannot undo",
    recovery: { registrationId: "coordination.invalid-transition" },
    testSelector: "scripts/lint-gate-registry.test.ts::a joined gate with a real proof reports nothing",
    ...overrides,
  };
}

const io = {
  exists: (path: string) => path === "present.test.ts",
  read: (path: string) =>
    (path === "present.test.ts"
      ? 'test("the named proof", () => {\n  expect(result).toMatchObject({ code: "coordination.invalid-transition" });\n});'
      : ""),
};

describe("the gate registry checker", () => {
  test("refuses a selector with extra :: segments instead of checking a prefix", () => {
    const finding = gateFindings(gate("a.gate", { testSelector: "present.test.ts::the named proof::extra" }), registered, io)[0]!;
    expect(finding.field).toBe("testSelector");
    expect(finding.correction).toContain("<test-file>::<test name>");
  });

  test("a joined gate with a real proof reports nothing", () => {
    const record = gate("a.gate", { testSelector: "present.test.ts::the named proof" });
    expect(gateFindings(record, registered, io)).toEqual([]);
  });

  test("refuses a gate whose recovery registration is absent, naming command, id and owner", () => {
    const finding = gateFindings(gate("a.gate", { recovery: { registrationId: "nobody.registered-this" } }), registered, io)[0]!;
    expect(finding.commandId).toBe("a.gate");
    expect(finding.field).toBe("recovery.registrationId");
    expect(finding.found).toBe("nobody.registered-this");
    expect(finding.correction).toContain("packages/engine/src/kernel/refusal-recovery.ts");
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

  test("anchored parser: rejects comments, skip/todo wrappers and prefix-only matches", () => {
    const source = [
      '// test("commented out", () => {});',
      '/* test("block commented", () => {}); */',
      'test.skip("skipped", () => {});',
      'test.todo("todo only");',
      'it.skip("skipped it", () => {});',
      'test("longer name that starts with target", () => {});',
      'test("declared for real", () => { expect(x).toBe("coordination.invalid-transition"); });',
    ].join("\n");
    const names = declaredTestNames(source);
    expect(names.has("declared for real")).toBe(true);
    expect(names.has("commented out")).toBe(false);
    expect(names.has("block commented")).toBe(false);
    expect(names.has("skipped")).toBe(false);
    expect(names.has("todo only")).toBe(false);
    expect(names.has("skipped it")).toBe(false);
    expect(names.has("longer name that starts with target")).toBe(true);
    expect(names.has("longer name that starts")).toBe(false);
    const commentedIo = {
      exists: (path: string) => path === "c.test.ts",
      read: () => source,
    };
    for (const name of ["commented out", "skipped", "todo only", "longer name that starts"]) {
      const finding = gateFindings(gate("a.gate", { testSelector: `c.test.ts::${name}` }), registered, commentedIo)[0]!;
      expect(finding.field, name).toBe("testSelector");
    }
    expect(gateFindings(gate("a.gate", { testSelector: "c.test.ts::declared for real" }), registered, commentedIo)).toEqual([]);
  });

  test("anchored parser: reads a declaration split across lines", () => {
    const source = [
      "test(",
      '  "split across lines",',
      "  () => {});",
      "it(",
      '  `template name`,',
      "  async () => {});",
    ].join("\n");
    const names = declaredTestNames(source);
    expect(names.has("split across lines")).toBe(true);
    expect(names.has("template name")).toBe(true);
  });

  test("anchored parser: reads code that follows a block-comment close on the same line", () => {
    const source = [
      '/* leading note */ test("after a close", () => {});',
      'const x = 1; /* inline */ it("after inline close", () => {});',
      "/*",
      'test("inside the block", () => {});',
      "*/",
      'test("after the block", () => {});',
    ].join("\n");
    const names = declaredTestNames(source);
    expect(names.has("after a close")).toBe(true);
    expect(names.has("after inline close")).toBe(true);
    expect(names.has("after the block")).toBe(true);
    expect(names.has("inside the block")).toBe(false);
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
    const findings = checkGateRegistry(records, registered).filter((one) => one.field === "recovery.registrationId");
    expect(findings.map((one) => one.commandId)).toEqual(["a.gate", "z.gate"]);
    expect(findings.some((one) => one.commandId === "m.read")).toBe(false);
  });

  test("missing registrations group by code, never one entry per command", () => {
    const records: Readonly<Record<string, GateRecord>> = {
      "a.gate": gate("a.gate", { recovery: { registrationId: "shared.guard" } }),
      "b.gate": gate("b.gate", { recovery: { registrationId: "shared.guard" } }),
      "c.gate": gate("c.gate", { recovery: { registrationId: "coordination.invalid-transition" } }),
      "d.gate": gate("d.gate", { recovery: { registrationId: "other.guard" } }),
    };
    const missing = missingRegistrations(records, registered);
    expect(missing.map((one) => one.registrationId)).toEqual(["other.guard", "shared.guard"]);
    expect(missing.find((one) => one.registrationId === "shared.guard")!.commandIds).toEqual(["a.gate", "b.gate"]);
    expect(missing.some((one) => one.registrationId === "coordination.invalid-transition")).toBe(false);
  });

  test("registered codes are derived from the registry, never pinned", () => {
    expect(registeredRecoveryCodes().size).toBeGreaterThan(0);
    expect(registeredRecoveryCodes([{ code: "only.one" }]).has("only.one")).toBe(true);
    expect(registeredRecoveryCodes([{ code: "only.one" }]).size).toBe(1);
  });
});

describe("load-time validation stays the one authority for registry shape", () => {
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

describe("recovery shape", () => {
  const registration = (requires?: readonly string[]): RefusalRecoveryRegistration => ({
    code: "shared.guard",
    family: "shared-guard",
    sources: ["packages/commands/src/families/example.ts"],
    recoveries: [
      {
        producingContext: { kind: "precondition", name: "example-precondition" },
        intent: "input.correct",
        admissibleContexts: [{ kind: "precondition", name: "example-precondition" }],
        ...(requires === undefined ? {} : { requires }),
      },
    ],
  });

  test("refuses a prose-only recovery that publishes neither argv nor an action", () => {
    const prose: RecoveryResolver = { argv: () => undefined, action: () => undefined };
    const findings = recoveryShapeFindings([registration()], prose, []);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.code).toBe("shared.guard");
    expect(findings[0]!.context).toBe("precondition:example-precondition");
    expect(findings[0]!.detail).toContain("prose-only recovery");
    expect(findings[0]!.correction).toContain("refusal-recovery.ts");
  });

  test("accepts a step that publishes a typed action instead of argv", () => {
    const actionOnly: RecoveryResolver = { argv: () => undefined, action: () => ({ kind: "store.activate" }) };
    expect(recoveryShapeFindings([registration()], actionOnly, [])).toEqual([]);
  });

  test("refuses argv the live grammar rejects, naming the command", () => {
    const invalid: RecoveryResolver = {
      argv: () => [["mstar", "workflow", "definitely-not-a-verb"]],
      action: () => undefined,
    };
    const findings = recoveryShapeFindings([registration()], invalid, extractCliGrammar());
    expect(findings).toHaveLength(1);
    expect(findings[0]!.detail).toContain("invalid argv mstar workflow definitely-not-a-verb");
  });

  test("judges each step of a multi-step registration on its own intent", () => {
    // A code-level lookup would answer for whichever step the code resolves to and
    // silently pass the prose-only sibling. see packages/commands/src/refusal-recovery.ts (recoveryArgvForStep)
    const twoSteps: RefusalRecoveryRegistration = {
      code: "shared.multi",
      family: "shared-guard",
      sources: ["packages/commands/src/families/example.ts"],
      recoveries: [
        { producingContext: { kind: "precondition", name: "first" }, intent: "input.correct", admissibleContexts: [{ kind: "precondition", name: "first" }] },
        { producingContext: { kind: "precondition", name: "second" }, intent: "plan.status", admissibleContexts: [{ kind: "precondition", name: "second" }] },
      ],
    };
    const byIntent: RecoveryResolver = {
      argv: (step) => (step.intent === "input.correct" ? [["mstar", "plan", "status"]] : undefined),
      action: () => undefined,
    };
    const findings = recoveryShapeFindings([twoSteps], byIntent, extractCliGrammar());
    expect(findings.map((one) => one.context)).toEqual(["precondition:second"]);
    expect(findings[0]!.detail).toContain("prose-only recovery");
    // see scripts/lint-gate-registry.ts (recoveryShapeFindings) — both intents clean.
    const both: RecoveryResolver = { argv: () => [["mstar", "plan", "status"]], action: () => undefined };
    expect(recoveryShapeFindings([twoSteps], both, extractCliGrammar())).toEqual([]);
  });

  test("the live registry publishes no prose recovery and no invalid argv", () => {
    expect(recoveryShapeFindings()).toEqual([]);
  });
});

describe("the live registry", () => {
  test("every joined gate resolves to a live registration with at least one context", () => {
    // see scripts/generate-refusal-recovery-matrix.test.ts — argv proof belongs to
    // the matrix, which runs every registered code x context from CI.
    const codes = registeredRecoveryCodes();
    const joined = elevatedRecords().filter((record) => codes.has(record.recovery.registrationId));
    expect(joined.length).toBeGreaterThan(0);
    for (const record of joined) {
      const registration = REFUSAL_RECOVERIES.find((one) => one.code === record.recovery.registrationId);
      expect(registration, record.id).toBeDefined();
      expect(registration!.recoveries.length, record.id).toBeGreaterThan(0);
    }
  });

  test("a joined registration publishes argv the live grammar accepts", () => {
    const grammar = extractCliGrammar();
    const argv = recoveryArgv("coordination.invalid-transition", {
      workflow_id: "wf-g", path: "/repo/wt", repo_root: "/repo",
      status: "running", active_checkout_paths: ["/repo/wt"],
    });
    expect(argv).toBeDefined();
    for (const one of argv!) {
      if (one[0] !== "mstar") continue;
      expect(argvFailure(one, grammar), one.join(" ")).toBeUndefined();
    }
  });

  test("the live registry reports the unjoined gates rather than hiding them", () => {
    const codes = registeredRecoveryCodes();
    const findings = checkGateRegistry();
    for (const record of elevatedRecords()) {
      const joined = codes.has(record.recovery.registrationId);
      const reported = findings.some((one) => one.commandId === record.id && one.field === "recovery.registrationId");
      expect(reported, `${record.id} joined=${String(joined)}`).toBe(!joined);
    }
  });

  test("registering every named code clears every recovery-join finding", () => {
    // see scripts/lint-gate-registry.ts (checkGateRegistry) — selector↔code
    // mismatches are a separate, reported obligation.
    const everything = new Set(elevatedRecords().map((record) => record.recovery.registrationId));
    expect(checkGateRegistry(undefined, everything).filter((one) => one.field === "recovery.registrationId")).toEqual([]);
  });

  test("refuses a selected test that asserts an unrelated refusal, not the gate's code", () => {
    const unrelated = {
      exists: (path: string) => path === "u.test.ts",
      read: () => 'test("wrong refusal", () => { expect(r).toMatchObject({ code: "someone.elses-code" }); });',
    };
    const finding = gateFindings(gate("a.gate", { testSelector: "u.test.ts::wrong refusal" }), registered, unrelated)[0]!;
    expect(finding.field).toBe("testSelector");
    expect(finding.correction).toContain("does not assert the gate's recovery code");
  });

  test("refuses a constant reference: a `.code` property must not pass as the gate's code", () => {
    // A same-file constant named `code` would satisfy a bare-identifier match while the
    // body never names this gate's code. see scripts/lint-gate-registry.ts (testBodyAssertsCode)
    const viaConstant = {
      exists: (path: string) => path === "k.test.ts",
      read: () => [
        'const code = "coordination.invalid-transition";',
        'test("constant proof", () => { expect(r).toMatchObject({ code }); });',
      ].join("\n"),
    };
    expect(gateFindings(gate("a.gate", { testSelector: "k.test.ts::constant proof" }), registered, viaConstant)[0]!.field).toBe("testSelector");
    // see scripts/lint-gate-registry.ts (testBodyAssertsCode) — the literal in the body proves it.
    const viaLiteral = {
      exists: (path: string) => path === "l.test.ts",
      read: () => 'test("literal proof", () => { expect(r).toMatchObject({ code: "coordination.invalid-transition" }); });',
    };
    expect(gateFindings(gate("a.gate", { testSelector: "l.test.ts::literal proof" }), registered, viaLiteral)).toEqual([]);
  });

  test("a code literal only in the title, comment, or trailing lines does not prove the gate", () => {
    const titleOnly = {
      exists: (path: string) => path === "title.test.ts",
      read: () => [
        'test(\'title mentions "coordination.invalid-transition"\', () => {',
        '  expect(r).toMatchObject({ code: "someone.elses-code" });',
        '});',
      ].join("\n"),
    };
    const titleFinding = gateFindings(
      gate("a.gate", { testSelector: 'title.test.ts::title mentions "coordination.invalid-transition"' }),
      registered,
      titleOnly,
    )[0]!;
    expect(titleFinding.field).toBe("testSelector");
    expect(titleFinding.correction).toContain("does not assert the gate's recovery code");

    const trailingOnly = {
      exists: (path: string) => path === "trailing.test.ts",
      read: () => [
        'test("trailing proof", () => { expect(r).toMatchObject({ code: "other" }); });',
        'const EXTRA = "coordination.invalid-transition";',
      ].join("\n"),
    };
    expect(gateFindings(gate("a.gate", { testSelector: "trailing.test.ts::trailing proof" }), registered, trailingOnly)[0]?.field).toBe("testSelector");

    const commentOnly = {
      exists: (path: string) => path === "comment.test.ts",
      read: () => [
        'test("comment proof", () => {',
        '  // expect(r).toMatchObject({ code: "coordination.invalid-transition" });',
        '  expect(r.status).toBe("refused");',
        '});',
      ].join("\n"),
    };
    expect(gateFindings(gate("a.gate", { testSelector: "comment.test.ts::comment proof" }), registered, commentOnly)[0]?.field).toBe("testSelector");
  });

  test("bounds the proof body to the selected callback closure, including nested literals and braces", () => {
    const nested = {
      exists: (path: string) => path === "nested.test.ts",
      read: () => [
        'test("nested proof", async () => {',
        '  const helper = { value: "}", nested: { deeper: true } };',
        '  const text = `template ${JSON.stringify({ inner: "other-code" })}`;',
        '  expect(text.length).toBeGreaterThan(0);',
        '});',
        'test("next proof", () => { expect(r).toMatchObject({ code: "coordination.invalid-transition" }); });',
      ].join("\n"),
    };
    expect(gateFindings(gate("a.gate", { testSelector: "nested.test.ts::nested proof" }), registered, nested)[0]?.field).toBe("testSelector");
    expect(gateFindings(gate("a.gate", { testSelector: "nested.test.ts::next proof" }), registered, nested)).toEqual([]);
  });
});

describe("live gate registry (canonical command catalogue)", () => {
  const definitions = getCommandDefinitions();
  const records = Object.values(GATE_RECORDS);

  test("the raw record list is what catalogue load validates, so a duplicate refuses before the map", () => {
    expect(GATE_RECORD_LIST.length).toBe(definitions.length);
    expect(new Set(GATE_RECORD_LIST.map((record) => record.id)).size).toBe(GATE_RECORD_LIST.length);
    expect(() => validateGateRegistry(definitions, [...GATE_RECORD_LIST, GATE_RECORD_LIST[0]!])).toThrow(/duplicate gate record/);
  });

  test("classifies every canonical command exactly once and no retired command", () => {
    expect(() => validateGateRegistry(definitions, records)).not.toThrow();
    const live = new Set(definitions.map((definition) => definition.id));
    const classified = records.map((record) => record.id);
    expect(new Set(classified).size).toBe(classified.length);
    expect(classified.filter((id) => !live.has(id))).toEqual([]);
    expect(definitions.filter((definition) => GATE_RECORDS[definition.id] === undefined).map((d) => d.id)).toEqual([]);
  });

  test("keeps every live read ceremony-free in the descriptor callers read", () => {
    const schemas = getCommandSchemas(definitions);
    const reads = records.filter((record) => record.risk === "read");
    expect(reads.length).toBeGreaterThan(0);
    for (const record of reads) {
      const descriptor = schemas.find((schema) => schema.id === record.id);
      expect(descriptor, record.id).toBeDefined();
      const tokenRequirements = descriptor!.requirements.filter((entry) => entry.tokenKind !== undefined);
      expect(tokenRequirements.map((entry) => `${record.id}:${entry.name}:${entry.tokenKind}`), record.id).toEqual([]);
      const requiredExpect = descriptor!.cli.options.some((option) => option.key === "expect" && option.required);
      expect(requiredExpect, `${record.id} requires --expect`).toBe(false);
    }
  });

  test("classifies the three provider-bound remote reads as ceremony-free reads", () => {
    const remoteReads = [
      "store.collaboration.remote.status",
      "store.collaboration.remote.outbox-pending",
      "store.collaboration.remote.outbox-show",
    ];
    const schemas = getCommandSchemas(definitions);
    for (const id of remoteReads) {
      expect(GATE_RECORDS[id], id).toMatchObject({ id, risk: "read" });
      const descriptor = schemas.find((schema) => schema.id === id);
      expect(descriptor, id).toBeDefined();
      expect(descriptor!.requirements.filter((entry) => entry.tokenKind !== undefined), id).toEqual([]);
      expect(descriptor!.cli.options.some((option) => option.key === "expect" && option.required), id).toBe(false);
    }
  });

  test("proves every reversible local write with an operation receipt, never a file", () => {
    const reversible = records.filter((record) => record.risk === "reversible-local-write");
    expect(reversible.length).toBeGreaterThan(0);
    for (const record of reversible) {
      expect(GATE_RECEIPT_SURFACES, record.id).toContain((record as Extract<GateRecord, { risk: "reversible-local-write" }>).receipt);
    }
    expect(GATE_RECEIPT_SURFACES).not.toContain("filesystem");
  });

  test("gives every elevated command a complete, resolvable gate", () => {
    const elevated = records.filter(
      (record): record is Extract<GateRecord, { risk: "destructive-or-privileged" }> => record.risk === "destructive-or-privileged",
    );
    expect(elevated.length).toBeGreaterThan(0);
    for (const record of elevated) {
      for (const field of ["owner", "trigger", "protectedRisk", "testSelector"] as const) {
        expect(record[field].trim().length, `${record.id}.${field}`).toBeGreaterThan(0);
      }
      expect(record.recovery.registrationId.trim().length, `${record.id}.recovery`).toBeGreaterThan(0);
      const [file, name] = record.testSelector.split("::");
      expect(Boolean(file) && Boolean(name), `${record.id}: testSelector must be <file>::<test name>`).toBe(true);
      expect(existsSync(file!), `${record.id}: ${file} does not exist`).toBe(true);
      expect(declaredTestNames(readFileSync(file!, "utf8")).has(name!), `${record.id}: ${file} declares no test named ${name}`).toBe(true);
    }
  });
});
