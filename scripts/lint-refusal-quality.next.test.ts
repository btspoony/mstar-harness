import { describe, expect, test } from "bun:test";
import { scanSource, type RefusalFinding } from "./lint-refusal-quality";

const COMMANDS = "packages/commands/src/fixture.ts";

describe("next[] prover", () => {
  const envelope = (fields: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", ${fields} });`;
  const failures = (source: string) => scanSource(source, COMMANDS);
  const classes = (findings: readonly RefusalFinding[]) => findings.map(({ classification }) => classification);
  const classesOf = (source: string) => classes(failures(source));
  const nextEnvelope = (next: string) => envelope(`recovery: "Run mstar status validate", next: ${next}`);
  const expectClean = (source: string) => expect(failures(source)).toEqual([]);
  const expectUnreachable = (source: string, reason: RegExp, label?: string) => {
    const findings = failures(source);
    expect(classes(findings), label).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(reason);
    return findings;
  };
  const expectNextUnreachable = (next: string, reason: RegExp, label?: string) => expectUnreachable(nextEnvelope(next), reason, label);
  const nextWith = (imports: string, next: string) => `
    ${imports}
    refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ${next} });
  `;

  test("accepts an empty spread arm beside a literal entry", () => {
    // see scripts/lint-refusal-quality.ts (nextValue array branch)
    expectClean(nextEnvelope('[...(condition ? [["mstar", "status", "validate"]] : []), ["mstar", "status", "validate"]]'));
    expectNextUnreachable('[...(condition ? [["mstar", "status", "validate"]] : [])]', /output can be empty/);
    // see scripts/lint-refusal-quality.ts (directNonEmptyList)
    expectUnreachable(nextWith('import { statusRead } from "./navigation.js";', '[...statusRead(scope, ["mstar", "status", "validate"])]'), /output can be empty/);
  });

  test("accepts an immutable whole-next call binding", () => {
    // see scripts/lint-refusal-quality.ts (nextValue identifier arm)
    expectClean(`
      import { statusRead } from "./navigation.js";
      function build(scope: never): string[][] | undefined {
        const read = statusRead(scope, ["mstar", "status", "validate"]);
        return read.length === 0 ? undefined : read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
    `);
    // see scripts/lint-refusal-quality.ts (nextValue identifier arm)
    expect(classesOf(`
      function build(): string[][] {
        const read = [["mstar", "status", "validate"]];
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `)).toEqual(["unreachable-recovery"]);
    for (const [label, body] of [
      ["push", 'read.push(["mstar", "status", "validate", "--bogus"]);'],
      ["alias", 'const alias = read; alias.push(["mstar", "status", "validate", "--bogus"]);'],
      ["delete", 'delete read[0];'],
    ] as const) {
      // see scripts/lint-refusal-quality.ts (bindingContentsUnchanged)
      const mutated = failures(`
        import { statusRead } from "./navigation.js";
        function build(scope: never): string[][] {
          const read = statusRead(scope, ["mstar", "status", "validate"]);
          ${body}
          return read;
        }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
      `);
      expect(classes(mutated), label).toEqual(["unreachable-recovery"]);
    }
    // see scripts/lint-refusal-quality.ts (bindingContentsUnchanged)
    expectUnreachable(`
      import { statusRead } from "./navigation.js";
      function build(scope: never): string[][] {
        const read = statusRead(scope, ["mstar", "status", "validate"]);
        function leak() { return read; }
        leak().push(["mstar", "status", "validate", "--bogus"]);
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
    `, /shape cannot be established/);
    // see scripts/lint-refusal-quality.ts (bindingContentsUnchanged)
    expectUnreachable(`
      import { statusRead } from "./navigation.js";
      function build(scope: never): string[][] {
        function leak() { return read; }
        const read = statusRead(scope, ["mstar", "status", "validate"]);
        leak().push(["mstar", "status", "validate", "--bogus"]);
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build(scope) });
    `, /shape cannot be established/);
    // see scripts/lint-refusal-quality.ts (nextValue identifier arm)
    expectUnreachable(`
      function localRead(): string[][] { return [["mstar", "status", "validate"]]; }
      function build(): string[][] {
        const read = localRead();
        return read;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `, /shape cannot be established/);
  });

  test("rejects an emitted next array that advertises nothing", () => {
    for (const [next, reason] of [
      ["[]", /empty array/],
      ["[[]]", /empty argv/],
      ['[[""]]', /empty command token/],
    ] as const) {
      expectNextUnreachable(next, reason);
    }
  });

  test("checks every alternative of a conditional next token", () => {
    expectNextUnreachable('[["mstar", "status", "validate", condition ? "--help" : "--bogus"]]', /unsupported option --bogus/);
    expectClean(nextEnvelope('[["mstar", "status", "validate", condition ? "--help" : "--help"]]'));
  });

  test("checks a next array returned by a same-file helper", () => {
    expectUnreachable(`
      function continuation(flag: boolean): string[][] {
        return flag ? [["mstar", "status", "validate"]] : [["mstar", "status", "validate", "--bogus"]];
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: continuation(flag) });
    `, /unsupported option --bogus/);
    expectClean(`
      function continuation(): string[][] { return [["mstar", "status", "validate"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: continuation() });
    `);
  });

  test("fails closed on a local array binding", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives)
    expectUnreachable(`
      const RETRY = [["mstar", "status", "validate"], ["mstar", "plan", "status", "--workflow", "wf"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: RETRY });
    `, /shape cannot be established/);
    expectClean(nextEnvelope('[["mstar", "status", "validate"], ["mstar", "plan", "status", "--workflow", "wf"]]'));
  });

  test("fails closed when a next shape cannot be established", () => {
    expectNextUnreachable("[buildArgv()]", /entry cannot be proven/);
    expectNextUnreachable("runtimeContinuation", /shape cannot be established/);
    // see scripts/lint-refusal-quality.ts (opaqueProducer)
    expectClean(nextWith('import { bindArgv } from "./navigation.js";', '[bindArgv("wf")]'));
    expectClean(nextWith('import { bindArgv } from "./navigation.js";', "bindArgv"));
    expect(classesOf(`
      import { bindArgv } from "./navigation.js";
      function build(bindArgv: string[][]) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: bindArgv });
      }
    `)).toEqual(["unreachable-recovery"]);
  });

  test("keeps the proven arm and reports an unprovable local alternative", () => {
    expectNextUnreachable('[condition ? ["mstar", "status", "validate"] : localArgv()]', /alternative cannot be proven/);
    expectClean(nextWith('import { bindArgv } from "./navigation.js";', '[condition ? ["mstar", "status", "validate"] : bindArgv("wf")]'));
  });

  test("fails closed on a local table lookup", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives)
    for (const source of [
      `
        const flags: Record<string, string[]> = { a: ["--help"], b: localFlags() };
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags[key]]] });
      `,
      nextWith('import { recoverArgv } from "./navigation.js";\n      const flags = { a: recoverArgv("wf", "prior") };', '[["mstar", "session", "recover", ...flags[key]]]'),
    ]) {
      expectUnreachable(source, /spread cannot be proven/);
    }
  });

  test("reports an unprovable local fallback operand", () => {
    expectNextUnreachable('[["mstar", "status", "validate", ...(localFlags() || [])]]', /alternative cannot be proven/);
  });

  test("fails closed on a local mapper spread", () => {
    const report = (expression: string) => nextEnvelope(`[["mstar", "status", "validate", ...["row"].map(${expression})]]`);
    // see scripts/lint-refusal-quality.ts (local .map spread)
    for (const expression of ['(flag) => call.workflowId ?? flag', '(flag) => flag === "<placeholder>" ? "--help" : flag']) {
      expectUnreachable(report(expression), /spread cannot be proven/, expression);
    }
    expectUnreachable(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...rows.map((flag) => "--help")]] });
    `, /spread cannot be proven/);
  });

  test("reports an unprovable helper return instead of an empty alternative list", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists callable branch)
    for (const method of ["map", "flatMap"]) {
      expectUnreachable(`
        const flags = () => ["--bogus"].${method}((flag) => flag);
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags()]] });
      `, /spread cannot be proven/, method);
    }
  });

  test("checks the retry argv construction and reports a wrong flag", () => {
    // see packages/commands/src/families/plan.ts (retryOperationNext)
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
    expectClean(source(""));
    expectUnreachable(source(', "--bogus"'), /unsupported option --bogus/);
  });

  test("fails closed on a callable parameter spread", () => {
    // see scripts/lint-refusal-quality.ts (callEnv)
    for (const body of ['extra.push("--bogus"); return [[...extra]];', 'return [[...extra]];']) {
      expectUnreachable(`
        function next(extra: string[]): string[][] { ${body} }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: next(["--operation", "<id>"]) });
      `, /spread cannot be proven/, body);
    }
  });

  test("fails closed on a sparse mapper receiver", () => {
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    expectNextUnreachable('[,].map(() => ["mstar", "status", "validate"])', /nonempty output cannot be proven/);
    expectClean(nextEnvelope('["row"].map(() => ["mstar", "status", "validate"])'));
  });

  test("does not infer a spread-only receiver is non-empty", () => {
    expectUnreachable(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [...rows].map((row) => ["mstar", "status", "validate"]) });
    `, /nonempty output cannot be proven/);
  });

  test("fails closed on an opaque union token list", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists)
    expectUnreachable(nextWith('import { a, b } from "./navigation.js";', '[["mstar", "status", "bogus-verb", ...(a() ?? b())]]'), /spread cannot be proven/);
    expectClean(nextEnvelope('[["mstar", "status", "validate", ...(condition ? ["--help"] : [])]]'));
  });

  test("grammar-checks a literal arm beside an opaque or local arm", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists conditional/?? arms)
    const cases: Array<[string, RegExp]> = [
      [nextWith('import { bindArgv } from "./navigation.js";', '[condition ? ["mstar", "status", "validate", "--bogus"] : bindArgv("wf")]'), /unsupported option --bogus/],
      [nextWith('import { importedNext } from "./navigation.js";', '[importedNext() ?? ["mstar", "status", "validate", "--bogus"]]'), /unsupported option --bogus/],
      [nextWith('import { importedNext } from "./navigation.js";', '[importedNext() || ["mstar", "status", "validate", "--bogus"]]'), /unsupported option --bogus/],
      [nextEnvelope('[condition ? ["mstar", "status", "validate"] : unknownArgv()]'), /alternative cannot be proven/],
      [nextWith('import { importedNext } from "./navigation.js";', "[importedNext() ?? unknownArgv()]"), /alternative cannot be proven/],
    ];
    for (const [source, reason] of cases) expectUnreachable(source, reason);
  });

  test("fails closed on a mixed imported/literal spread", () => {
    // see scripts/lint-refusal-quality.ts (opaqueArmPresent)
    for (const expression of [
      "condition ? importedFlags() : []",
      "importedFlags() ?? []",
      "importedFlags() || []",
    ]) {
      expectUnreachable(nextWith('import { importedFlags } from "./navigation.js";', `[["mstar", "status", "validate", ...(${expression})]]`), /spread cannot be proven/, expression);
    }
    expectClean(nextEnvelope('[["mstar", "status", "validate", ...(condition ? [] : [])]]'));
  });

  test("fails closed on an opaque helper-return spread", () => {
    // see scripts/lint-refusal-quality.ts (opaqueArmPresent)
    for (const body of [
      "condition ? importedFlags() : []",
      "importedFlags() ?? []",
      "importedFlags() || []",
    ]) {
      expectUnreachable(nextWith('import { importedFlags } from "./navigation.js";\n      const flags = () => ' + body + ";", '[["mstar", "status", "validate", ...flags()]]'), /spread cannot be proven/, body);
    }
    expectClean(nextWith('const flags = () => condition ? ["--help"] : [];', '[["mstar", "status", "validate", ...flags()]]'));
  });

  test("fails closed on a wholly opaque union entry", () => {
    // see scripts/lint-refusal-quality.ts (unionExpression)
    for (const expression of [
      "condition ? importedA() : importedB()",
      "importedA() ?? importedB()",
      "importedA() || importedB()",
    ]) {
      expectUnreachable(nextWith('import { importedA, importedB } from "./navigation.js";', `[${expression}]`), /entry cannot be proven to be an argv array/, expression);
    }
    expectClean(nextWith('import { importedA } from "./navigation.js";', "[importedA()]"));
    // see scripts/lint-refusal-quality.ts (tokenLists conditional arm)
    expectUnreachable(nextWith('import { importedA } from "./navigation.js";', '[condition ? ["mstar", "status", "validate", "--bogus"] : importedA()]'), /unsupported option --bogus/);
    expectClean(nextWith('import { importedA } from "./navigation.js";', '[condition ? ["mstar", "status", "validate"] : importedA()]'));
  });

  test("reports an unprovable local spread token list", () => {
    expectNextUnreachable('[["mstar", "status", "validate", ...localFlags()]]', /spread cannot be proven/);
    // see scripts/lint-refusal-quality.test.ts ("fails closed on an imported spread")
    expectUnreachable(nextWith('import { recoverArgv } from "./navigation.js";', '[["mstar", "session", "recover", ...recoverArgv("wf", "prior")]]'), /spread cannot be proven/);
  });

  test("accounts for receiver emptiness in a mapped continuation", () => {
    expectNextUnreachable('[].map((row) => ["mstar", "status", "validate"])', /empty receiver/);
    expectUnreachable(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: rows.map((row) => ["mstar", "status", "validate"]) });
    `, /nonempty output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    expectUnreachable(`
      const rows = loadRows();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["<row>"] : rows).map((row) => ["mstar", "status", "validate"]) });
    `, /nonempty output cannot be proven/);
    expectClean(nextEnvelope('["row"].map((row) => ["mstar", "status", "validate"])'));
  });

  test("fails closed on a guarded sparse receiver", () => {
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    for (const source of [
      `
        const rows = [,];
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["fallback"] : rows).map(() => ["mstar", "status", "validate"]) });
      `,
      `
        const rows = ["a"];
        delete rows[0];
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["fallback"] : rows).map(() => ["mstar", "status", "validate"]) });
      `,
      `
        const rows = source.filter((row: string) => row !== "");
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: (rows.length === 0 ? ["fallback"] : rows).map(() => ["mstar", "status", "validate"]) });
      `,
    ]) {
      expectUnreachable(source, /nonempty output cannot be proven/);
    }
    expectClean(nextEnvelope('(condition ? ["a"] : ["b"]).map(() => ["mstar", "status", "validate"])'));
  });

  test("fails closed on a map it cannot prove", () => {
    // see scripts/lint-refusal-quality.ts (literalMapperArgvs)
    expectUnreachable(`
      const replace = () => ["mstar", "status", "validate", "--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `, /unsupported option --bogus/);
    expectUnreachable(`
      const transform = (argv: readonly string[]) => mergeFlags(argv);
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(transform) });
    `, /mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (mapperFunction)
    expectUnreachable(`
      let replace = () => ["mstar", "status", "validate"];
      replace = () => ["mstar", "status", "validate", "--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `, /mapped output cannot be proven/);
    expectUnreachable(`
      const replace = () => ["mstar", "status", "validate"];
      function hijack() { replace = () => ["mstar", "status", "validate", "--bogus"]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `, /mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (mapperReturn)
    for (const declaration of [
      'const replace = () => { return; };',
      'const replace = (argv: readonly string[]) => { if (condition) return ["mstar", "status", "validate"]; };',
      'const replace = (argv: readonly string[]) => { if (condition) return ["mstar", "status", "validate"]; return ["mstar", "status", "validate", "--bogus"]; };',
    ]) {
      expectUnreachable(`
        ${declaration}
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
      `, /mapped output cannot be proven/, declaration);
    }
    // see scripts/lint-refusal-quality.ts (nextValue flatMap branch)
    expectNextUnreachable('[1].flatMap(() => ["mstar", "status", "validate"])', /top-level flatMap/);
  });

  test("fails closed on a mutated continuation binding", () => {
    // see scripts/lint-refusal-quality.ts (literalMapperList)
    expectUnreachable(`
      const argv = ["mstar", "status", "validate"];
      const build = () => argv;
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `, /mapped output cannot be proven/);
    expectClean(nextEnvelope('[1].map(() => condition ? ["mstar", "status", "validate"] : ["mstar", "status", "validate", "--help"])'));
    // see scripts/lint-refusal-quality.ts (tokenAlternatives)
    expectUnreachable(`
      let emitted = ["mstar", "status", "validate"];
      const replace = () => emitted;
      emitted = ["mstar", "status", "validate", "--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(replace) });
    `, /mapped output cannot be proven/);
    expectUnreachable(`
      let flags = ["--help"];
      flags = ["--bogus"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate", ...flags]] });
    `, /spread cannot be proven/);
  });

  test("fails closed on a local binding, push and alias", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives)
    for (const source of [
      `
        const argv = ["mstar", "status", "validate"];
        argv.push("--bogus");
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [argv] });
      `,
      `
        function build(flag: boolean) {
          const argv = ["mstar", "status", "validate"];
          if (flag) return argv;
          argv.push("--bogus");
          return argv;
        }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build(flag)] });
      `,
      `
        let alias: string[];
        const argv = ["mstar", "status", "validate"];
        alias = argv;
        alias.push("--bogus");
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [argv] });
      `,
      `
        const argv = ["mstar", "status", "validate"];
        const alias = (argv);
        alias.push("--bogus");
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [argv] });
      `,
    ]) {
      expectUnreachable(source, /entry cannot be proven/);
    }
  });

  test("fails closed on an unresolved helper's emitted next", () => {
    // see scripts/lint-refusal-quality.ts (CONTINUATION_BUILDERS)
    expectUnreachable(`
      function render(transform: (argv: string[][]) => string[][]) {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: transform([["mstar", "status", "validate"]]) });
      }
    `, /shape cannot be established/);
    // see scripts/lint-refusal-quality.ts (opaqueProducer)
    expectClean(nextWith('import { transform } from "./x.js";', 'transform([["mstar", "status", "validate"]])'));
    // see packages/commands/src/families/navigation.ts (scopedNext, statusRead)
    expectClean(nextWith('import { scopedNext } from "./navigation.js";', 'scopedNext([["mstar", "status", "validate"]], scope)'));
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments, STATUS_READ_EMPTY)
    expectUnreachable(nextWith('import { statusRead } from "./navigation.js";', 'statusRead(scope, ["mstar", "status", "validate"])'), /statusRead output can be empty/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments)
    expectUnreachable(nextWith('import { statusRead } from "./navigation.js";', "statusRead(scope)"), /no fallback argument|shape cannot be established/);
    expectUnreachable(nextWith('import { scopedNext, statusRead } from "./navigation.js";\n      const RETRY = [["mstar", "status", "validate"]];', "scopedNext(RETRY, scope)"), /no emitted-set argument|shape cannot be established/);
    expectUnreachable(nextWith('import { statusRead } from "./navigation.js";\n      const RETRY = [["mstar", "status", "validate"]];', "[statusRead(scope, RETRY)]"), /no emitted-set argument|fallback is not one argv/);
    expectUnreachable(nextWith('import { statusRead } from "./navigation.js";', 'statusRead(scope, [["mstar", "status", "validate"]])'), /fallback is not one argv/);
  });

  test("fails closed on a reassigned helper", () => {
    // see scripts/lint-refusal-quality.ts (callableFor)
    expectUnreachable(`
      let build = () => [["mstar", "status", "validate"]];
      build = () => [["mstar", "status", "validate", "--bogus"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `, /shape cannot be established/);
    expectClean(`
      const build = () => [["mstar", "status", "validate"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
  });

  test("fails closed on a reassigned function declaration", () => {
    // see scripts/lint-refusal-quality.ts (recordBindingWrite)
    expectUnreachable(`
      function build() { return [["mstar", "status", "validate"]]; }
      build = () => [["mstar", "status", "validate", "--bogus"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `, /shape cannot be established/);
    expectClean(`
      function build() { return [["mstar", "status", "validate"]]; }
      { let build: () => string[][]; build = () => [["mstar", "status", "validate", "--bogus"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
  });

  test("validates the proven statusRead fallback and nested builder alternatives", () => {
    // see scripts/lint-refusal-quality.ts (singleArgvPosition)
    expectUnreachable(nextWith('import { statusRead } from "./navigation.js";', 'statusRead(scope, ["mstar", "status", "validate", "--bogus"])'), /unsupported option --bogus/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments)
    expectUnreachable(nextWith('import { scopedNext } from "./navigation.js";', 'scopedNext(condition ? [["mstar", "status", "validate"]] : unknownArgv(), scope)'), /shape cannot be established/);
    expectUnreachable(nextWith('import { scopedNext, recoverArgv } from "./navigation.js";', 'scopedNext(condition ? [["mstar", "status", "validate"]] : [["mstar", "session", "recover", ...recoverArgv("wf", "prior")]], scope)'), /spread cannot be proven/);
    expectUnreachable(nextWith('import { scopedNext, importedNext } from "./navigation.js";', "scopedNext(condition ? importedNext() : unknownNext, scope)"), /shape cannot be established/);
    expectUnreachable(nextWith('import { scopedNext, importedNext } from "./navigation.js";', "scopedNext(importedNext() ?? unknownNext, scope)"), /shape cannot be established/);
    expectClean(nextWith('import { scopedNext, importedNext, importedOtherNext } from "./navigation.js";', "scopedNext(condition ? importedNext() : importedOtherNext(), scope)"));
    expectUnreachable(nextWith('import { scopedNext, statusRead } from "./navigation.js";', 'scopedNext(statusRead(scope, ["mstar", "status", "validate", "--bogus"]), scope)'), /unsupported option --bogus/);
    // see scripts/lint-refusal-quality.ts (validateBuilderArguments, STATUS_READ_EMPTY)
    expectUnreachable(nextWith('import { scopedNext, statusRead } from "./navigation.js";', 'scopedNext(statusRead(scope, ["mstar", "plan", "status", "--workflow", "wf"]), scope)'), /statusRead output can be empty/);
  });

  test("fails closed on an identifier token that is not a string constant", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives identifier arm)
    expectUnreachable(nextWith('const flag = "--bogus";', '[["mstar", "status", "validate", flag]]'), /unsupported option --bogus/);
    expectUnreachable(nextWith('let flag = "--bogus";', '[["mstar", "status", "validate", flag]]'), /token alternative may be absent/);
    expectUnreachable(`
      function build(flag: string) { return [["mstar", "status", "validate", flag]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build("--help") });
    `, /token alternative may be absent/);
    expectClean(`
      function build(workflow: string) { return [["mstar", "plan", "status", "--workflow", workflow]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build("wf") });
    `);
  });

  test("fails closed on a nested argv array", () => {
    // see scripts/lint-refusal-quality.ts (argvAlternatives)
    expectUnreachable(`
      function build() { return [["mstar", "status", "validate", "--bogus"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
    `, /nested argv array/);
    expectClean(`
      function build() { return ["mstar", "status", "validate"]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
    `);
  });

  test("fails closed on a template interpolation", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives template arm)
    expectUnreachable(nextWith('const help = "--bogus";', '[["mstar", "status", "validate", `--${help}`]]'), /token alternative may be absent/);
    expectUnreachable(nextWith('const workflow = "bogus";', '[["mstar", "status", "validate", `--${workflow}`]]'), /token alternative may be absent/);
    expectClean(nextWith('const root = "/tmp/x";', '[["mstar", "plan", "status", "--workflow", `${root}`]]'));
  });

  test("fails closed on a helper that can return without argv", () => {
    // see scripts/lint-refusal-quality.ts (collectReturns)
    for (const declaration of [
      'function build() { if (condition) return ["mstar", "status", "validate"]; }',
      'function build() { if (condition) return ["mstar", "status", "validate"]; return; }',
    ]) {
      expectUnreachable(`
        ${declaration}
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
      `, /entry may be absent/, declaration);
    }
    expectClean(`
      function build() { if (condition) return [["mstar", "status", "validate"]]; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
  });

  test("fails closed on an unprovable conditional token arm", () => {
    // see scripts/lint-refusal-quality.ts (tokenAlternatives conditional arm)
    expectUnreachable(nextWith("let flag: string | undefined;", '[["mstar", "status", "validate", condition ? "--help" : flag]]'), /token alternative may be absent/);
    expectUnreachable(nextWith("let flag: string | undefined;", '[["mstar", "status", "validate", flag ?? "--help"]]'), /token alternative may be absent/);
  });

  test("fails closed on an unknown mapper token", () => {
    // see scripts/lint-refusal-quality.ts (mapperElementUnprovable)
    for (const element of ["flag", "row.flag", 'row["flag"]', "row.getFlag()"]) {
      const source = element === "flag"
        ? "next: ['--bogus'].map(flag => ['mstar', 'session', 'run', '--workflow', 'wf', '--role', 'coordinator', flag])"
        : `next: ['--bogus'].map(row => ['mstar', 'session', 'run', '--workflow', 'wf', '--role', 'coordinator', ${element}])`;
      expectUnreachable(`refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", ${source} });`, /mapped output cannot be proven/, element);
    }
    // see scripts/lint-refusal-quality.ts (bindingNames)
    for (const [label, callback] of [
      ["destructured", "({item}) =>"],
      ["destructured-wrapped", "({item}) =>"],
      ["as-chain", "(row) =>"],
      ["parenthesized", "(row) =>"],
    ] as const) {
      const element = label.startsWith("destructured") ? "(item as Row).flag" : label === "as-chain" ? "(row as Row).flag" : "((row).flag)";
      expectUnreachable(nextEnvelope(`['--bogus'].map(${callback} ['mstar', 'session', 'run', '--workflow', 'wf', '--role', 'coordinator', ${element}])`), /mapped output cannot be proven/, label);
    }
    // see scripts/lint-refusal-quality.ts (rootIdentifier)
    expectClean(`
      const findings = ["a"];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map((_, index) => ["mstar", "plan", "issue-close", "--issue", findings[index]]) });
    `);
    expectClean(nextEnvelope('["row"].map(() => ["mstar", "status", "validate"])'));
  });

  test("does not validate an opaque mapper receiver as next[]", () => {
    // see scripts/lint-refusal-quality.ts (nextValue .map branch)
    expectClean(nextWith('import { scopedArgv } from "./navigation.js";', '["row"].map(() => scopedArgv(["mstar", "status", "validate"]))'));
    expectUnreachable(`
      import { scopedArgv } from "./navigation.js";
      const argv = ["mstar", "status", "validate"];
      const build = () => condition ? scopedArgv(argv) : argv;
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `, /mapped output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (receiverEmptiness)
    for (const [label, receiver] of [["literal-empty", "[]"], ["unprovable", "rows"], ["imported", "loadRows()"]] as const) {
      expectUnreachable(`
        import { bindArgv, loadRows } from "./navigation.js";
        let rows: string[] = ["a"];
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: ${receiver}.map(() => bindArgv("wf")) });
      `, label === "literal-empty" ? /empty receiver/ : /nonempty output cannot be proven/, label);
    }
    expectUnreachable(nextWith('import { loadRows } from "./navigation.js";', 'loadRows().map(() => ["mstar", "status", "validate"])'), /nonempty output cannot be proven/);
    // see scripts/lint-refusal-quality.ts (receiverNonEmpty)
    expectClean(nextWith('import { bindArgv } from "./navigation.js";', '["row"].map(() => bindArgv("wf"))'));
  });

  test("does not treat a read-only receiver method as a write", () => {
    // see scripts/lint-refusal-quality.ts (collectWrittenDeclarations)
    expectClean(`
      function recovery(): string {
        let text = "Run mstar status validate.";
        if (text.startsWith("Run")) return text;
        return text;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: recovery() });
    `);
  });

  test("fails closed on a nullish argv entry arm", () => {
    // see scripts/lint-refusal-quality.ts (tokenLists nullish arm)
    for (const arm of ["undefined", "null"]) {
      expectUnreachable(`
        function build() { if (condition) return ["mstar", "status", "validate"]; return ${arm}; }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build()] });
      `, /entry may be absent/, arm);
    }
    expectClean(`
      function build() { if (condition) return [["mstar", "status", "validate"]]; return undefined; }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
  });

  test("fails closed on a mapper that shadows an imported builder", () => {
    // see scripts/lint-refusal-quality.ts (locallyBound)
    expectUnreachable(nextWith('import { scopedArgv } from "./navigation.js";\n      const scopedArgv = (argv: readonly string[]) => argv.map((flag) => flag);', '[["mstar", "status", "validate"]].map((argv) => scopedArgv(argv))'), /mapped output cannot be proven/);
  });

  test("fails closed on a mixed opaque mapper arm", () => {
    // see scripts/lint-refusal-quality.ts (opaqueMapperOutput)
    expectUnreachable(`
      import { scopedArgv } from "./navigation.js";
      const argv = ["mstar", "status", "validate"];
      const build = () => condition ? scopedArgv(argv) : argv;
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `, /mapped output cannot be proven/);
    expectClean(nextWith('import { scopedArgv } from "./navigation.js";', '[["mstar", "status", "validate"]].map(() => condition ? scopedArgv(["mstar", "status", "validate"]) : scopedArgv(["mstar", "status", "validate", "--help"]))'));
  });

  test("fails closed on an opacity-proving table value", () => {
    // see scripts/lint-refusal-quality.ts (opaqueMapperOutput)
    expectUnreachable(`
      import { scopedArgv } from "./navigation.js";
      const argv = ["mstar", "status", "validate"];
      const table = { value: condition ? scopedArgv(argv) : argv };
      argv.push("--bogus");
      const build = () => table.value;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `, /mapped output cannot be proven/);
  });

  test("fails closed on a parameter shadowing an imported builder", () => {
    // see scripts/lint-refusal-quality.ts (locallyBound)
    expectUnreachable(`
      import { scopedArgv } from "./navigation.js";
      function render(scopedArgv: (argv: readonly string[]) => string[]) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(() => scopedArgv(["mstar", "status", "validate"])) });
      }
    `, /mapped output cannot be proven/);
  });

  test("fails closed on a spread mapper array", () => {
    // see scripts/lint-refusal-quality.ts (literalMapperList)
    expectUnreachable(`
      const argv = ["mstar", "status", "validate"];
      const build = () => [...argv];
      argv.push("--bogus");
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [1].map(build) });
    `, /mapped output cannot be proven/);
    expectUnreachable(`
      const flag = "--bogus";
      const build = () => ["mstar", "status", "validate", flag];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"]].map(build) });
    `, /mapped output cannot be proven|unsupported option --bogus/);
    expectClean(nextEnvelope('[1].map(() => ["mstar", "status", "validate"])'));
  });

  test("bounds an oversized next[] expansion before allocating it", () => {
    // see scripts/lint-refusal-quality.ts (argvAlternatives canExpand)
    const continuation = (count: number) => envelope(`recovery: "Run mstar status validate", next: [["mstar", "session", "run", "--workflow", "wf", "--"${Array.from({ length: count }, (_, index) => `, condition ? "${index}a" : "${index}b"`).join("")}]]`);
    expectClean(continuation(5));
    expectUnreachable(continuation(6), /expands beyond 32 alternatives/);
  });

  test("rejects an empty next arm beside a valid one", () => {
    expectNextUnreachable('condition ? [] : [["mstar", "status", "validate"]]', /empty array/);
  });

  test("rejects an unknown flag in a next argv entry beside a valid recovery", () => {
    expectNextUnreachable('[["mstar", "plan", "status", "--workflow", "wf", "--bogus"]]', /unsupported option --bogus/);
  });

  test("checks a next argv value that is a prose connector without truncating it", () => {
    // see scripts/lint-refusal-quality.ts (argvFailure)
    expectNextUnreachable('[["mstar", "plan", "findings-cleanup", "for", "--bogus"]]', /unsupported option --bogus/);
  });

  test("accepts a valid recovery and a valid next argv entry", () => {
    expectClean(nextEnvelope('[["mstar", "status", "validate"]]'));
  });
});
