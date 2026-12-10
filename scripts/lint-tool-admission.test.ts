import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  REFUSAL_CODES,
  discoverToolRegistrations,
  readAdmissionManifest,
  scanToolRegistrations,
  validateAdmission,
  type ToolAdmissionRecord,
} from "./lint-tool-admission.ts";

const BASE: ToolAdmissionRecord = {
  id: "mstar_example",
  primaryInterface: "session.bind",
  complements: "the mstar CLI session bind command",
  specialization: "boundary",
  justification: "the host alone derives the native session identity",
  protectedControls: ["caller identity is host-derived"],
  owner: "packages/omp/src/example.ts",
  evidence: ["packages/omp/test/example.test.ts"],
};

function codes(findings: readonly Readonly<{ code: string }>[]): string[] {
  return findings.map((entry) => entry.code);
}

describe("validateAdmission", () => {
  test("accepts a complete record whose id is registered", () => {
    expect(validateAdmission([BASE], [BASE.id])).toEqual([]);
  });

  test("rejects a missing, blank or non-string justification", () => {
    const { justification: _omitted, ...missing } = BASE;
    for (const record of [missing, { ...BASE, justification: "" }, { ...BASE, justification: "   " }, { ...BASE, justification: 7 }]) {
      expect(codes(validateAdmission([record], [BASE.id]))).toContain(REFUSAL_CODES.missingJustification);
    }
  });

  test("rejects two tools claiming one primary interface without a distinction", () => {
    const second = { ...BASE, id: "mstar_second" };
    const findings = validateAdmission([BASE, second], [BASE.id, second.id]);
    expect(codes(findings).filter((code) => code === REFUSAL_CODES.duplicatePrimaryInterface)).toHaveLength(2);
  });

  test("accepts a shared primary interface when each record states a distinct distinction", () => {
    const first = { ...BASE, distinction: "binds a coordinator under host authority" };
    const second = { ...BASE, id: "mstar_second", distinction: "recovers a named prior holder" };
    expect(validateAdmission([first, second], [first.id, second.id])).toEqual([]);
  });

  test("rejects a repeated distinction under one primary interface", () => {
    const first = { ...BASE, distinction: "same wording" };
    const second = { ...BASE, id: "mstar_second", distinction: "same wording" };
    const findings = validateAdmission([first, second], [first.id, second.id]);
    expect(codes(findings)).toContain(REFUSAL_CODES.duplicatePrimaryInterface);
  });

  test("rejects a boundary or protocol tool with no documented protected control", () => {
    for (const specialization of ["boundary", "protocol"] as const) {
      const findings = validateAdmission([{ ...BASE, specialization, protectedControls: [] }], [BASE.id]);
      expect(codes(findings)).toContain(REFUSAL_CODES.undocumentedProtected);
    }
    expect(validateAdmission([{ ...BASE, specialization: "measured-gain", protectedControls: [] }], [BASE.id])).toEqual([]);
  });

  test("replaces an unregistered record with a missing-record finding for the registered tool", () => {
    const findings = validateAdmission([{ ...BASE, id: "mstar_ghost" }], ["mstar_real"]);
    expect(codes(findings)).toContain(REFUSAL_CODES.unknownTool);
    expect(codes(findings)).toContain(REFUSAL_CODES.missingRecord);
  });

  test("rejects a duplicate tool id", () => {
    expect(codes(validateAdmission([BASE, { ...BASE }], [BASE.id]))).toContain(REFUSAL_CODES.duplicateRecord);
  });

  test("rejects a primary interface that is not a lowercase identifier", () => {
    for (const primaryInterface of ["Session.Bind", "session bind", "session/bind"]) {
      const findings = validateAdmission([{ ...BASE, primaryInterface }], [BASE.id]);
      expect(codes(findings)).toContain(REFUSAL_CODES.recordShape);
    }
  });

  test("rejects duplicated evidence paths", () => {
    const findings = validateAdmission(
      [{ ...BASE, evidence: ["packages/omp/test/example.test.ts", "packages/omp/test/example.test.ts"] }],
      [BASE.id],
    );
    expect(codes(findings)).toContain(REFUSAL_CODES.recordShape);
  });

  test("classifies every malformed field as a record-shape finding", () => {
    const findings = validateAdmission(
      [{ ...BASE, specialization: "nice", protectedControls: "x", evidence: [], distinction: " " }],
      [BASE.id],
    );
    expect(codes(findings).filter((code) => code === REFUSAL_CODES.recordShape).length).toBeGreaterThanOrEqual(3);
  });

  test("rejects a non-array inventory", () => {
    expect(codes(validateAdmission({ records: [BASE] }, [BASE.id]))).toContain(REFUSAL_CODES.recordShape);
  });
});

