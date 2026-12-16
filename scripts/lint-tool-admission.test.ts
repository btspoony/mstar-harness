import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  REFUSAL_CODES,
  createPathExists,
  discoverToolRegistrations,
  pendingRetirementNotices,
  readAdmissionManifest,
  scanToolRegistrations,
  validateAdmission,
  type PathExists,
  type ToolAdmissionRecord,
} from "./lint-tool-admission.ts";

const BASE: ToolAdmissionRecord = {
  id: "mstar_example",
  primaryInterface: "session.bind",
  complements: "the mstar CLI session bind command",
  specialization: "boundary",
  justification: "the host alone derives the native session identity",
  protectedControls: ["caller identity is host-derived"],
  routingIntents: ["create-bind"],
  owner: "packages/omp/src/example.ts",
  evidence: ["packages/omp/test/example.test.ts"],
};

const EXISTS: PathExists = () => true;

function codes(findings: readonly Readonly<{ code: string }>[]): string[] {
  return findings.map((entry) => entry.code);
}

describe("validateAdmission", () => {
  test("accepts a complete record whose id is registered", () => {
    expect(validateAdmission([BASE], [BASE.id], EXISTS)).toEqual([]);
  });

  test("rejects a missing, blank or non-string justification", () => {
    const { justification: _omitted, ...missing } = BASE;
    for (const record of [missing, { ...BASE, justification: "" }, { ...BASE, justification: "   " }, { ...BASE, justification: 7 }]) {
      expect(codes(validateAdmission([record], [BASE.id], EXISTS))).toContain(REFUSAL_CODES.missingJustification);
    }
  });

  test("rejects two tools claiming one primary interface without a distinction", () => {
    const second = { ...BASE, id: "mstar_second" };
    const findings = validateAdmission([BASE, second], [BASE.id, second.id], EXISTS);
    expect(codes(findings).filter((code) => code === REFUSAL_CODES.duplicatePrimaryInterface)).toHaveLength(2);
  });

  test("accepts a shared primary interface when each record states a distinct distinction", () => {
    const first = { ...BASE, distinction: "binds a coordinator under host authority" };
    const second = { ...BASE, id: "mstar_second", distinction: "recovers a named prior holder" };
    expect(validateAdmission([first, second], [first.id, second.id], EXISTS)).toEqual([]);
  });

  test("rejects a repeated distinction under one primary interface", () => {
    const first = { ...BASE, distinction: "same wording" };
    const second = { ...BASE, id: "mstar_second", distinction: "same wording" };
    const findings = validateAdmission([first, second], [first.id, second.id], EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.duplicatePrimaryInterface);
  });

  test("rejects a boundary or protocol tool with no documented protected control", () => {
    for (const specialization of ["boundary", "protocol"] as const) {
      const findings = validateAdmission([{ ...BASE, specialization, protectedControls: [] }], [BASE.id], EXISTS);
      expect(codes(findings)).toContain(REFUSAL_CODES.undocumentedProtected);
    }
    expect(validateAdmission([{ ...BASE, specialization: "measured-gain", protectedControls: [] }], [BASE.id], EXISTS)).toEqual([]);
  });

  test("replaces an unregistered record with a missing-record finding for the registered tool", () => {
    const findings = validateAdmission([{ ...BASE, id: "mstar_ghost" }], ["mstar_real"], EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.unknownTool);
    expect(codes(findings)).toContain(REFUSAL_CODES.missingRecord);
  });

  test("rejects a duplicate tool id", () => {
    expect(codes(validateAdmission([BASE, { ...BASE }], [BASE.id], EXISTS))).toContain(REFUSAL_CODES.duplicateRecord);
  });

  test("a malformed record with a readable id reports its shape errors without a missing-record finding", () => {
    const findings = validateAdmission([BASE], [BASE.id], (path) => path === BASE.owner);
    expect(codes(findings)).toEqual([REFUSAL_CODES.recordShape]);
  });

  test("reports a duplicate id shared by two incomplete records", () => {
    const incomplete = { ...BASE, evidence: [] };
    const findings = validateAdmission([incomplete, { ...incomplete }], [BASE.id], EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.duplicateRecord);
  });

  test("rejects a primary interface that is not a lowercase identifier", () => {
    for (const primaryInterface of ["Session.Bind", "session bind", "session/bind"]) {
      const findings = validateAdmission([{ ...BASE, primaryInterface }], [BASE.id], EXISTS);
      expect(codes(findings)).toContain(REFUSAL_CODES.recordShape);
    }
  });

  test("rejects duplicated evidence paths", () => {
    const findings = validateAdmission(
      [{ ...BASE, evidence: ["packages/omp/test/example.test.ts", "packages/omp/test/example.test.ts"] }],
      [BASE.id],
      EXISTS,
    );
    expect(codes(findings)).toContain(REFUSAL_CODES.recordShape);
  });

  test("classifies every malformed field as a record-shape finding", () => {
    const findings = validateAdmission(
      [{ ...BASE, specialization: "nice", protectedControls: "x", evidence: [], distinction: " " }],
      [BASE.id],
      EXISTS,
    );
    expect(codes(findings).filter((code) => code === REFUSAL_CODES.recordShape).length).toBeGreaterThanOrEqual(3);
  });

  test("rejects a non-array inventory", () => {
    expect(codes(validateAdmission({ records: [BASE] }, [BASE.id], EXISTS))).toContain(REFUSAL_CODES.recordShape);
  });

  test("rejects an evidence or owner path that no repository file matches", () => {
    const missingEvidence = validateAdmission([BASE], [BASE.id], (path) => path === BASE.owner);
    expect(codes(missingEvidence)).toContain(REFUSAL_CODES.recordShape);
    expect(missingEvidence[0]?.message).toContain(BASE.evidence[0] as string);

    const missingOwner = validateAdmission([BASE], [BASE.id], (path) => path !== BASE.owner);
    expect(codes(missingOwner)).toContain(REFUSAL_CODES.recordShape);
    expect(missingOwner[0]?.message).toContain(BASE.owner);
  });

  test("rejects routing intents that are empty, repeated or not intent ids", () => {
    for (const routingIntents of [[], ["create-bind", "create-bind"], ["Create Bind"], [7]]) {
      const findings = validateAdmission([{ ...BASE, routingIntents }], [BASE.id], EXISTS);
      expect(codes(findings)).toContain(REFUSAL_CODES.recordShape);
    }
  });

  test("accepts a pending-retirement record with retirement fields and no protected controls", () => {
    const record = {
      ...BASE,
      specialization: "pending-retirement",
      justification: "capability gap pending migration to a shared command",
      protectedControls: [],
      retirement: { followUp: "ISSUE-1092", target: "shared audit validate command" },
    };
    expect(validateAdmission([record], [BASE.id], EXISTS)).toEqual([]);
  });

  test("rejects a pending-retirement record without both retirement fields", () => {
    const base = {
      ...BASE,
      specialization: "pending-retirement",
      justification: "capability gap pending migration to a shared command",
      protectedControls: [],
    };
    for (const record of [
      base,
      { ...base, retirement: { followUp: "ISSUE-1092" } },
      { ...base, retirement: { target: "shared audit validate command" } },
      { ...base, retirement: { followUp: " ", target: "shared audit validate command" } },
      { ...base, retirement: { followUp: "ISSUE-1092", target: "" } },
      { ...base, retirement: "ISSUE-1092" },
    ]) {
      const findings = validateAdmission([record], [BASE.id], EXISTS);
      expect(codes(findings)).toEqual([REFUSAL_CODES.retirementMissing]);
    }
  });

  test("still requires a justification on a pending-retirement record", () => {
    const record = {
      ...BASE,
      specialization: "pending-retirement",
      justification: "",
      protectedControls: [],
      retirement: { followUp: "ISSUE-1092", target: "shared audit validate command" },
    };
    const findings = validateAdmission([record], [BASE.id], EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.missingJustification);
  });

  test("reports pending-retirement disclosures for lint output", () => {
    expect(
      pendingRetirementNotices([
        BASE,
        {
          ...BASE,
          id: "mstar_gap",
          specialization: "pending-retirement",
          retirement: { followUp: "ISSUE-1092", target: "shared audit validate command" },
        },
      ]),
    ).toEqual(["pending-retirement: mstar_gap → ISSUE-1092"]);
  });
});

