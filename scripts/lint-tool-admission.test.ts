import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  REFUSAL_CODES,
  createPathExists,
  discoverToolRegistrations,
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

  test("refuses a reassigned let tool name instead of admitting its initializer", () => {
    const scan = scanToolRegistrations([
      {
        file: "s.ts",
        text: 'let TOOL_NAME = "mstar_stale";\nTOOL_NAME = "mstar_live";\npi.registerTool({ name: TOOL_NAME });',
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);

    const findings = validateAdmission([{ ...BASE, id: "mstar_stale" }], scan.ids, EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.unknownTool);
    expect(findings.find((entry) => entry.code === REFUSAL_CODES.unknownTool)?.message).toContain("mstar_stale");
  });

  test("refuses a var tool-name binding", () => {
    const scan = scanToolRegistrations([
      { file: "t.ts", text: 'var TOOL_NAME = "mstar_var";\npi.registerTool({ name: TOOL_NAME });' },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("a mutable binding of the same name blocks an immutable resolution", () => {
    const scan = scanToolRegistrations([
      {
        file: "u.ts",
        text:
          'const TOOL_NAME = "mstar_stale";\n'
          + "function advertise() { let TOOL_NAME = \"mstar_stale\"; TOOL_NAME = \"mstar_live\"; "
          + "pi.registerTool({ name: TOOL_NAME }); }",
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("a mutable shadow with a nonliteral initializer blocks an outer constant", () => {
    const scan = scanToolRegistrations([
      {
        file: "w.ts",
        text:
          'export const TOOL_NAME = "mstar_recorded";\n'
          + "function advertise(configuredName: string) { let TOOL_NAME = configuredName; "
          + 'TOOL_NAME += "_live"; pi.registerTool({ name: TOOL_NAME }); }',
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);

    const findings = validateAdmission([{ ...BASE, id: "mstar_recorded" }], scan.ids, EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.unknownTool);
    expect(findings.find((entry) => entry.code === REFUSAL_CODES.unknownTool)?.message).toContain("mstar_recorded");
  });

  test("refuses a compound-assigned tool name", () => {
    const scan = scanToolRegistrations([
      {
        file: "x.ts",
        text: 'let TOOL_NAME = "mstar_stale";\nTOOL_NAME += "_live";\npi.registerTool({ name: TOOL_NAME });',
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses a tool name mutated by a prefix or postfix operator", () => {
    for (const statement of ["++TOOL_NAME;", "TOOL_NAME--;"]) {
      const scan = scanToolRegistrations([
        { file: "y.ts", text: `var TOOL_NAME = 0;\n${statement}\npi.registerTool({ name: TOOL_NAME });` },
      ]);
      expect(scan.ids).toEqual([]);
      expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
    }
  });

  test("a parameter shadow blocks an outer constant", () => {
    const scan = scanToolRegistrations([
      {
        file: "z.ts",
        text: 'const TOOL_NAME = "mstar_outer";\nfunction advertise(TOOL_NAME: string) { pi.registerTool({ name: TOOL_NAME }); }',
      },
    ]);
    expect(scan.ids).toEqual([]);
    expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
  });

  test("refuses every destructuring assignment target shape", () => {
    for (const shape of [
      "[TOOL_NAME] = names;",
      "({ TOOL_NAME } = source);",
      "({ nested: { TOOL_NAME } } = source);",
      "[, ...TOOL_NAME] = names;",
      "[{ name: TOOL_NAME = fallback }] = source;",
      "for ([TOOL_NAME] of rows) {}",
    ]) {
      const scan = scanToolRegistrations([
        {
          file: "ac.ts",
          text:
            'const TOOL_NAME = "mstar_recorded";\n'
            + "function advertise(names: string[], source: Record<string, string>, rows: string[][], fallback: string) { "
            + `${shape} pi.registerTool({ name: TOOL_NAME }); }`,
        },
      ]);
      expect(scan.ids).toEqual([]);
      expect(codes(scan.findings)).toContain(REFUSAL_CODES.unscannableRegistration);
    }
  });

  test("a destructuring-mutated name keeps an outer const from satisfying the admission join", () => {
    const scan = scanToolRegistrations([
      {
        file: "ad.ts",
        text:
          'export const TOOL_NAME = "mstar_recorded";\n'
          + "function advertise(names: string[]) { [TOOL_NAME] = names; pi.registerTool({ name: TOOL_NAME }); }",
      },
    ]);
    expect(scan.ids).toEqual([]);
    const findings = validateAdmission([{ ...BASE, id: "mstar_recorded" }], scan.ids, EXISTS);
    expect(codes(findings)).toContain(REFUSAL_CODES.unknownTool);
    expect(findings.find((entry) => entry.code === REFUSAL_CODES.unknownTool)?.message).toContain("mstar_recorded");
  });

  test("a destructuring that targets another name leaves the const control admitted", () => {
    const scan = scanToolRegistrations([
      {
        file: "ae.ts",
        text:
          'const TOOL_NAME = "mstar_const_control";\n'
          + "function advertise(source: Record<string, string>) { ({ TOOL_NAME: label } = source); "
          + "pi.registerTool({ name: TOOL_NAME }); }",
      },
    ]);
    expect(scan.ids).toEqual(["mstar_const_control"]);
    expect(scan.findings).toEqual([]);
  });

  test("a mutable binding refuses only its own name", () => {
    const scan = scanToolRegistrations([
      {
        file: "ab.ts",
        text:
          'const STABLE = "mstar_stable";\n'
          + 'const TOOL_NAME = "mstar_stale";\n'
          + "function advertise(configuredName: string) { let TOOL_NAME = compute(configuredName); "
          + "pi.registerTool({ name: TOOL_NAME }); }\n"
          + "pi.registerTool({ name: STABLE });",
      },
    ]);
    expect(scan.ids).toEqual(["mstar_stable"]);
  });

  test("admits an immutable const tool-name binding", () => {
    const scan = scanToolRegistrations([
      { file: "v.ts", text: 'const TOOL_NAME = "mstar_const_control";\npi.registerTool({ name: TOOL_NAME });' },
    ]);
    expect(scan.ids).toEqual(["mstar_const_control"]);
    expect(scan.findings).toEqual([]);
    expect(validateAdmission([{ ...BASE, id: "mstar_const_control" }], scan.ids, EXISTS)).toEqual([]);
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
});

describe("canonical inventory", () => {
  test("the shipped manifest validates against the live omp registrations", () => {
    const root = resolve(import.meta.dir, "..");
    const manifest = readAdmissionManifest(resolve(import.meta.dir, "tool-admission.manifest.json"));
    const discovered = discoverToolRegistrations(resolve(root, "packages/omp/src"), root);

    expect(manifest.findings).toEqual([]);
    expect(discovered.findings).toEqual([]);
    expect(discovered.ids.length).toBeGreaterThan(0);
    expect(validateAdmission(manifest.records, discovered.ids, createPathExists(root))).toEqual([]);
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