describe("scanToolRegistrations", () => {
  test("resolves a constant imported from another scanned file", () => {
    const scan = scanToolRegistrations([
      { file: "src/a.ts", text: 'export const TOOL_NAME = "mstar_shared";' },
      { file: "src/b.ts", text: 'import { TOOL_NAME } from "./a";\npi.registerTool({ name: TOOL_NAME, label: "x" });' },
      { file: "src/c.ts", text: 'pi.registerTool({ name: "mstar_literal", label: "y" });' },
    ]);
    expect(scan.ids).toEqual(["mstar_shared", "mstar_literal"]);
    expect(scan.findings).toEqual([]);
  });

  test("keeps same-named constants in different files distinct", () => {
    const scan = scanToolRegistrations([
      { file: "a.ts", text: 'const TOOL_NAME = "mstar_one";\npi.registerTool({ name: TOOL_NAME });' },
      { file: "b.ts", text: 'const TOOL_NAME = "mstar_two";\npi.registerTool({ name: TOOL_NAME });' },
    ]);
    expect(scan.ids).toEqual(["mstar_one", "mstar_two"]);
    expect(scan.findings).toEqual([]);
  });

  test("refuses a constant declared with different values in one file", () => {
    const scan = scanToolRegistrations([
      {
        file: "c.ts",
        text: 'const TOOL_NAME = "mstar_one";\nconst TOOL_NAME = "mstar_two";\npi.registerTool({ name: TOOL_NAME });',
      },
    ]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses an unresolvable constant reference", () => {
    const scan = scanToolRegistrations([{ file: "c.ts", text: "pi.registerTool({ name: UNRESOLVED });" }]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("ignores a prose reference to registerTool without an object argument", () => {
    const scan = scanToolRegistrations([{ file: "e.ts", text: "// see registerTool( for the shape\nconst x = 1;" }]);
    expect(scan.ids).toEqual([]);
    expect(scan.findings).toEqual([]);
  });

  test("refuses a registration whose name is not the first property", () => {
    const scan = scanToolRegistrations([{ file: "d.ts", text: 'pi.registerTool({ label: "x", name: "mstar_late" });' }]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });
});

describe("canonical inventory", () => {
  test("the shipped manifest validates against the live omp registrations", () => {
    const root = resolve(import.meta.dir, "..");
    const manifest = readAdmissionManifest(resolve(import.meta.dir, "tool-admission.manifest.json"));
    const discovered = discoverToolRegistrations(resolve(root, "packages/omp/src"), root);

    expect(manifest.findings).toEqual([]);
    expect(discovered.findings).toEqual([]);
    expect(discovered.ids.length).toBeGreaterThan(0);
    expect(validateAdmission(manifest.records, discovered.ids)).toEqual([]);
  });

  test("an unreadable manifest path is a record-shape finding", () => {
    expect(codes(readAdmissionManifest(resolve(import.meta.dir, "does-not-exist.json")).findings)).toContain(
      REFUSAL_CODES.recordShape,
    );
  });
});