describe("scanToolRegistrations", () => {
  test("accepts inline string-literal tool names in either quote style", () => {
    const scan = scanToolRegistrations([
      { file: "a.ts", text: 'pi.registerTool({ name: "mstar_double", label: "x" });' },
      { file: "b.ts", text: "pi.registerTool({ name: 'mstar_single', label: 'y' });" },
    ]);
    expect(scan.ids).toEqual(["mstar_double", "mstar_single"]);
    expect(scan.findings).toEqual([]);
    expect(
      validateAdmission(
        [
          { ...BASE, id: "mstar_double" },
          { ...BASE, id: "mstar_single", primaryInterface: "session.inspect" },
        ],
        scan.ids,
        EXISTS,
      ),
    ).toEqual([]);
  });

  test("refuses a constant identifier as the tool name", () => {
    const scan = scanToolRegistrations([
      { file: "c.ts", text: 'const TOOL_NAME = "mstar_const";\npi.registerTool({ name: TOOL_NAME });' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
    const findings = validateAdmission([{ ...BASE, id: "mstar_const" }], scan.ids, EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.unknownTool);
    expect(findings.find((entry) => entry.code === REFUSAL_CODES.unknownTool)?.message).toContain("mstar_const");
  });

  test("refuses a let tool-name binding", () => {
    const scan = scanToolRegistrations([
      { file: "s.ts", text: 'let TOOL_NAME = "mstar_let";\npi.registerTool({ name: TOOL_NAME });' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses a var tool-name binding", () => {
    const scan = scanToolRegistrations([
      { file: "t.ts", text: 'var TOOL_NAME = "mstar_var";\npi.registerTool({ name: TOOL_NAME });' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses a tool name imported from another scanned file", () => {
    const scan = scanToolRegistrations([
      { file: "src/a.ts", text: 'export const TOOL_NAME = "mstar_shared";' },
      { file: "src/b.ts", text: 'import { TOOL_NAME } from "./a";\npi.registerTool({ name: TOOL_NAME });' },
      { file: "src/c.ts", text: 'pi.registerTool({ name: "mstar_literal" });' },
    ]);
    expect(scan.ids).toEqual(["mstar_literal"]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses a type-asserted name expression", () => {
    const scan = scanToolRegistrations([
      { file: "as.ts", text: 'pi.registerTool({ name: ("mstar_asserted" as const) });' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses a template-literal tool name", () => {
    for (const text of [
      "pi.registerTool({ name: `mstar_template` });",
      'pi.registerTool({ name: `mstar_${"interpolated"}` });',
    ]) {
      const scan = scanToolRegistrations([{ file: "tl.ts", text }]);
      expect(scan.ids).toEqual([]);
      expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
    }
  });

  test("refuses a type-asserted destructuring target that rewrites a same-name const", () => {
    const scan = scanToolRegistrations([
      {
        file: "ad.ts",
        text:
          'export const TOOL_NAME = "mstar_recorded";\n'
          + "function advertise(configuredName: string) { [TOOL_NAME as string] = [configuredName]; "
          + "pi.registerTool({ name: TOOL_NAME }); }",
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
    const findings = validateAdmission([{ ...BASE, id: "mstar_recorded" }], scan.ids, EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.unknownTool);
  });

  test("ignores a comment mention of registerTool", () => {
    const scan = scanToolRegistrations([{ file: "e.ts", text: "// see registerTool( for the shape\nconst x = 1;" }]);
    expect(scan.ids).toEqual([]);
    expect(scan.findings).toEqual([]);
  });

  test("ignores a registration shape quoted inside a string literal", () => {
    const scan = scanToolRegistrations([
      { file: "e.ts", text: 'const note = "call pi.registerTool({ name: \\"ghost\\" })";' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(scan.findings).toEqual([]);
  });

  test("refuses a registration whose name is not the first property", () => {
    const scan = scanToolRegistrations([{ file: "d.ts", text: 'pi.registerTool({ label: "x", name: "mstar_late" });' }]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses a registration whose argument is a shared descriptor", () => {
    const scan = scanToolRegistrations([
      { file: "f.ts", text: 'const definition = { name: "mstar_shared" };\npi.registerTool(definition);' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("records an element-access registration under the inline registerTool key", () => {
    const scan = scanToolRegistrations([
      { file: "element.ts", text: 'pi["registerTool"]({ name: "mstar_element" });' },
    ]);
    expect(scan.findings).toEqual([]);
    expect(scan.ids).toEqual(["mstar_element"]);
    expect(codes(validateAdmission([], scan.ids, EXISTS))).toContain(REFUSAL_CODES.missingRecord);
  });

  test("refuses an element-access registration whose key is not the inline registerTool literal", () => {
    const scan = scanToolRegistrations([
      { file: "dynamic.ts", text: 'const key = "registerTool";\npi[key]({ name: "mstar_dynamic" });' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("ignores an element-access call that registers no tool", () => {
    const scan = scanToolRegistrations([
      {
        file: "table.ts",
        text: 'const row = table[key]();\nhandlers[method](argument);'
          + '\nregistry["registerTool"]({ name: "mstar_foreign" });\nhandlers[key.registerTool]({ name: "mstar_nested" });',
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(scan.findings).toEqual([]);
  });

  test("refuses a descriptor whose name follows a spread", () => {
    const scan = scanToolRegistrations([{ file: "g.ts", text: 'pi.registerTool({ ...base, name: "mstar_spread" });' }]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("reads a descriptor whose object literal starts after a comment", () => {
    const scan = scanToolRegistrations([
      { file: "h.ts", text: 'pi.registerTool(/* descriptor */ { name: "mstar_commented" });' },
    ]);
    expect(scan.ids).toEqual(["mstar_commented"]);
    expect(scan.findings).toEqual([]);
  });

  test("ignores a registration shape inside a regular-expression literal", () => {
    const scan = scanToolRegistrations([
      { file: "j.ts", text: "const pattern = /registerTool\\([^)]*\\)/;\nconst after = 1;" },
    ]);
    expect(scan.ids).toEqual([]);
    expect(scan.findings).toEqual([]);
  });

  test("keeps scanning after a quote-bearing regular-expression literal", () => {
    const scan = scanToolRegistrations([
      { file: "k.ts", text: `const QUOTE = /['"]/g; pi.registerTool({ name: 'mstar_after_regex' });` },
    ]);
    expect(scan.ids).toEqual(["mstar_after_regex"]);
    expect(scan.findings).toEqual([]);
  });

  test("an unrecorded tool after a quote-bearing regex fails the admission join", () => {
    const scan = scanToolRegistrations([
      { file: "k.ts", text: `const QUOTE = /'/;\npi.registerTool({ name: "mstar_unrecorded" });` },
    ]);
    const findings = validateAdmission([], scan.ids, EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.missingRecord);
    expect(findings.map((entry) => entry.subject)).toContain("mstar_unrecorded");
  });

  test("an unrecorded tool after a return-expression regex fails the admission join", () => {
    const scan = scanToolRegistrations([
      {
        file: "n.ts",
        text: `function quotePattern() { return /['"]/g; }\npi.registerTool({ name: "mstar_after_return" });`,
      },
    ]);
    const findings = validateAdmission([], scan.ids, EXISTS);
    expect(scan.ids).toEqual(["mstar_after_return"]);
    expect(scan.findings).toEqual([]);
    expect(codes(findings)).toContain(REFUSAL_CODES.missingRecord);
    expect(findings.map((entry) => entry.subject)).toContain("mstar_after_return");
  });

  test("ignores matcher-shaped regex text after a keyword but keeps the later call", () => {
    const scan = scanToolRegistrations([
      {
        file: "o.ts",
        text:
          "function hasRegistration(value: string) { return /registerTool(fake)/.test(value); }\n"
          + 'pi.registerTool({ name: "mstar_real" });',
      },
    ]);
    expect(scan.ids).toEqual(["mstar_real"]);
    expect(scan.findings).toEqual([]);
  });

  test("an unrecorded tool after a commented return-expression regex fails the admission join", () => {
    const scan = scanToolRegistrations([
      {
        file: "p.ts",
        text:
          `function quotePattern() { return /* explanation */ /['"]/g; }\n`
          + 'pi.registerTool({ name: "mstar_after_commented_return" });',
      },
    ]);
    const findings = validateAdmission([], scan.ids, EXISTS);
    expect(scan.ids).toEqual(["mstar_after_commented_return"]);
    expect(scan.findings).toEqual([]);
    expect(codes(findings)).toContain(REFUSAL_CODES.missingRecord);
    expect(findings.map((entry) => entry.subject)).toContain("mstar_after_commented_return");
  });

  test("ignores registerTool text in a regex, comment, string and template literal", () => {
    const scan = scanToolRegistrations([
      {
        file: "r.ts",
        text:
          "const pattern = /registerTool\\(/;\n"
          + '// pi.registerTool({ name: "comment_ghost" });\n'
          + 'const note = "pi.registerTool({ name: \\"string_ghost\\" })";\n'
          + 'const prose = `pi.registerTool({ name: "template_ghost" })`;\n'
          + "const after = 1;",
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(scan.findings).toEqual([]);
  });

  test("reads a registration after a division and not as a regex body", () => {
    const scan = scanToolRegistrations([
      { file: "m.ts", text: `const half = total / 2; pi.registerTool({ name: "mstar_after_division" });` },
    ]);
    expect(scan.ids).toEqual(["mstar_after_division"]);
    expect(scan.findings).toEqual([]);
  });

  test("keeps a same-line registration after a division by a keyword-named property", () => {
    const scan = scanToolRegistrations([
      {
        file: "q.ts",
        text: 'const half = config.return / 2; pi.registerTool({ name: "mstar_after_property_return" });',
      },
    ]);
    expect(scan.ids).toEqual(["mstar_after_property_return"]);
    expect(scan.findings).toEqual([]);
  });

  test("scans an executable template interpolation but not the template text", () => {
    const scan = scanToolRegistrations([
      {
        file: "l.ts",
        text: "const note = `registerTool( is prose`;\nconst label = `${pi.registerTool({ name: \"mstar_from_template\" })}`;",
      },
    ]);
    expect(scan.ids).toEqual(["mstar_from_template"]);
    expect(scan.findings).toEqual([]);
  });

  test("refuses one tool id registered twice", () => {
    const scan = scanToolRegistrations([
      { file: "i.ts", text: 'pi.registerTool({ name: "mstar_twice" });\npi.registerTool({ name: "mstar_twice" });' },
    ]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.duplicateRegistration);
  });

  test("discovers dsh defineTool registrations and reports missing or duplicate records", () => {
    const scan = scanToolRegistrations([
      {
        file: "packages/dsh/src/gates/tools.ts",
        text:
          "function nativeCommandTool() {\n"
          + "  return defineTool({ name: 'mstar_plan_bind', description: 'x' });\n"
          + "}\n"
          + 'const clear = () => defineTool({ name: "mstar_execution_clear" });',
      },
    ]);
    expect(scan.ids).toEqual(["mstar_plan_bind", "mstar_execution_clear"]);
    expect(scan.findings).toEqual([]);

    const missing = validateAdmission([], scan.ids, EXISTS);
    expect(codes(missing)).toEqual([REFUSAL_CODES.missingRecord, REFUSAL_CODES.missingRecord]);
    expect(missing.map((entry) => entry.subject)).toEqual(["mstar_plan_bind", "mstar_execution_clear"]);

    const record: ToolAdmissionRecord = {
      ...BASE,
      id: "mstar_plan_bind",
      primaryInterface: "plan.bind",
      owner: "packages/dsh/src/gates/tools.ts",
      evidence: ["packages/dsh/tests/native-commands.spec.ts"],
    };
    const records = [
      record,
      {
        ...record,
        id: "mstar_execution_clear",
        primaryInterface: "execution.clear",
      },
    ];
    expect(validateAdmission(records, scan.ids, EXISTS)).toEqual([]);
    expect(codes(validateAdmission([record, { ...record }], scan.ids, EXISTS))).toContain(
      REFUSAL_CODES.duplicateRecord,
    );
  });

  test("refuses dynamic or non-literal defineTool names", () => {
    for (const text of [
      'const NAME = "mstar_dynamic";\ndefineTool({ name: NAME });',
      "defineTool({ name: `mstar_template` });",
      'defineTool({ name: condition ? "mstar_a" : "mstar_b" });',
      'defineTool({ label: "x", name: "mstar_late" });',
      'const descriptor = { name: "mstar_shared" };\ndefineTool(descriptor);',
    ]) {
      const scan = scanToolRegistrations([{ file: "packages/dsh/src/dynamic.ts", text }]);
      expect(scan.ids).toEqual([]);
      expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
    }
  });

  test("treats same-file defineTool fallback descriptors as one tool id", () => {
    const scan = scanToolRegistrations([
      {
        file: "packages/dsh/src/tools.ts",
        text:
          "const primary = defineTool({ name: 'mstar_plan_bind' });\n"
          + "const fallback = defineTool({ name: 'mstar_plan_bind', description: 'refusal' });",
      },
    ]);
    expect(scan.ids).toEqual(["mstar_plan_bind"]);
    expect(scan.findings).toEqual([]);
  });

  test("refuses a defineTool id declared in two different modules", () => {
    const scan = scanToolRegistrations([
      { file: "packages/dsh/src/a.ts", text: "defineTool({ name: 'mstar_duplicate' });" },
      { file: "packages/dsh/src/b.ts", text: "defineTool({ name: 'mstar_duplicate' });" },
    ]);
    expect(scan.ids).toEqual(["mstar_duplicate", "mstar_duplicate"]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.duplicateRegistration);
  });

  test("ignores defineTool text in comments, strings, regexes and template prose", () => {
    const scan = scanToolRegistrations([
      {
        file: "packages/dsh/src/ghost.ts",
        text:
          "// defineTool({ name: 'comment_ghost' });\n"
          + 'const note = "defineTool({ name: \\"string_ghost\\" });";\n'
          + "const pattern = /defineTool\\(/;\n"
          + "const prose = `defineTool({ name: 'template_ghost' });`;",
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(scan.findings).toEqual([]);
  });
});

describe("canonical inventory", () => {
  test("the shipped manifest validates against the live omp and dsh registrations", () => {
    const root = resolve(import.meta.dir, "..");
    const manifest = readAdmissionManifest(resolve(import.meta.dir, "tool-admission.manifest.json"));
    const discovered = discoverToolRegistrations(
      [resolve(root, "packages/omp/src"), resolve(root, "packages/dsh/src")],
      root,
    );

    expect(manifest.findings).toEqual([]);
    expect(discovered.findings).toEqual([]);
    expect(discovered.ids.length).toBeGreaterThan(0);
    expect(validateAdmission(manifest.records, discovered.ids, createPathExists(root))).toEqual([]);
  });

  test("discovers the live dsh defineTool registrations", () => {
    const root = resolve(import.meta.dir, "..");
    const discovered = discoverToolRegistrations(resolve(root, "packages/dsh/src"), root);

    expect(discovered.findings).toEqual([]);
    expect(discovered.ids).toEqual(["mstar_plan_bind", "mstar_execution_clear"]);
  });

  test("the shipped manifest leaves no pending-retirement notice", () => {
    const manifest = readAdmissionManifest(resolve(import.meta.dir, "tool-admission.manifest.json"));
    expect(manifest.findings).toEqual([]);
    expect(pendingRetirementNotices(manifest.records)).toEqual([]);
  });

  test("resolves dsh owner and evidence realpaths inside the repository", () => {
    const root = resolve(import.meta.dir, "..");
    const pathExists = createPathExists(root);
    const record: ToolAdmissionRecord = {
      ...BASE,
      id: "mstar_plan_bind",
      owner: "packages/dsh/src/gates/native-commands.ts",
      evidence: ["packages/dsh/tests/native-commands.spec.ts"],
    };
    expect(validateAdmission([record], [record.id], pathExists)).toEqual([]);

    const outside = validateAdmission(
      [{ ...record, evidence: ["packages/dsh/tests"] }],
      [record.id],
      pathExists,
    );
    expect(codes(outside)).toContain(REFUSAL_CODES.recordShape);
    expect(outside[0]?.message).toContain("packages/dsh/tests");
  });

  test("rejects a dsh owner symlink whose realpath leaves the repository", () => {
    const root = mkdtempSync(join(tmpdir(), "tool-admission-dsh-root-"));
    const outside = mkdtempSync(join(tmpdir(), "tool-admission-dsh-outside-"));
    try {
      mkdirSync(join(root, "packages/dsh/src/gates"), { recursive: true });
      writeFileSync(join(outside, "native-commands.ts"), "");
      symlinkSync(
        join(outside, "native-commands.ts"),
        join(root, "packages/dsh/src/gates/native-commands.ts"),
      );

      const pathExists = createPathExists(root);
      expect(pathExists("packages/dsh/src/gates/native-commands.ts")).toBe(false);
      const findings = validateAdmission(
        [{ ...BASE, owner: "packages/dsh/src/gates/native-commands.ts" }],
        [BASE.id],
        pathExists,
      );
      expect(codes(findings)).toContain(REFUSAL_CODES.recordShape);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("resolves evidence only to regular files inside the repository", () => {
    const root = resolve(import.meta.dir, "..");
    const pathExists = createPathExists(root);
    expect(pathExists("scripts/lint-tool-admission.ts")).toBe(true);
    expect(pathExists("packages/omp/test")).toBe(false);
    expect(pathExists("../package.json")).toBe(false);
    expect(pathExists(resolve(root, "scripts/lint-tool-admission.ts"))).toBe(false);

    const findings = validateAdmission(
      [{ ...BASE, owner: "scripts/lint-tool-admission.ts", evidence: ["packages/omp/test"] }],
      [BASE.id],
      pathExists,
    );
    expect(codes(findings)).toContain(REFUSAL_CODES.recordShape);
    expect(findings[0]?.message).toContain("packages/omp/test");
  });

  test("rejects a symlink whose target is outside the repository", () => {
    const root = mkdtempSync(join(tmpdir(), "tool-admission-root-"));
    const outside = mkdtempSync(join(tmpdir(), "tool-admission-outside-"));
    try {
      writeFileSync(join(root, "inside.ts"), "");
      writeFileSync(join(outside, "outside.ts"), "");
      symlinkSync(join(outside, "outside.ts"), join(root, "escape.ts"));
      symlinkSync(join(root, "inside.ts"), join(root, "alias.ts"));

      const pathExists = createPathExists(root);
      expect(pathExists("escape.ts")).toBe(false);
      expect(pathExists("alias.ts")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("an unreadable manifest path is a record-shape finding", () => {
    expect(codes(readAdmissionManifest(resolve(import.meta.dir, "does-not-exist.json")).findings)).toContain(
      REFUSAL_CODES.recordShape,
    );
  });
});
