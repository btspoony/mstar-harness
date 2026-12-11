import { describe, expect, test } from "bun:test";
import { scanSource } from "./lint-refusal-quality";

describe("next[] prover", () => {
  const envelope = (fields: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", ${fields} });`;
  const failures = (source: string) => scanSource(source, "packages/commands/src/fixture.ts");

  test("accepts an empty spread arm beside a literal entry", () => {
    // see scripts/lint-refusal-quality.ts (nextValue array branch): cardinality belongs to the
    // complete output, so an empty spread arm is lawful when another element guarantees an entry.
    const findings = failures(envelope('recovery: "Run mstar status validate", next: [...(condition ? [["mstar", "status", "validate"]] : []), ["mstar", "status", "validate"]]'));
    expect(findings).toEqual([]);
    // A whole output that can be empty still fails closed.
    // see scripts/lint-refusal-quality.ts (nextValue array branch)
    const empty = failures(envelope('recovery: "Run mstar status validate", next: [...(condition ? [["mstar", "status", "validate"]] : [])]'));
    expect(empty.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(empty[0]?.reason).toMatch(/output can be empty/);
    // A builder's list can be empty, so a builder-only spread proves no entry.
    // see scripts/lint-refusal-quality.ts (directNonEmptyList)
    const builder = failures(`
      import { statusRead } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [...statusRead(scope, ["mstar", "status", "validate"])] });
    `);
    expect(builder.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(builder[0]?.reason).toMatch(/output can be empty/);
  });


  test("accepts an immutable whole-next call binding", () => {
    // see scripts/lint-refusal-quality.ts (nextValue identifier arm): a const binding of a
    // recognized builder's list is the same proof computed once.
    const findings = failures(`
      import { statusRead } from "./navigation.js";
      function build(scope: never): string[][] | undefined {
        const read = statusRead(scope, ["mstar", "status", "validate"]);
        return read.length === 0 ? undefined : read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
    `);
    expect(findings).toEqual([]);
    // A local array binding stays unprovable.
    // see scripts/lint-refusal-quality.ts (nextValue identifier arm)
    const local = failures(`
      function build(): string[][] {
        const read = [["mstar", "status", "validate"]];
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(local.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    for (const [label, body] of [
      ["push", 'read.push(["mstar", "status", "validate", "--bogus"]);'],
      ["alias", 'const alias = read; alias.push(["mstar", "status", "validate", "--bogus"]);'],
      ["delete", 'delete read[0];'],
    ] as const) {
      // see scripts/lint-refusal-quality.ts (bindingContentsUnchanged): a mutation or alias
      // can change the list after the builder produced it.
      const mutated = failures(`
        import { statusRead } from "./navigation.js";
        function build(scope: never): string[][] {
          const read = statusRead(scope, ["mstar", "status", "validate"]);
          ${body}
          return read;
        }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
      `);
      expect({ label, classification: mutated.map(({ classification }) => classification) })
        .toEqual({ label, classification: ["unreachable-recovery"] });
    }
    // A nested function returning the binding captures it for a later mutation.
    // see scripts/lint-refusal-quality.ts (bindingContentsUnchanged)
    const captured = failures(`
      import { statusRead } from "./navigation.js";
      function build(scope: never): string[][] {
        const read = statusRead(scope, ["mstar", "status", "validate"]);
        function leak() { return read; }
        leak().push(["mstar", "status", "validate", "--bogus"]);
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
    `);
    expect(captured.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(captured[0]?.reason).toMatch(/shape cannot be established/);
    // The same capture with the declaration AFTER the nested function still resolves by scope.
    // see scripts/lint-refusal-quality.ts (bindingContentsUnchanged)
    const earlier = failures(`
      import { statusRead } from "./navigation.js";
      function build(scope: never): string[][] {
        function leak() { return read; }
        const read = statusRead(scope, ["mstar", "status", "validate"]);
        leak().push(["mstar", "status", "validate", "--bogus"]);
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
    `);
    expect(earlier.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(earlier[0]?.reason).toMatch(/shape cannot be established/);
    // An unrecognized local call is not a recognized builder, so its list is not a proof;
    // the helper returns a valid argv, isolating the unrecognized-call rule.
    // see scripts/lint-refusal-quality.ts (nextValue identifier arm)
    const localCall = failures(`
      function localRead(): string[][] { return [["mstar", "status", "validate"]]; }
      function build(): string[][] {
        const read = localRead();
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(localCall.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(localCall[0]?.reason).toMatch(/shape cannot be established/);
  });


  test("rejects an emitted next array that advertises nothing", () => {
    for (const [next, reason] of [
      ["[]", /empty array/],
      ["[[]]", /empty argv/],
      ['[[""]]', /empty command token/],
    ] as const) {
      const findings = failures(envelope(`recovery: "Run mstar status validate", next: ${next}`));
      expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
      expect(findings[0]?.reason).toMatch(reason);
    }
  });


  test("checks every alternative of a conditional next token", () => {
    const bad = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "validate", condition ? "--help" : "--bogus"]]'));
    expect(bad.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(bad[0]?.reason).toMatch(/unsupported option --bogus/);
    const good = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "validate", condition ? "--help" : "--help"]]'));
    expect(good).toEqual([]);
  });


  test("checks a next array returned by a same-file helper", () => {
    const bad = failures(`
      function continuation(flag: boolean): string[][] {
        return flag ? [["mstar", "status", "validate"]] : [["mstar", "status", "validate", "--bogus"]];
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: continuation(flag) });
    `);
    expect(bad.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(bad[0]?.reason).toMatch(/unsupported option --bogus/);
    const good = failures(`
      function continuation(): string[][] { return [["mstar", "status", "validate"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: continuation() });
    `);
    expect(good).toEqual([]);
  });


  test("fails closed on a local array binding", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives): a local array binding is
    // control flow the proof does not follow; the entry must be a direct literal.
    const findings = failures(`
      const RETRY = [["mstar", "status", "validate"], ["mstar", "plan", "status", "--workflow", "wf"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: RETRY });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/shape cannot be established/);
    const literal = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"], ["mstar", "plan", "status", "--workflow", "wf"]] });
    `);
    expect(literal).toEqual([]);
  });


  test("fails closed when a next shape cannot be established", () => {
    const opaqueEntry = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [buildArgv()] });
    `);
    expect(opaqueEntry.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(opaqueEntry[0]?.reason).toMatch(/entry cannot be proven/);
    const opaqueValue = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: runtimeContinuation });
    `);
    expect(opaqueValue.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(opaqueValue[0]?.reason).toMatch(/shape cannot be established/);
    // An imported builder is opaque to a single-file scanner, not a shape defect.
    // see scripts/lint-refusal-quality.ts (opaqueProducer)
    const imported = failures(`
      import { bindArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [bindArgv("wf")] });
    `);
    expect(imported).toEqual([]);
    const bareImported = failures(`
      import { bindArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: bindArgv });
    `);
    expect(bareImported).toEqual([]);
    const shadowed = failures(`
      import { bindArgv } from "./navigation.js";
      function build(bindArgv: string[][]) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: bindArgv });
      }
    `);
    expect(shadowed.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
  });


  test("keeps the proven arm and reports an unprovable local alternative", () => {
    const findings = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [condition ? ["mstar", "status", "validate"] : localArgv()] });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/alternative cannot be proven/);
    const imported = failures(`
      import { bindArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [condition ? ["mstar", "status", "validate"] : bindArgv("wf")] });
    `);
    expect(imported).toEqual([]);
  });


  test("fails closed on a local table lookup", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives): a local table binding is not
    // resolved for argv proof, whether its values are literals, helpers or imported calls.
    const findings = failures(`
      const flags: Record<string, string[]> = { a: ["--help"], b: localFlags() };
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags[key]]] });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    const imported = failures(`
      import { recoverArgv } from "./navigation.js";
      const flags = { a: recoverArgv("wf", "prior") };
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "session", "recover", ...flags[key]]] });
    `);
    expect(imported.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(imported[0]?.reason).toMatch(/spread cannot be proven/);
  });


  test("reports an unprovable local fallback operand", () => {
    const findings = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...(localFlags() || [])]]'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/alternative cannot be proven/);
  });


  test("fails closed on a local mapper spread", () => {
    const report = (expression: string) => failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...["row"].map(${expression})]] });
    `);
    // see scripts/lint-refusal-quality.ts (local .map spread): no callback shape is proof.
    for (const expression of ['(flag) => call.workflowId ?? flag', '(flag) => flag === "<placeholder>" ? "--help" : flag']) {
      const findings = report(expression);
      expect({ expression, classification: findings.map(({ classification }) => classification) })
        .toEqual({ expression, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    }
    const unprovableReceiver = failures(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...rows.map((flag) => "--help")]] });
    `);
    expect(unprovableReceiver.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(unprovableReceiver[0]?.reason).toMatch(/spread cannot be proven/);
  });


  test("reports an unprovable helper return instead of an empty alternative list", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists callable branch): `?? []` must not
    // turn an unprovable mapper return into zero alternatives.
    for (const method of ["map", "flatMap"]) {
      const findings = failures(`
        const flags = () => ["--bogus"].${method}((flag) => flag);
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags()]] });
      `);
      expect({ method, classification: findings.map(({ classification }) => classification) })
        .toEqual({ method, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    }
  });


  test("checks the retry argv construction and reports a wrong flag", () => {
    // see packages/commands/src/families/plan.ts (retryOperationNext): the retry builder takes
    // no parameter and emits one literal argv per retryable verb.
    const source = (mutation: string) => `
      function retryOperationNext(): string[][] | undefined {
        const workflow = "<workflow-id>";
        const plan = "<plan-id>";
        switch (id) {
          case "plan.done.record":
            return [["mstar", "plan", "done", "--workflow", workflow, "--plan", plan, "--file", "<absolute-evidence.json>"${mutation}]];
          default:
            return undefined;
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: retryOperationNext() });
    `;
    expect(failures(source(""))).toEqual([]);
    const mutated = failures(source(', "--bogus"'));
    expect(mutated.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(mutated[0]?.reason).toMatch(/unsupported option --bogus/);
  });


  test("fails closed on a callable parameter spread", () => {
    // see scripts/lint-refusal-quality.ts (callEnv): no call-site argument is substituted,
    // so a parameter spread — mutated or read-only — is not the literal argv the callee emits.
    for (const body of ['extra.push("--bogus"); return [[...extra]];', 'return [[...extra]];']) {
      const findings = failures(`
        function next(extra: string[]): string[][] { ${body} }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: next(["--operation", "<id>"]) });
      `);
      expect({ body, classification: findings.map(({ classification }) => classification) })
        .toEqual({ body, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    }
  });


  test("fails closed on a sparse mapper receiver", () => {
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty): a hole is skipped by `map`, so
    // `length` does not prove an emitted entry.
    const sparse = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [,].map(() => ["mstar", "status", "validate"]) });
    `);
    expect(sparse.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(sparse[0]?.reason).toMatch(/nonempty output cannot be proven/);
    // A dense non-empty receiver still proves its entries.
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    const dense = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ["row"].map(() => ["mstar", "status", "validate"]) });
    `);
    expect(dense).toEqual([]);
  });


  test("does not infer a spread-only receiver is non-empty", () => {
    const findings = failures(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [...rows].map((row) => ["mstar", "status", "validate"]) });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/nonempty output cannot be proven/);
  });


  test("fails closed on an opaque union token list", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists): an opaque arm makes the whole
    // union unprovable; `[]` must never stand in for it and drop the literal prefix.
    const findings = failures(`
      import { a, b } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "bogus-verb", ...(a() ?? b())]] });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    // A proven conditional spread still passes.
    // see scripts/lint-refusal-quality.ts (tokenLists)
    const proven = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...(condition ? ["--help"] : [])]]'));
    expect(proven).toEqual([]);
  });


  test("grammar-checks a literal arm beside an opaque or local arm", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists conditional/?? arms): a provable
    // literal arm is kept and validated; each unprovable arm is a named defect.
    const conditionalImported = failures(`
      import { bindArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [condition ? ["mstar", "status", "validate", "--bogus"] : bindArgv("wf")] });
    `);
    expect(conditionalImported.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(conditionalImported[0]?.reason).toMatch(/unsupported option --bogus/);
    const nullishImported = failures(`
      import { importedNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [importedNext() ?? ["mstar", "status", "validate", "--bogus"]] });
    `);
    expect(nullishImported.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(nullishImported[0]?.reason).toMatch(/unsupported option --bogus/);
    const logicalImported = failures(`
      import { importedNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [importedNext() || ["mstar", "status", "validate", "--bogus"]] });
    `);
    expect(logicalImported.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(logicalImported[0]?.reason).toMatch(/unsupported option --bogus/);
    const conditionalLocal = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [condition ? ["mstar", "status", "validate"] : unknownArgv()] });
    `);
    expect(conditionalLocal.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(conditionalLocal[0]?.reason).toMatch(/alternative cannot be proven/);
    const importedBesideLocal = failures(`
      import { importedNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [importedNext() ?? unknownArgv()] });
    `);
    expect(importedBesideLocal.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(importedBesideLocal[0]?.reason).toMatch(/alternative cannot be proven/);
  });


  test("fails closed on a mixed imported/literal spread", () => {
    // see scripts/lint-refusal-quality.ts (opaqueArmPresent): a union carrying an opaque
    // arm is not enumerable even when the other arm is a proven (empty) literal.
    for (const expression of [
      "condition ? importedFlags() : []",
      "importedFlags() ?? []",
      "importedFlags() || []",
    ]) {
      const findings = failures(`
        import { importedFlags } from "./navigation.js";
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...(${expression})]] });
      `);
      expect({ expression, classification: findings.map(({ classification }) => classification) })
        .toEqual({ expression, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    }
    // A spread whose every arm is a proven literal still passes.
    // see scripts/lint-refusal-quality.ts (opaqueArmPresent)
    const proven = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...(condition ? [] : [])]]'));
    expect(proven).toEqual([]);
  });


  test("fails closed on an opaque helper-return spread", () => {
    // see scripts/lint-refusal-quality.ts (opaqueArmPresent): opacity propagates through a
    // local callable's return arms, so the spread cannot hide behind the helper's name.
    for (const body of [
      "condition ? importedFlags() : []",
      "importedFlags() ?? []",
      "importedFlags() || []",
    ]) {
      const findings = failures(`
        import { importedFlags } from "./navigation.js";
        const flags = () => ${body};
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags()]] });
      `);
      expect({ body, classification: findings.map(({ classification }) => classification) })
        .toEqual({ body, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    }
    // A literal-only helper keeps its proven arms.
    // see scripts/lint-refusal-quality.ts (opaqueArmPresent)
    const literal = failures(`
      const flags = () => condition ? ["--help"] : [];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags()]] });
    `);
    expect(literal).toEqual([]);
  });


  test("fails closed on a wholly opaque union entry", () => {
    // see scripts/lint-refusal-quality.ts (unionExpression): a union is not the direct
    // imported builder, so an entry with no provable arm is not skipped whole.
    for (const expression of [
      "condition ? importedA() : importedB()",
      "importedA() ?? importedB()",
      "importedA() || importedB()",
    ]) {
      const findings = failures(`
        import { importedA, importedB } from "./navigation.js";
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [${expression}] });
      `);
      expect({ expression, classification: findings.map(({ classification }) => classification) })
        .toEqual({ expression, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/entry cannot be proven to be an argv array/);
    }
    // A direct imported entry stays the sanctioned opaque boundary.
    // see scripts/lint-refusal-quality.ts (unionExpression)
    const direct = failures(`
      import { importedA } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [importedA()] });
    `);
    expect(direct).toEqual([]);
    // A mixed entry keeps its provable literal arm and checks it.
    // see scripts/lint-refusal-quality.ts (tokenLists conditional arm)
    const mixed = failures(`
      import { importedA } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [condition ? ["mstar", "status", "validate", "--bogus"] : importedA()] });
    `);
    expect(mixed.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(mixed[0]?.reason).toMatch(/unsupported option --bogus/);
    const mixedValid = failures(`
      import { importedA } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [condition ? ["mstar", "status", "validate"] : importedA()] });
    `);
    expect(mixedValid).toEqual([]);
  });


  test("reports an unprovable local spread token list", () => {
    const findings = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...localFlags()]]'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/spread cannot be proven/);
    // Imported opacity proves neither token count nor flags, so the spread fails closed.
    // see scripts/lint-refusal-quality.test.ts ("fails closed on an imported spread")
    const imported = failures(`
      import { recoverArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "session", "recover", ...recoverArgv("wf", "prior")]] });
    `);
    expect(imported.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(imported[0]?.reason).toMatch(/spread cannot be proven/);
  });


  test("accounts for receiver emptiness in a mapped continuation", () => {
    const empty = failures(envelope('recovery: "Run mstar status validate", next: [].map((row) => ["mstar", "status", "validate"])'));
    expect(empty.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(empty[0]?.reason).toMatch(/empty receiver/);
    const unproven = failures(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: rows.map((row) => ["mstar", "status", "validate"]) });
    `);
    expect(unproven.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(unproven[0]?.reason).toMatch(/nonempty output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty): a non-empty fallback does not
    // prove the selected arm holds a visited element, so an opaque arm still fails closed.
    const guarded = failures(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["<row>"] : rows).map((row) => ["mstar", "status", "validate"]) });
    `);
    expect(guarded.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(guarded[0]?.reason).toMatch(/nonempty output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    const nonEmpty = failures(envelope('recovery: "Run mstar status validate", next: ["row"].map((row) => ["mstar", "status", "validate"])'));
    expect(nonEmpty).toEqual([]);
  });


  test("fails closed on a guarded sparse receiver", () => {
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty): a length guard cannot prove the
    // selected arm holds a visited element, so only direct dense literal arms count.
    const sparse = failures(`
      const rows = [,];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["fallback"] : rows).map(() => ["mstar", "status", "validate"]) });
    `);
    expect(sparse.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(sparse[0]?.reason).toMatch(/nonempty output cannot be proven/);
    // `delete` leaves a hole behind an otherwise dense const initializer.
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    const deleted = failures(`
      const rows = ["a"];
      delete rows[0];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["fallback"] : rows).map(() => ["mstar", "status", "validate"]) });
    `);
    expect(deleted.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(deleted[0]?.reason).toMatch(/nonempty output cannot be proven/);
    // A property call named `filter` is not the built-in operation and may return holes.
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    const customFilter = failures(`
      const rows = source.filter((row: string) => row !== "");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["fallback"] : rows).map(() => ["mstar", "status", "validate"]) });
    `);
    expect(customFilter.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(customFilter[0]?.reason).toMatch(/nonempty output cannot be proven/);
    // Direct dense literal arms are the lawful control.
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    const dense = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (condition ? ["a"] : ["b"]).map(() => ["mstar", "status", "validate"]) });
    `);
    expect(dense).toEqual([]);
  });


  test("fails closed on a map it cannot prove", () => {
    // A named local callback's emitted argv is checked, not the receiver's shape.
    // see scripts/lint-refusal-quality.ts (literalMapperArgvs)
    const named = failures(`
      const replace = () => ["mstar", "status", "validate", "--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `);
    expect(named.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(named[0]?.reason).toMatch(/unsupported option --bogus/);
    const unproven = failures(`
      const transform = (argv: readonly string[]) => mergeFlags(argv);
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(transform) });
    `);
    expect(unproven.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(unproven[0]?.reason).toMatch(/mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (mapperFunction): a mutable or written binding
    // may run a value the proof never saw, so its initializer is not accepted.
    const mutable = failures(`
      let replace = () => ["mstar", "status", "validate"];
      replace = () => ["mstar", "status", "validate", "--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `);
    expect(mutable.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(mutable[0]?.reason).toMatch(/mapped output cannot be proven/);
    const captured = failures(`
      const replace = () => ["mstar", "status", "validate"];
      function hijack() { replace = () => ["mstar", "status", "validate", "--bogus"]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `);
    expect(captured.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(captured[0]?.reason).toMatch(/mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (mapperReturn): only one unconditional return proves the whole output.
    const incomplete = [
      'const replace = () => { return; };',
      'const replace = (argv: readonly string[]) => { if (condition) return ["mstar", "status", "validate"]; };',
      'const replace = (argv: readonly string[]) => { if (condition) return ["mstar", "status", "validate"]; return ["mstar", "status", "validate", "--bogus"]; };',
    ];
    for (const declaration of incomplete) {
      const findings = failures(`
        ${declaration}
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
      `);
      expect({ declaration, classification: findings.map(({ classification }) => classification) })
        .toEqual({ declaration, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/mapped output cannot be proven/);
    }
    // see scripts/lint-refusal-quality.ts (nextValue flatMap branch): flattening removes the argv layer.
    const flattened = failures(envelope('recovery: "Run mstar status validate", next: [1].flatMap(() => ["mstar", "status", "validate"])'));
    expect(flattened.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(flattened[0]?.reason).toMatch(/top-level flatMap/);
  });


  test("fails closed on a mutated continuation binding", () => {
    // see scripts/lint-refusal-quality.ts (literalMapperList): in-place mutation is invisible
    // to binding tracking, so a mapper returning an identifier is not inferred at all.
    const captured = failures(`
      const argv = ["mstar", "status", "validate"];
      const build = () => argv;
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `);
    expect(captured.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(captured[0]?.reason).toMatch(/mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (literalMapperList): conditional arms of direct literals stay proven.
    const conditional = failures(envelope('recovery: "Run mstar status validate", next: [1].map(() => condition ? ["mstar", "status", "validate"] : ["mstar", "status", "validate", "--help"])'));
    expect(conditional).toEqual([]);
    // see scripts/lint-refusal-quality.ts (tokenAlternatives): an initializer is not the value
    // a mutable binding holds when the mapped command runs.
    const reassigned = failures(`
      let emitted = ["mstar", "status", "validate"];
      const replace = () => emitted;
      emitted = ["mstar", "status", "validate", "--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `);
    expect(reassigned.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(reassigned[0]?.reason).toMatch(/mapped output cannot be proven/);
    const spread = failures(`
      let flags = ["--help"];
      flags = ["--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags]] });
    `);
    expect(spread.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(spread[0]?.reason).toMatch(/spread cannot be proven/);
  });


  test("fails closed on a local binding, push and alias", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives): a local array binding, a push
    // and an alias are control flow the proof does not follow.
    const direct = failures(`
      const argv = ["mstar", "status", "validate"];
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [argv] });
    `);
    expect(direct.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(direct[0]?.reason).toMatch(/entry cannot be proven/);
    // see scripts/lint-refusal-quality.ts (tokenAlternatives): an early-return push is
    // invisible to a control-flow-free proof.
    const earlyReturn = failures(`
      function build(flag: boolean) {
        const argv = ["mstar", "status", "validate"];
        if (flag) return argv;
        argv.push("--bogus");
        return argv;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build(flag)] });
    `);
    expect(earlyReturn.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(earlyReturn[0]?.reason).toMatch(/entry cannot be proven/);
    // see scripts/lint-refusal-quality.ts (tokenAlternatives): an assignment alias can
    // mutate the original after its declaration.
    const assignmentAlias = failures(`
      let alias: string[];
      const argv = ["mstar", "status", "validate"];
      alias = argv;
      alias.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [argv] });
    `);
    expect(assignmentAlias.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(assignmentAlias[0]?.reason).toMatch(/entry cannot be proven/);
    // see scripts/lint-refusal-quality.ts (tokenAlternatives): a parenthesized alias is
    // the same alias.
    const parenthesizedAlias = failures(`
      const argv = ["mstar", "status", "validate"];
      const alias = (argv);
      alias.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [argv] });
    `);
    expect(parenthesizedAlias.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(parenthesizedAlias[0]?.reason).toMatch(/entry cannot be proven/);
  });


  test("fails closed on an unresolved helper's emitted next", () => {
    // see scripts/lint-refusal-quality.ts (CONTINUATION_BUILDERS): an unknown callee's output is its own value,
    // so its array argument is never proven in place of the emitted continuation.
    const unknown = failures(`
      function render(transform: (argv: string[][]) => string[][]) {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: transform([["mstar", "status", "validate"]]) });
      }
    `);
    expect(unknown.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(unknown[0]?.reason).toMatch(/shape cannot be established/);
    const imported = failures(`
      import { transform } from "./x.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: transform([["mstar", "status", "validate"]]) });
    `);
    // see scripts/lint-refusal-quality.ts (opaqueProducer): a genuinely imported builder
    // leaf stays opaque to this single-file gate; its local output is not inspected.
    expect(imported).toEqual([]);
    // see packages/commands/src/families/navigation.ts (scopedNext, statusRead): a recognized builder
    // still forwards its emitted set; one with only identity arguments publishes its own argv.
    const builder = failures(`
      import { scopedNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext([["mstar", "status", "validate"]], scope) });
    `);
    expect(builder).toEqual([]);
    const fixed = failures(`
      import { statusRead } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: statusRead(scope, ["mstar", "status", "validate"]) });
    `);
    // A named root that does not resolve makes statusRead publish []; publishing that
    // list directly advertises an empty continuation.
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments, STATUS_READ_EMPTY)
    expect(fixed.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(fixed[0]?.reason).toMatch(/statusRead output can be empty/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments): the fallback is
    // required, so a call that names no resolved root cannot publish an empty list.
    const missingFallback = failures(`
      import { statusRead } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: statusRead(scope) });
    `);
    expect(missingFallback.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(missingFallback[0]?.reason).toMatch(/no fallback argument|shape cannot be established/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments): an omitted emitted
    // set that is a local argv binding must be reported, not silently skipped.
    const missing = failures(`
      import { scopedNext, statusRead } from "./navigation.js";
      const RETRY = [["mstar", "status", "validate"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(RETRY, scope) });
    `);
    expect(missing.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(missing[0]?.reason).toMatch(/no emitted-set argument|shape cannot be established/);
    const missingRead = failures(`
      import { statusRead } from "./navigation.js";
      const RETRY = [["mstar", "status", "validate"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [statusRead(scope, RETRY)] });
    `);
    expect(missingRead.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(missingRead[0]?.reason).toMatch(/no emitted-set argument|fallback is not one argv/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments): statusRead's fallback is one
    // argv, so a list of argv is the wrong nesting even as a direct literal.
    const nested = failures(`
      import { statusRead } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: statusRead(scope, [["mstar", "status", "validate"]]) });
    `);
    expect(nested.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(nested[0]?.reason).toMatch(/fallback is not one argv/);
  });


  test("fails closed on a reassigned helper", () => {
    // see scripts/lint-refusal-quality.ts (callableFor): a mutable binding can reach a
    // different arrow than its declaration, so its returns are not the emitted argv.
    const findings = failures(`
      let build = () => [["mstar", "status", "validate"]];
      build = () => [["mstar", "status", "validate", "--bogus"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/shape cannot be established/);
    // An immutable helper is still its literal arms.
    // see scripts/lint-refusal-quality.ts (callableFor)
    const fixed = failures(`
      const build = () => [["mstar", "status", "validate"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(fixed).toEqual([]);
  });


  test("fails closed on a reassigned function declaration", () => {
    // see scripts/lint-refusal-quality.ts (recordBindingWrite): a function declaration is a
    // binding form too, so an assignment to its name replaces the callee the use site reaches.
    const findings = failures(`
      function build() { return [["mstar", "status", "validate"]]; }
      build = () => [["mstar", "status", "validate", "--bogus"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/shape cannot be established/);
    // A nearer block binding owns the write; the outer function declaration is unchanged.
    // see scripts/lint-refusal-quality.ts (recordBindingWrite)
    const shadowed = failures(`
      function build() { return [["mstar", "status", "validate"]]; }
      { let build: () => string[][]; build = () => [["mstar", "status", "validate", "--bogus"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(shadowed).toEqual([]);
  });


  test("validates the proven statusRead fallback and nested builder alternatives", () => {
    // see scripts/lint-refusal-quality.ts (singleArgvPosition): a proven fallback argv
    // enters the entries so its flags are validated.
    const bogus = failures(`
      import { statusRead } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: statusRead(scope, ["mstar", "status", "validate", "--bogus"]) });
    `);
    expect(bogus.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(bogus[0]?.reason).toMatch(/unsupported option --bogus/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments): a conditional
    // emitted set is validated per alternative; a local unknown arm fails closed while
    // a known literal arm stays proven.
    const mixedUnknown = failures(`
      import { scopedNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(condition ? [["mstar", "status", "validate"]] : unknownArgv(), scope) });
    `);
    expect(mixedUnknown.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(mixedUnknown[0]?.reason).toMatch(/shape cannot be established/);
    const mixedImported = failures(`
      import { scopedNext, recoverArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(condition ? [["mstar", "status", "validate"]] : [["mstar", "session", "recover", ...recoverArgv("wf", "prior")]], scope) });
    `);
    expect(mixedImported.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(mixedImported[0]?.reason).toMatch(/spread cannot be proven/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments): the exact prior
    // counterexample — an imported alternative beside an unknown local name — fails
    // closed for the `?:` and `??` forms, while two imported alternatives stay opaque.
    const conditionalUnknown = failures(`
      import { scopedNext, importedNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(condition ? importedNext() : unknownNext, scope) });
    `);
    expect(conditionalUnknown.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(conditionalUnknown[0]?.reason).toMatch(/shape cannot be established/);
    const nullishUnknown = failures(`
      import { scopedNext, importedNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(importedNext() ?? unknownNext, scope) });
    `);
    expect(nullishUnknown.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(nullishUnknown[0]?.reason).toMatch(/shape cannot be established/);
    const importedAlternatives = failures(`
      import { scopedNext, importedNext, importedOtherNext } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(condition ? importedNext() : importedOtherNext(), scope) });
    `);
    expect(importedAlternatives).toEqual([]);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments): a nested recognized
    // builder is validated recursively, including its fallback flags.
    const nestedBogus = failures(`
      import { scopedNext, statusRead } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(statusRead(scope, ["mstar", "status", "validate", "--bogus"]), scope) });
    `);
    expect(nestedBogus.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(nestedBogus[0]?.reason).toMatch(/unsupported option --bogus/);
    const nestedValid = failures(`
      import { scopedNext, statusRead } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(statusRead(scope, ["mstar", "plan", "status", "--workflow", "wf"]), scope) });
    `);
    // A nested statusRead is still possibly empty: an empty emitted set maps to an empty
    // continuation. Only the caller's length guard eliminates that arm.
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments, STATUS_READ_EMPTY)
    expect(nestedValid.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(nestedValid[0]?.reason).toMatch(/statusRead output can be empty/);
  });


  test("fails closed on an identifier token that is not a string constant", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives identifier arm): a const
    // string is its fixed token; a parameter or local value could carry a flag.
    const literal = failures(`
      const flag = "--bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", flag]] });
    `);
    expect(literal.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(literal[0]?.reason).toMatch(/unsupported option --bogus/);
    const mutable = failures(`
      let flag = "--bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", flag]] });
    `);
    expect(mutable.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(mutable[0]?.reason).toMatch(/token alternative may be absent/);
    // A caller-provided token can be `--bogus` in a command/flag position, so it is not proven.
    // see scripts/lint-refusal-quality.ts (tokenAlternatives identifier arm)
    const runtime = failures(`
      function build(flag: string) { return [["mstar", "status", "validate", flag]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build("--help") });
    `);
    expect(runtime.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(runtime[0]?.reason).toMatch(/token alternative may be absent/);
    // The same value in an operand slot is a runtime value, not a possible flag.
    // see scripts/lint-refusal-quality.ts (tokenAlternatives identifier arm)
    const operand = failures(`
      function build(workflow: string) { return [["mstar", "plan", "status", "--workflow", workflow]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build("wf") });
    `);
    expect(operand).toEqual([]);
  });


  test("fails closed on a nested argv array", () => {
    // see scripts/lint-refusal-quality.ts (argvAlternatives): one token position cannot
    // hold another argv list, so a list-returning builder at an entry position is unproven.
    const nested = failures(`
      function build() { return [["mstar", "status", "validate", "--bogus"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
    `);
    expect(nested.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(nested[0]?.reason).toMatch(/nested argv array/);
    const flat = failures(`
      function build() { return ["mstar", "status", "validate"]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
    `);
    expect(flat).toEqual([]);
  });


  test("fails closed on a template interpolation", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives template arm): a template's
    // identifier spelling is not its runtime value, so a command or flag position is unproven.
    const unsafe = failures(`
      const help = "--bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", \`--\${help}\`]] });
    `);
    expect(unsafe.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(unsafe[0]?.reason).toMatch(/token alternative may be absent/);
    // An allowed recovery-text name is still not a runtime token: the emitted flag is
    // whatever the value holds, not the identifier's spelling.
    // see scripts/lint-refusal-quality.ts (tokenAlternatives template arm)
    const allowedName = failures(`
      const workflow = "bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", \`--\${workflow}\`]] });
    `);
    expect(allowedName.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(allowedName[0]?.reason).toMatch(/token alternative may be absent/);
    // In an operand slot the same interpolation is a value placeholder, not a token.
    // see scripts/lint-refusal-quality.ts (tokenAlternatives template arm)
    const operand = failures(`
      const root = "/tmp/x";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "plan", "status", "--workflow", \`\${root}\`]] });
    `);
    expect(operand).toEqual([]);
  });


  test("fails closed on a helper that can return without argv", () => {
    // see scripts/lint-refusal-quality.ts (collectReturns): a fallthrough or bare return is
    // preserved as an unprovable arm, not dropped, at an entry position.
    for (const declaration of [
      'function build() { if (condition) return ["mstar", "status", "validate"]; }',
      'function build() { if (condition) return ["mstar", "status", "validate"]; return; }',
    ]) {
      const findings = failures(`
        ${declaration}
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
      `);
      expect({ declaration, classification: findings.map(({ classification }) => classification) })
        .toEqual({ declaration, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/entry may be absent/);
    }
    // see scripts/lint-refusal-quality.ts (collectReturns): a whole next may still be
    // absent on the same arms.
    const whole = failures(`
      function build() { if (condition) return [["mstar", "status", "validate"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(whole).toEqual([]);
  });


  test("fails closed on an unprovable conditional token arm", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives conditional arm): an
    // unprovable token arm is a defect, never a `<value>` placeholder, and a proven
    // sibling arm does not hide it.
    const local = failures(`
      let flag: string | undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", condition ? "--help" : flag]] });
    `);
    expect(local.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(local[0]?.reason).toMatch(/token alternative may be absent/);
    const fallback = failures(`
      let flag: string | undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", flag ?? "--help"]] });
    `);
    expect(fallback.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(fallback[0]?.reason).toMatch(/token alternative may be absent/);
  });


  test("fails closed on an unknown mapper token", () => {
    // see scripts/lint-refusal-quality.ts (mapperElementUnprovable): any expression rooted
    // in the callback parameter could emit an option, so it is unprovable.
    for (const element of ["flag", "row.flag", 'row["flag"]', "row.getFlag()"]) {
      const source = element === "flag"
        ? `next: ['--bogus'].map(flag => ['mstar', 'session', 'run', '--workflow', 'wf', '--role', 'coordinator', flag])`
        : `next: ['--bogus'].map(row => ['mstar', 'session', 'run', '--workflow', 'wf', '--role', 'coordinator', ${element}])`;
      const findings = failures(`
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", ${source} });
      `);
      expect({ element, classification: findings.map(({ classification }) => classification) })
        .toEqual({ element, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/mapped output cannot be proven/);
    }
    // see scripts/lint-refusal-quality.ts (bindingNames): every name a destructured
    // parameter binds is a callback root, and a wrapper chain still reaches it.
    for (const [label, callback] of [
      ["destructured", "({item}) =>"],
      ["destructured-wrapped", "({item}) =>"],
      ["as-chain", "(row) =>"],
      ["parenthesized", "(row) =>"],
    ] as const) {
      const element = label.startsWith("destructured") ? "(item as Row).flag" : label === "as-chain" ? "(row as Row).flag" : "((row).flag)";
      const findings = failures(`
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ['--bogus'].map(${callback} ['mstar', 'session', 'run', '--workflow', 'wf', '--role', 'coordinator', ${element}]) });
      `);
      expect({ label, classification: findings.map(({ classification }) => classification) })
        .toEqual({ label, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/mapped output cannot be proven/);
    }
    // see scripts/lint-refusal-quality.ts (rootIdentifier): captured data is not
    // callback-rooted, so its value stays an operand.
    const captured = failures(`
      const findings = ["a"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map((_, index) => ["mstar", "plan", "issue-close", "--issue", findings[index]]) });
    `);
    expect(captured).toEqual([]);
    const literal = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ["row"].map(() => ["mstar", "status", "validate"]) });
    `);
    expect(literal).toEqual([]);
  });


  test("does not validate an opaque mapper receiver as next[]", () => {
    // see scripts/lint-refusal-quality.ts (nextValue .map branch): an all-opaque mapped
    // argv is one opaque value; its receiver is a collection, never a continuation.
    const findings = failures(`
      import { scopedArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ["row"].map(() => scopedArgv(["mstar", "status", "validate"])) });
    `);
    expect(findings).toEqual([]);
    const mixed = failures(`
      import { scopedArgv } from "./navigation.js";
      const argv = ["mstar", "status", "validate"];
      const build = () => condition ? scopedArgv(argv) : argv;
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `);
    expect(mixed.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(mixed[0]?.reason).toMatch(/mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (receiverEmptiness): the opaque mapper output
    // still requires a non-empty receiver; an empty list emits `next: []`.
    for (const [label, receiver] of [["literal-empty", "[]"], ["unprovable", "rows"], ["imported", "loadRows()"]] as const) {
      const empty = failures(`
        import { bindArgv, loadRows } from "./navigation.js";
        let rows: string[] = ["a"];
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ${receiver}.map(() => bindArgv("wf")) });
      `);
      expect({ label, classification: empty.map(({ classification }) => classification) })
        .toEqual({ label, classification: ["unreachable-recovery"] });
      expect(empty[0]?.reason).toMatch(label === "literal-empty" ? /empty receiver/ : /nonempty output cannot be proven/);
    }
    // see scripts/lint-refusal-quality.ts (receiverEmptiness): a literal mapper over an
    // imported receiver is held to the same cardinality requirement.
    const importedLiteral = failures(`
      import { loadRows } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: loadRows().map(() => ["mstar", "status", "validate"]) });
    `);
    expect(importedLiteral.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(importedLiteral[0]?.reason).toMatch(/nonempty output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty): an opaque callback over a
    // provably non-empty receiver stays accepted.
    const nonEmpty = failures(`
      import { bindArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ["row"].map(() => bindArgv("wf")) });
    `);
    expect(nonEmpty).toEqual([]);
  });


  test("does not treat a read-only receiver method as a write", () => {
    // see scripts/lint-refusal-quality.ts (collectWrittenDeclarations): only a real
    // assignment-like write invalidates a proven value.
    const findings = failures(`
      function recovery(): string {
        let text = "Run mstar status validate.";
        if (text.startsWith("Run")) return text;
        return text;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: recovery() });
    `);
    expect(findings).toEqual([]);
  });


  test("fails closed on a nullish argv entry arm", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists nullish arm): an explicit nullish
    // return publishes no entry at an entry position; only a whole next may stay absent.
    for (const arm of ["undefined", "null"]) {
      const findings = failures(`
        function build() { if (condition) return ["mstar", "status", "validate"]; return ${arm}; }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
      `);
      expect({ arm, classification: findings.map(({ classification }) => classification) })
        .toEqual({ arm, classification: ["unreachable-recovery"] });
      expect(findings[0]?.reason).toMatch(/entry may be absent/);
    }
    const whole = failures(`
      function build() { if (condition) return [["mstar", "status", "validate"]]; return undefined; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(whole).toEqual([]);
  });


  test("fails closed on a mapper that shadows an imported builder", () => {
    // see scripts/lint-refusal-quality.ts (locallyBound): a local binding with an imported
    // name is local, so its emitted output must be proved rather than inherited opaque.
    const findings = failures(`
      import { scopedArgv } from "./navigation.js";
      const scopedArgv = (argv: readonly string[]) => argv.map((flag) => flag);
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map((argv) => scopedArgv(argv)) });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/mapped output cannot be proven/);
  });


  test("fails closed on a mixed opaque mapper arm", () => {
    // see scripts/lint-refusal-quality.ts (opaqueMapperOutput): one imported arm must not
    // stand for the whole mapper when another arm is a local value it never saw.
    const findings = failures(`
      import { scopedArgv } from "./navigation.js";
      const argv = ["mstar", "status", "validate"];
      const build = () => condition ? scopedArgv(argv) : argv;
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (opaqueMapperOutput): every arm opaque still keeps the receiver proof.
    const opaque = failures(`
      import { scopedArgv } from "./navigation.js";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(() => condition ? scopedArgv(["mstar", "status", "validate"]) : scopedArgv(["mstar", "status", "validate", "--help"])) });
    `);
    expect(opaque).toEqual([]);
  });


  test("fails closed on an opacity-proving table value", () => {
    // see scripts/lint-refusal-quality.ts (opaqueMapperOutput): a property-mediated return is
    // not a direct imported call, so a mixed table value is never dereferenced.
    const findings = failures(`
      import { scopedArgv } from "./navigation.js";
      const argv = ["mstar", "status", "validate"];
      const table = { value: condition ? scopedArgv(argv) : argv };
      argv.push("--bogus");
      const build = () => table.value;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/mapped output cannot be proven/);
  });


  test("fails closed on a parameter shadowing an imported builder", () => {
    // see scripts/lint-refusal-quality.ts (locallyBound): a parameter is a local binding, so
    // a call through it is not the imported builder and its output must be proved.
    const findings = failures(`
      import { scopedArgv } from "./navigation.js";
      function render(scopedArgv: (argv: readonly string[]) => string[]) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(() => scopedArgv(["mstar", "status", "validate"])) });
      }
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/mapped output cannot be proven/);
  });


  test("fails closed on a spread mapper array", () => {
    // see scripts/lint-refusal-quality.ts (literalMapperList): a spread or bound element is
    // not a literal token, so in-place mutation cannot hide behind an initializer.
    const spread = failures(`
      const argv = ["mstar", "status", "validate"];
      const build = () => [...argv];
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `);
    expect(spread.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(spread[0]?.reason).toMatch(/mapped output cannot be proven/);
    const bound = failures(`
      const flag = "--bogus";
      const build = () => ["mstar", "status", "validate", flag];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(build) });
    `);
    expect(bound.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(bound[0]?.reason).toMatch(/mapped output cannot be proven|unsupported option --bogus/);
    // see scripts/lint-refusal-quality.ts (literalMapperList): literal elements stay proven.
    const literal = failures(envelope('recovery: "Run mstar status validate", next: [1].map(() => ["mstar", "status", "validate"])'));
    expect(literal).toEqual([]);
  });


  test("bounds an oversized next[] expansion before allocating it", () => {
    // see scripts/lint-refusal-quality.ts (argvAlternatives canExpand): 2^5 fits the budget, 2^6 does not.
    const continuation = (count: number) => envelope(`recovery: "Run mstar status validate", next: [["mstar", "session", "run", "--workflow", "wf", "--role", "coordinator", "--"${Array.from({ length: count }, (_, index) => `, condition ? "${index}a" : "${index}b"`).join("")}]]`);
    expect(failures(continuation(5))).toEqual([]);
    const over = failures(continuation(6));
    expect(over.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(over[0]?.reason).toMatch(/expands beyond 32 alternatives/);
  });


  test("rejects an empty next arm beside a valid one", () => {
    const findings = failures(envelope('recovery: "Run mstar status validate", next: condition ? [] : [["mstar", "status", "validate"]]'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/empty array/);
  });


  test("rejects an unknown flag in a next argv entry beside a valid recovery", () => {
    const findings = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "plan", "status", "--workflow", "wf", "--bogus"]]'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/unsupported option --bogus/);
  });


  test("checks a next argv value that is a prose connector without truncating it", () => {
    // see scripts/lint-refusal-quality.ts (argvFailure): rejoining prose would stop at `for` and hide --bogus.
    const findings = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "findings-cleanup", "for", "--bogus"]]'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/unsupported option --bogus/);
  });


  test("accepts a valid recovery and a valid next argv entry", () => {
    expect(failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]]'))).toEqual([]);
  });


});
