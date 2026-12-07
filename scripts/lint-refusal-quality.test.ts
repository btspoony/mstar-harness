import { applyAllowlist, argvFailure, countViolations, exitCodeFor, extractCliGrammar, formatStaleAllowlist, normalizeSnippet, parseAllowlist, recoveryFailure, scanSource, signatureFor, validateAllowlistEntries, type CliGrammar } from "./lint-refusal-quality";

describe("recovery executability", () => {
  const grammar: CliGrammar = {
    verbs: new Set(["plan bind", "status findings-cleanup"]),
    flagsByVerb: new Map([
      ["plan bind", new Set(["--force", "--workflow"])],
      ["status findings-cleanup", new Set<string>()],
    ]),
    positionalsByVerb: new Map([["status findings-cleanup", [{ key: "planId", required: true, variadic: false }]]]),
    optionsByVerb: new Map([
      ["plan bind", [
        { flags: ["--force"], required: false, takesValue: false },
        { flags: ["--workflow"], required: false, takesValue: true },
      ]],
      ["status findings-cleanup", []],
    ]),
    booleanFlagsByVerb: new Map([["plan bind", new Set(["--force"])]]),
  };

  test("reports an unknown flag", () => {
    expect(recoveryFailure("Run mstar plan bind --bogus --workflow plan-1", grammar)).toMatch(/unsupported option --bogus/);
  });

  test("counts a required variadic positional as a required argument", () => {
    const surface = extractCliGrammar();
    expect(recoveryFailure("Run mstar session run --workflow wf --role coordinator", surface)).toMatch(/missing a required positional argument/);
    expect(recoveryFailure("Run mstar session run --workflow wf --role coordinator -- <argv>", surface)).toBeUndefined();
  });

  test("`--` terminates the argv: it is not an operand and its tokens are never parent options", () => {
    const surface = extractCliGrammar();
    // see scripts/lint-refusal-quality.ts (commandFailure): the terminator satisfies nothing, so the required variadic positional stays missing.
    expect(recoveryFailure("Run mstar session run --workflow wf --role coordinator --", surface)).toMatch(/missing a required positional argument/);
    expect(argvFailure(["mstar", "session", "run", "--workflow", "wf", "--role", "coordinator", "--"], surface)).toMatch(/missing a required positional argument/);
    // see scripts/lint-refusal-quality.ts (commandFailure): after the terminator an option-looking token is an operand value.
    expect(argvFailure(["mstar", "session", "run", "--workflow", "wf", "--role", "coordinator", "--", "--bogus"], surface)).toBeUndefined();
    expect(recoveryFailure("Run mstar session run --workflow wf --role coordinator -- --bogus", surface)).toBeUndefined();
  });

  test("`--` is never an option value: the option is left without one", () => {
    const surface = extractCliGrammar();
    // see scripts/lint-refusal-quality.ts (commandFailure): a terminator directly after a
    // value-taking option still terminates the argv, so the option is missing its value rather
    // than swallowing `--`.
    expect(recoveryFailure("Run mstar plan bind --workflow --", grammar)).toMatch(/option value for --workflow/);
    expect(argvFailure(["mstar", "plan", "bind", "--workflow", "--"], grammar)).toMatch(/option value for --workflow/);
    expect(recoveryFailure("Run mstar session run --role coordinator --workflow --", surface)).toMatch(/option value for --workflow/);
  });

  test("reports a missing required positional argument", () => {
    expect(recoveryFailure("Run mstar status findings-cleanup", grammar)).toMatch(/missing a required positional argument/);
  });

  test("rejects a value supplied to a boolean flag", () => {
    for (const recovery of [
      "Run mstar plan bind --force true --workflow plan-1",
      "Run mstar plan bind --force=true --workflow plan-1",
      "Run mstar plan bind --force= --workflow plan-1",
    ]) {
      expect(recoveryFailure(recovery, grammar)).toMatch(/boolean flag --force/);
    }
  });

  test("accepts the boolean flag spelled without a value", () => {
    expect(recoveryFailure("Run mstar plan bind --force --workflow plan-1", grammar)).toBeUndefined();
  });

  test("does not read a command's own trailing action-word verb as a second command's lead-in", () => {
    const recoverGrammar: CliGrammar = {
      ...grammar,
      verbs: new Set([...grammar.verbs, "session recover"]),
      flagsByVerb: new Map([...grammar.flagsByVerb, ["session recover", new Set(["--workflow", "--reason", "--operation"])]]),
      optionsByVerb: new Map([...grammar.optionsByVerb, ["session recover", [
        { flags: ["--workflow"], required: true, takesValue: true },
        { flags: ["--reason"], required: true, takesValue: true },
        { flags: ["--operation"], required: true, takesValue: true },
      ]]]),
    };
    expect(recoveryFailure("Run mstar session recover --workflow <workflow-id> --reason <text> --operation <id>, then bind.", recoverGrammar)).toBeUndefined();
  });

  test("does not end a candidate at the dot inside a path value", () => {
    const surface = extractCliGrammar();
    expect(recoveryFailure("Run mstar plan complete --workflow wf --plan p --file /tmp/evidence.json --bogus", surface)).toMatch(/unsupported option --bogus/);
    expect(recoveryFailure("Run mstar plan complete --workflow wf --plan p --file /tmp/evidence.json", surface)).toBeUndefined();
  });
});

describe("recovery executability at the repository gate", () => {
  const envelope = (fields: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", ${fields} });`;
  const failures = (source: string) => scanSource(source, "packages/commands/src/fixture.ts");

  test("rejects an unknown flag in envelope recovery text", () => {
    const findings = failures(envelope('recovery: "Run mstar status validate --bogus"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/unsupported option --bogus/);
  });

  test("rejects a value supplied to a boolean flag in envelope recovery text", () => {
    const findings = failures(envelope('recovery: "Run mstar issue add --discard true --file <capture.json> --actor project-manager"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/boolean flag --discard/);
  });

  test("rejects every malformed arm of a helper-produced recovery command", () => {
    // see scripts/lint-refusal-quality.ts (stringHelperReturns): every return is an alternative, so each arm is validated.
    const source = `
      function repair(state: string): string {
        if (state === "read") return "Run mstar status validate.";
        return "Run mstar issue add --discard true --file <capture.json> --actor project-manager";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `;
    const findings = failures(source);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/boolean flag --discard/);
    const unknown = failures(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status validate.";
        return "Run mstar status validate --bogus";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
    expect(unknown.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(unknown[0]?.reason).toMatch(/unsupported option --bogus/);
  });

  test("fails closed on a string helper that can return without a value", () => {
    // see scripts/lint-refusal-quality.ts (stringHelperReturns): a bare return or a body
    // that can fall out publishes no recovery text, so the literal arm alone cannot prove it.
    const bare = failures(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status validate.";
        return;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
    expect(bare.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    const fallthrough = failures(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status validate.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
    expect(fallthrough.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    // A closed if/else still returns on every path.
    // see scripts/lint-refusal-quality.ts (stringHelperReturns)
    const closed = failures(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status validate.";
        return "Run mstar issue add --discard --actor project-manager.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
    expect(closed).toEqual([]);
  });

  test("fails closed on a bare return in finally", () => {
    // see scripts/lint-refusal-quality.ts (reachesValueLessReturn): a finally that reaches
    // `return;` overrides the try arm with `undefined`, so the literal arm is not proven.
    for (const finallyBody of ["return;", "{ return; }", "if (condition) { return; }"]) {
      const findings = failures(`
        function repair(state: string): string {
          try { return "Run mstar status validate."; } finally { ${finallyBody} }
        }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
      `);
      expect({ finallyBody, classification: findings.map(({ classification }) => classification) })
        .toEqual({ finallyBody, classification: ["missing-recovery"] });
    }
    // A finally without a bare return keeps the try arm.
    // see scripts/lint-refusal-quality.ts (reachesValueLessReturn)
    const cleanup = failures(`
      function repair(state: string): string {
        try { return "Run mstar status validate."; } finally { cleanup(); }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
    expect(cleanup).toEqual([]);
  });

  test("accepts a helper whose every recovery arm names an executable command", () => {
    const findings = failures(`
      function repair(state: string): string {
        return state === "read" ? "Run mstar status validate." : "Run mstar issue add --discard --actor project-manager.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
    expect(findings).toEqual([]);
  });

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

  test("rejects a malformed empty-suffix concatenation arm", () => {
    // see scripts/lint-refusal-quality.ts (RECOVERY_EMPTY): the empty suffix is a real
    // command (`--workflow` with no value), not an unreachable representative.
    const findings = failures(envelope('recovery: "Run mstar plan bind --workflow" + (condition ? "" : " wf")'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/option value for --workflow/);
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
      const RETRY = [["mstar", "status", "validate"], ["mstar", "plan", "show", "--workflow", "wf"]];
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: RETRY });
    `);
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/shape cannot be established/);
    const literal = failures(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "status", "validate"], ["mstar", "plan", "show", "--workflow", "wf"]] });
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
  });

  test("rejects a malformed empty/nullish concatenation arm", () => {
    // see scripts/lint-refusal-quality.ts (coalescing texts): `??` keeps an empty left operand while the sibling outcome is nullish.
    const findings = failures(envelope('recovery: "Run mstar plan bind --workflow" + ((condition ? "" : undefined) ?? " wf")'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/option value for --workflow/);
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
          case "plan.complete":
            return [["mstar", "plan", "complete", "--workflow", workflow, "--plan", plan, "--file", "<absolute-evidence.json>"${mutation}]];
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
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: scopedNext(statusRead(scope, ["mstar", "plan", "show", "--workflow", "wf"]), scope) });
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
      function build(workflow: string) { return [["mstar", "plan", "show", "--workflow", workflow]]; }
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
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [["mstar", "plan", "show", "--workflow", \`\${root}\`]] });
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

  test("accounts for switch fallthrough and try/finally", () => {
    // see scripts/lint-refusal-quality.ts (clauseReturnsValue): a grouped case inherits the
    // next clause's return; a try/finally without a catch keeps its try arm's value.
    const grouped = failures(`
      function retry(kind: string) {
        switch (kind) {
          case "a":
          case "b":
            return [["mstar", "plan", "show", "--workflow", "wf"]];
          default:
            return [["mstar", "plan", "show", "--workflow", "wf"]];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: retry("a") });
    `);
    expect(grouped).toEqual([]);
    const tryFinally = failures(`
      function build() { try { return [["mstar", "status", "validate"]]; } finally { cleanup(); } }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: build() });
    `);
    expect(tryFinally).toEqual([]);
    const breaking = failures(`
      function build(kind: string) {
        switch (kind) {
          case "a": return ["mstar", "status", "validate"];
          default: break;
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build("a")] });
    `);
    expect(breaking.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(breaking[0]?.reason).toMatch(/entry may be absent/);
    // see scripts/lint-refusal-quality.ts (containsBreakOrContinue): a reachable break
    // before a later return leaves the clause possibly value-less.
    const conditionalBreak = failures(`
      function build(kind: string) {
        switch (kind) {
          case "a":
            if (kind === "a") break;
            return ["mstar", "status", "validate"];
          default: return ["mstar", "status", "validate"];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build("a")] });
    `);
    expect(conditionalBreak.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(conditionalBreak[0]?.reason).toMatch(/entry may be absent/);
    // see scripts/lint-refusal-quality.ts (containsBreakOrContinue): a `continue` inside a
    // nested loop targets that loop, not the switch clause, so the clause still returns.
    const nestedLoopContinue = failures(`
      function build(kind: string) {
        switch (kind) {
          case "a":
            for (const step of ["a", "b"]) if (step === "a") continue;
            return ["mstar", "status", "validate"];
          default: return ["mstar", "status", "validate"];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build("a")] });
    `);
    expect(nestedLoopContinue).toEqual([]);
    // see scripts/lint-refusal-quality.ts (containsBreakOrContinue): a `break` inside a
    // nested loop targets that loop, so the clause keeps its later return.
    const nestedLoopBreak = failures(`
      function build(kind: string) {
        switch (kind) {
          case "a":
            for (const step of ["a", "b"]) if (step === "a") break;
            return ["mstar", "status", "validate"];
          default: return ["mstar", "status", "validate"];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build("a")] });
    `);
    expect(nestedLoopBreak).toEqual([]);
    // see scripts/lint-refusal-quality.ts (containsBreakOrContinue): a `break` inside a
    // nested switch targets that switch, so the clause keeps its later return.
    const nestedSwitchBreak = failures(`
      function build(kind: string) {
        switch (kind) {
          case "a":
            switch (kind) { case "a": break; default: break; }
            return ["mstar", "status", "validate"];
          default: return ["mstar", "status", "validate"];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build("a")] });
    `);
    expect(nestedSwitchBreak).toEqual([]);
    // see scripts/lint-refusal-quality.ts (containsBreakOrContinue): the same clause
    // without any nested jump stays value-returning, so the cases above are sensitive to
    // target tracking rather than to the loop's presence.
    const noContinue = failures(`
      function build(kind: string) {
        switch (kind) {
          case "a":
            for (const step of ["a", "b"]) if (step === "a") log(step);
            return ["mstar", "status", "validate"];
          default: return ["mstar", "status", "validate"];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status validate", next: [build("a")] });
    `);
    expect(noContinue).toEqual([]);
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

  test("bounds an oversized recovery-text expansion", () => {
    // see scripts/lint-refusal-quality.ts (concatenation texts): 2^5 arms are proven, 2^6 fail closed.
    const prefix = (count: number) => Array.from({ length: count }, () => '(condition ? "Run " : "Run ") + ').join("");
    expect(failures(envelope(`recovery: ${prefix(5)}"mstar status validate"`))).toEqual([]);
    const over = failures(envelope(`recovery: ${prefix(6)}"mstar status validate"`));
    expect(over.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("rejects an empty next arm beside a valid one", () => {
    const findings = failures(envelope('recovery: "Run mstar status validate", next: condition ? [] : [["mstar", "status", "validate"]]'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/empty array/);
  });


  test("rejects a recovery missing a required positional argument", () => {
    const findings = failures(envelope('recovery: "Run mstar status findings-cleanup"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/missing a required positional argument/);
  });

  test("rejects a required option left without a value by the `--` terminator", () => {
    // see scripts/lint-refusal-quality.ts (ARGV_CLASS): a terminator is never an option value,
    // so this recovery is as unexecutable as a missing positional and must reach this gate.
    const findings = failures(envelope('recovery: "Run mstar plan bind --workflow --"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/option value for --workflow/);
  });

  test("rejects an empty attached value on a boolean flag", () => {
    const findings = failures(envelope('recovery: "Run mstar issue add --discard= --file <capture.json> --actor project-manager"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/boolean flag --discard/);
  });

  test("rejects an unknown flag after a dotted path value", () => {
    const findings = failures(envelope('recovery: "Run mstar plan complete --workflow wf --plan p --file /tmp/evidence.json --bogus"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/unsupported option --bogus/);
  });

  test("rejects an unknown flag in a next argv entry beside a valid recovery", () => {
    const findings = failures(envelope('recovery: "Run mstar status validate", next: [["mstar", "plan", "show", "--workflow", "wf", "--bogus"]]'));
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

describe("refusal quality scanner", () => {
  test("finds missing cause codes without enforcing recovery reachability", () => {
    const source = `
      refusalEnvelope({ command: "x", status: "refused", exitCode: 1, message: "Cannot continue",
        recovery: "Run mstar execution restore-preview --path <path>" });
      refusalEnvelope({ command: "x", status: "refused", code: "MISSING_STATE", exitCode: 1,
        message: "Cannot continue", recovery: "Run mstar workflow --resume" });
    `;
    const findings = scanSource(source, "packages/engine/src/fixture.ts");
    expect(findings.map((finding) => finding.classification)).toEqual(["missing-cause-code"]);
  });

  test("accepts a refusal envelope with a supported recovery", () => {
    const source = `refusalEnvelope({ command: "x", status: "refused", code: "MISSING_STATE", exitCode: 1, message: "Cannot continue", recovery: "Run mstar workflow --resume" });`;
    expect(scanSource(source, "packages/engine/src/fixture.ts")).toEqual([]);
  });

  test("ignores internal validators and flags an optional recovery branch", () => {
    const source = `
      const code = "problem.missing";
      const recovery = "Run mstar workflow --resume";
      throw invalidInput("sessionId must be a string");
      out.push(violation(CODE_SCHEMA, "record must be an object"));
      throw new Error("internal invariant failed");
      refusalEnvelope({ command: "x", status: "refused", code, exitCode: 1, message: "Failure",
        ...(recovery === undefined ? {} : { recovery }) });
    `;
    expect(scanSource(source, "packages/engine/src/fixture.ts").map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("one allowlist signature suppresses repeated identical occurrences", () => {
    const snippet = `refusalEnvelope({ code: "x.bad" })`;
    const findings = [1, 8].map((line) => ({
      file: "packages/commands/src/fixture.ts", line, column: 1, classification: "missing-recovery" as const,
      reason: "missing recovery", snippet,
    }));
    const allowlist = [{
      signature: signatureFor("missing-recovery", "packages/commands/src/fixture.ts", snippet),
      justification: "Tracked structured refusal cleanup.", trackingIssue: "SYNTH-REFUSAL-COHORT", expectedCount: 2,
    }];
    const result = applyAllowlist(findings, allowlist, "/repo");
    expect(result.findings.map((finding) => finding.classification)).toEqual(["allowlisted", "allowlisted"]);
    expect(result.used).toHaveLength(1);
    expect(countViolations(result.findings)).toBe(0);
    expect(exitCodeFor(result.findings, result.stale)).toBe(0);
  });

  test("marks an under-filled expectedCount as stale and keeps the lint failing", () => {
    const snippet = `refusalEnvelope({ code: "x.bad" })`;
    const finding = {
      file: "packages/commands/src/fixture.ts", line: 1, column: 1, classification: "missing-recovery" as const,
      reason: "missing recovery", snippet,
    };
    const signature = signatureFor("missing-recovery", finding.file, snippet);
    const result = applyAllowlist([finding], [{
      signature, justification: "Tracked structured refusal cleanup.", trackingIssue: "SYNTH-REFUSAL-COHORT", expectedCount: 3,
    }], "/repo");
    expect(result.stale.map(({ entry }) => entry.signature)).toEqual([signature]);
    expect(exitCodeFor(result.findings, result.stale)).toBe(1);
  });

  test("an unallowlisted finding keeps the lint failing beside a matched signature", () => {
    const findings = [
      { file: "scripts/a.ts", line: 1, column: 1, classification: "missing-recovery" as const, reason: "x", snippet: "same()" },
      { file: "scripts/a.ts", line: 2, column: 1, classification: "missing-recovery" as const, reason: "x", snippet: "same()" },
      { file: "scripts/a.ts", line: 3, column: 1, classification: "missing-cause-code" as const, reason: "y", snippet: "other()" },
    ];
    const allowlist = [{
      signature: signatureFor("missing-recovery", "scripts/a.ts", "same()"),
      justification: "Tracked issue.", trackingIssue: "SYNTH-REACHABILITY-COHORT", expectedCount: 1,
    }];
    const result = applyAllowlist(findings, allowlist, "/repo");
    expect(countViolations(result.findings)).toBe(2);
    expect(exitCodeFor(result.findings, result.stale)).toBe(1);
  });

  test("rejects malformed allowlist entries and duplicate signatures", () => {
    expect(() => parseAllowlist(JSON.stringify([{ signature: "bad", justification: "reason", trackingIssue: "SYNTH-REFUSAL-COHORT" }]))).toThrow(/signature/i);
    expect(() => parseAllowlist(JSON.stringify([{ signature: "missing-recovery:scripts/a.ts:123456789abc", justification: " ", trackingIssue: "SYNTH-REFUSAL-COHORT" }]))).toThrow(/justification/i);
    const entry = {
      signature: "missing-recovery:scripts/a.ts:123456789abc",
      justification: "Tracked issue.", trackingIssue: "SYNTH-REFUSAL-COHORT",
    };
    expect(() => parseAllowlist(JSON.stringify([entry, entry]))).toThrow(/duplicate/i);
  });

  test("normalizes snippet whitespace for stable allowlist signatures", () => {
    expect(normalizeSnippet("  foo(  bar );  ")).toBe("foo( bar );");
    expect(signatureFor("missing-cause-code", "scripts/file.ts", "foo(  bar );"))
      .toBe(signatureFor("missing-cause-code", "scripts/file.ts", " foo( bar ); "));
  });

  test("requires nonempty cause and recovery strings", () => {
    const findings = scanSource(`
      refusalEnvelope({ code: "", status: "refused", recovery: "Run mstar status validate" });
      refusalEnvelope({ code: "valid.code", status: "refused", recovery: "" });
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-cause-code", "missing-recovery"]);
  });

  test("each conditional recovery branch must provide nonempty recovery text", () => {
    const findings = scanSource(`
      refusalEnvelope({ code: "valid.code", status: "refused", ...(enabled ? { recovery: "Run mstar status validate" } : {}) });
      refusalEnvelope({ code: "valid.code", status: "refused", ...(enabled ? { recovery: "Run mstar status validate" } : { recovery: "" }) });
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery", "missing-recovery"]);
  });

  test("validates explicit command references in CoordinationError messages", () => {
    const findings = scanSource(`
      new CoordinationError("known.code", "Use mstar nonexistent --bad");
      new CoordinationError("known.code", "Use mstar status validate");
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
  });

  test("allowlist exemptions have a bounded occurrence count", () => {
    const snippet = "same()";
    const findings = [1, 2].map((line) => ({
      file: "scripts/a.ts", line, column: 1, classification: "missing-recovery" as const,
      reason: "missing recovery", snippet,
    }));
    const entry = {
      signature: signatureFor("missing-recovery", "scripts/a.ts", snippet),
      justification: "Tracked issue.", trackingIssue: "SYNTH-REFUSAL-COHORT", expectedCount: 1,
    };
    const result = applyAllowlist(findings, [entry], "/repo");
    expect(result.findings.map(({ classification }) => classification)).toEqual(["allowlisted", "missing-recovery"]);
    expect(countViolations(result.findings)).toBe(1);
  });

  test("rejects non-positive or non-integer allowlist occurrence bounds", () => {
    const signature = signatureFor("missing-recovery", "scripts/a.ts", "same()");
    for (const expectedCount of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => validateAllowlistEntries([{
        signature, justification: "Tracked.", trackingIssue: "SYNTH", expectedCount,
      }])).toThrow(/expectedCount must be a positive integer/);
    }
  });

  test("flags empty recovery in a direct conditional branch", () => {
    const findings = scanSource(`
      refusalEnvelope({ code: "valid.code", status: "refused", recovery: enabled ? "Run mstar status validate" : "" });
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("correlates status and recovery alternatives with the same condition", () => {
    const findings = scanSource(`
      refusalEnvelope({
        code: "valid.code",
        status: usage ? "usage" : "refused",
        recovery: usage ? undefined : "Run mstar status validate",
      });
    `, "packages/engine/src/fixture.ts");
    expect(findings).toEqual([]);
  });

  test("checks calls to one-level same-file refusal wrappers using call-site arguments", () => {
    const findings = scanSource(`
      function refused(input: unknown) {
        return refusalEnvelope(input as RefusalInput);
      }
      refused({ command: "status", status: "refused", code: "status.blocked", message: "Blocked" });
      refused({ command: "status", status: "refused", code: "", message: "Bad", recovery: "Run mstar status validate" });
    `, "packages/commands/src/wrapper-fixture.ts");
    expect(findings.map(({ line, classification }) => [line, classification])).toEqual([
      [5, "missing-recovery"],
      [6, "missing-cause-code"],
    ]);
  });

  test("scans each whole conditional refusalEnvelope argument branch", () => {
    const findings = scanSource(`
      refusalEnvelope(flag
        ? { status: "refused", code: "", message: "Missing" }
        : { status: "refused", code: "valid.code", message: "Valid", recovery: "Run mstar status validate" });
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-cause-code", "missing-recovery"]);
  });

  test("resolves code and recovery values in their function-local scopes", () => {
    const findings = scanSource(`
      function first() {
        const code = "";
        const recovery = "";
        refusalEnvelope({ status: "refused", code, message: "Missing", recovery });
      }
      function second() {
        const code = "valid.code";
        const recovery = "Run mstar status validate";
        refusalEnvelope({ status: "refused", code, message: "Valid", recovery });
      }
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-cause-code", "missing-recovery"]);
  });
  test("treats opaque object spreads as unprovable unless later literal fields override them", () => {
    const findings = scanSource(`
      refusalEnvelope({
        status: "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: "Run mstar workflow --resume",
        ...overrides,
      });
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-cause-code", "missing-recovery"]);
    expect(findings.every(({ reason }) => reason.includes("overrides"))).toBe(true);

    for (const spread of [
      "loadOverrides()",
      'flag ? { status: "refused", code: "valid.code", recovery: "Run mstar workflow --resume" } : overrides',
    ]) {
      const opaqueFindings = scanSource(`
        refusalEnvelope({
          status: "refused",
          code: "valid.code",
          message: "Blocked",
          recovery: "Run mstar workflow --resume",
          ...(${spread}),
        });
      `, "packages/engine/src/fixture.ts");
      expect(opaqueFindings.map(({ classification }) => classification)).toEqual(["missing-cause-code", "missing-recovery"]);
    }
    expect(scanSource(`
      refusalEnvelope({
        ...overrides,
        status: "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: "Run mstar workflow --resume",
      });
    `, "packages/engine/src/fixture.ts")).toEqual([]);
  });

  test("fails closed on an opaque call-result envelope argument", () => {
    const findings = scanSource("refusalEnvelope(buildRefusal())", "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-cause-code", "missing-recovery"]);
    expect(findings.every(({ reason }) => reason.includes("buildRefusal()"))).toBe(true);
  });

  test("does not correlate repeated impure predicate text across independent field evaluations", () => {
    const findings = scanSource(`
      refusalEnvelope({
        status: coin() ? "usage" : "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: coin() ? "" : "Run mstar workflow --resume",
      });
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(findings[0]?.reason).toContain("coin()");
    const stable = scanSource(`
      refusalEnvelope({
        status: flag ? "usage" : "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: flag ? "" : "Run mstar workflow --resume",
      });
    `, "packages/engine/src/fixture.ts");
    expect(stable).toEqual([]);
  });

  test("scans parameterized refusal wrappers that have no same-file callsite", () => {
    const findings = scanSource(`
      export function refuse(message: string) {
        return refusalEnvelope({ status: "refused", code: "", message });
      }
    `, "packages/engine/src/exported-wrapper.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-cause-code", "missing-recovery"]);
  });

  test("separates a stable predicate identifier after an intervening assignment", () => {
    const findings = scanSource(`
      let flag = false;
      refusalEnvelope({
        status: flag ? "usage" : "refused",
        code: "valid.code",
        message: (flag = true) ? "Changed" : "Unchanged",
        recovery: flag ? "" : "Run mstar workflow --resume",
      });
    `, "packages/engine/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(findings[0]?.reason).toContain("flag = true");
  });

  test("proves recovery text from a same-file string helper with declared-safe placeholders", () => {
    const findings = scanSource(`
      function unboundRecovery(state: string, workflow: string): string {
        switch (state) {
          case "paused":
            return \`Resume the lifecycle first with mstar workflow lifecycle --workflow \${workflow} --status running, then retry mstar session run --workflow \${workflow} --role coordinator <argv>.\`;
          case "unregistered":
            return "Register the workflow first with mstar workflow register.";
          default:
            return "Inspect the binding state with mstar status validate.";
        }
      }
      refusalEnvelope({ command: "session.run", status: "refused", code: "session.run-unbound", message: "Unbound",
        recovery: unboundRecovery(state, workflow) });
    `, "packages/commands/src/fixture.ts");
    expect(findings).toEqual([]);
  });

  test("proves a fallback recovery chain of literal and placeholder-template branches", () => {
    const findings = scanSource(`
      const holderList = "a, b";
      const recovery = flag ? \`Add every listed session (\${holderList}) and retry.\` : undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: recovery ?? (flag ? "Run mstar status validate." : "Register a new lifecycle through mstar workflow register.") });
    `, "packages/commands/src/fixture.ts");
    expect(findings).toEqual([]);
  });

  test("keeps failing recovery text whose interpolation is not a declared-safe placeholder", () => {
    const findings = scanSource(`
      function dynamicRecovery(code: string): string {
        return buildRecovery(code);
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Run mstar status validate \${argv.join(" ")}\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: dynamicRecovery(code) });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Run mstar status validate \${flag ? "one" : "two"}\` });
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("keeps failing a helper return whose interpolation is computed", () => {
    const findings = scanSource(`
      function interpolatedRecovery(argv: string[]): string {
        return \`Run mstar status validate \${argv.join(" ")}\`;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: interpolatedRecovery(argv) });
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("keeps failing a shadowed helper that shares the proven helper's name", () => {
    const findings = scanSource(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar session run --workflow \${workflow} --role coordinator <argv>.\`;
      }
      function localConstant(workflow: string) {
        const provenRecovery = () => "";
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: provenRecovery() });
      }
      function localFunction(workflow: string) {
        function provenRecovery(): string { return ""; }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: provenRecovery() });
      }
      function localParameter(provenRecovery: () => string) {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: provenRecovery() });
      }
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("keeps failing uninitialized, destructured and catch-clause shadows of the proven helper", () => {
    const findings = scanSource(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar session run --workflow \${workflow} --role coordinator <argv>.\`;
      }
      function uninitializedLocal(workflow: string) {
        let provenRecovery: () => string;
        provenRecovery = () => "";
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: provenRecovery() });
      }
      function destructuredLocal(workflow: string) {
        const { provenRecovery } = { provenRecovery: () => "" };
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: provenRecovery() });
      }
      function catchClauseLocal(workflow: string) {
        try { noop(); } catch (provenRecovery) {
          refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
            recovery: provenRecovery() });
        }
      }
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("keeps failing a named function expression that reuses the proven helper's name", () => {
    const findings = scanSource(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar session run --workflow \${workflow} --role coordinator <argv>.\`;
      }
      const localRecovery = function provenRecovery(flag: boolean): string {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: provenRecovery(flag) });
        return flag ? "" : provenRecovery(false);
      };
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("keeps failing a class expression whose own name reuses the proven helper's name", () => {
    const findings = scanSource(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar session run --workflow \${workflow} --role coordinator <argv>.\`;
      }
      const Local = class provenRecovery {
        static refusal(flag: boolean) {
          refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
            recovery: provenRecovery(flag) });
        }
      };
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("fails every interpolation outside the declared-safe identifier set", () => {
    const findings = scanSource(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar session run --workflow \${userInput} --role coordinator <argv>.\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar session run --workflow \${someLocalVar} --role coordinator <argv>.\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar session run --workflow \${obj.field} --role coordinator <argv>.\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar session run --workflow \${workflow} --role coordinator <argv>.\` });
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("proves concatenated recovery text only when both operands are provable", () => {
    const proven = scanSource(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar session run --workflow \${workflow} --role coordinator <argv>. \` + "Then retry." });
    `, "packages/commands/src/fixture.ts");
    expect(proven).toEqual([]);
    const unproven = scanSource(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: "Run mstar status validate " + buildSuffix() });
    `, "packages/commands/src/fixture.ts");
    expect(unproven.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("requires both operands of a coalescing recovery to be provable", () => {
    const proven = scanSource(`
      const chosen = flag ? \`Rerun mstar session run --workflow \${workflow} --role coordinator <argv>.\` : undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: chosen ?? "Run mstar status validate." });
    `, "packages/commands/src/fixture.ts");
    expect(proven).toEqual([]);
    const unprovenLeft = scanSource(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: dynamic() ?? "Run mstar status validate." });
    `, "packages/commands/src/fixture.ts");
    expect(unprovenLeft.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    const unprovenRight = scanSource(`
      const chosen = flag ? "Run mstar status validate." : undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: "Register the workflow first." ?? chosen });
    `, "packages/commands/src/fixture.ts");
    expect(unprovenRight.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("proves a wrapper recovery from its call-site argument and fails a dynamic one", () => {
    const findings = scanSource(`
      function refused(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "Run mstar status validate." });
      }
      function outer(runtimeRecovery: string) {
        refused(runtimeRecovery);
      }
      refused("Register the workflow first with mstar workflow register.");
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(findings[0]?.line).toBe(7);
  });

  test("keeps failing a recovery whose undefined is shadowed by a binding", () => {
    const findings = scanSource(`
      function fromConstant() {
        const undefined = "";
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: undefined });
      }
      function fromParameter(undefined: string) {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: undefined });
      }
      function fromCatch() {
        try { noop(); } catch (undefined) {
          refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: undefined });
        }
      }
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("distinguishes an empty string from a nullish recovery", () => {
    const scan = (recovery: string) => scanSource(
      `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`,
      "packages/commands/src/fixture.ts",
    );
    expect(scan(`"" ?? "Run mstar status validate."`).map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(scan(`"" || "Run mstar status validate."`)).toEqual([]);
    expect(scan(`"   " ?? "Run mstar status validate."`).map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(scan(`(flag ? "" : undefined) ?? "Run mstar status validate."`).map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(scan(`(flag ? "" : "Run mstar status validate.") || "Register the workflow first with mstar workflow register."`)).toEqual([]);
  });

  test("keeps a helper's parameters out of the caller's wrapper bindings", () => {
    const findings = scanSource(`
      function helper(recovery: string): string {
        return recovery;
      }
      function refused(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: helper(dynamicRecovery()) });
      }
      refused("Run mstar status validate.");
      function literalHelper(unused: string): string {
        return "Register the workflow first with mstar workflow register.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: literalHelper(dynamicRecovery()) });
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("keeps a whitespace-only arm from being masked by a sibling arm's text", () => {
    const scan = (recovery: string) => scanSource(
      `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`,
      "packages/commands/src/fixture.ts",
    );
    expect(scan(`(flag ? "Run mstar status validate." : "   ") ?? "Run mstar status validate."`).map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(scan(`(flag ? "Run mstar status validate." : "   ") || "Run mstar status validate."`).map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    expect(scan(`(flag ? "Run mstar status validate." : "Register the workflow first with mstar workflow register.") ?? "Run mstar status validate."`)).toEqual([]);
  });

  test("fails closed on an omitted wrapper recovery argument (deliberate limitation)", () => {
    const findings = scanSource(`
      function refused(command: string, code: string, message: string, details?: Record<string, unknown>, recovery?: string) {
        return refusalEnvelope({ command, status: "refused", code, exitCode: 1, message, details: details ?? {},
          recovery: recovery ?? "Run mstar status validate." });
      }
      refused("x", "x.code", "Blocked");
      function blankFallback(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "" });
      }
      blankFallback();
      function spaceFallback(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "   " });
      }
      spaceFallback();
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("proves a let binding only while no write resolves to that declaration", () => {
    const scan = (source: string) => scanSource(source, "packages/commands/src/fixture.ts").map(({ classification }) => classification);
    const refuse = (recovery: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`;
    expect(scan(`let recovery = "Run mstar status validate."; recovery = dynamicRecovery(); ${refuse("recovery")}`)).toEqual(["missing-recovery"]);
    expect(scan(`let untouched = "Run mstar status validate."; ${refuse("untouched")}`)).toEqual([]);
    expect(scan(`var hoisted = "Run mstar status validate."; ${refuse("hoisted")}`)).toEqual([]);
    expect(scan(`let looped = "Run mstar status validate."; for (looped of [""]) { noop(); } ${refuse("looped")}`)).toEqual(["missing-recovery"]);
    expect(scan(`const stable = "Run mstar status validate."; ${refuse("stable")}`)).toEqual([]);
  });

  test("proves a declaration only after its initializer runs", () => {
    const scan = (source: string) => scanSource(source, "packages/commands/src/fixture.ts").map(({ classification }) => classification);
    const refuse = (recovery: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`;
    expect(scan(`function f() { ${refuse("hoisted")} var hoisted = "Run mstar status validate."; }`)).toEqual(["missing-recovery"]);
    expect(scan(`function f() { var hoisted = "Run mstar status validate."; ${refuse("hoisted")} }`)).toEqual([]);
    expect(scan(`function f() { ${refuse("tdz")} let tdz = "Run mstar status validate."; }`)).toEqual(["missing-recovery"]);
  });

  test("resolves a repeated var to the nearest preceding declaration", () => {
    const scan = (source: string) => scanSource(source, "packages/commands/src/fixture.ts").map(({ classification }) => classification);
    const refuse = (recovery: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`;
    expect(scan(`var recovery = "Run mstar status validate."; for (var recovery of [""]) { noop(); } ${refuse("recovery")}`)).toEqual(["missing-recovery"]);
    expect(scan(`function f() { ${refuse("recovery")} var recovery = "Run mstar status validate."; }`)).toEqual(["missing-recovery"]);
    expect(scan(`var recovery = "Run mstar status validate."; var recovery = "Register the workflow first with mstar workflow register."; ${refuse("recovery")}`)).toEqual([]);
    expect(scan(`var recovery = "Run mstar status validate."; recovery = dynamicRecovery(); var recovery = "Register the workflow first with mstar workflow register."; ${refuse("recovery")}`)).toEqual([]);
  });

  test("fails closed when a mutable binding is captured and written anywhere", () => {
    const findings = scanSource(`
      let recovery = "Run mstar status validate.";
      function helper(): string { return recovery; }
      recovery = "";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: helper() });
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("keeps an earlier initializer through a bare redeclaration", () => {
    const scan = (source: string) => scanSource(source, "packages/commands/src/fixture.ts").map(({ classification }) => classification);
    const refuse = (recovery: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`;
    expect(scan(`var recovery = "Run mstar status validate."; var recovery; ${refuse("recovery")}`)).toEqual([]);
    expect(scan(`let recovery = "Run mstar status validate."; recovery = dynamicRecovery(); ${refuse("recovery")}`)).toEqual(["missing-recovery"]);
  });

  test("a catch binding shadows an outer var and proves nothing", () => {
    const findings = scanSource(`
      var recovery = "Run mstar status validate.";
      try { throw ""; } catch (recovery) {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery });
      }
    `, "packages/commands/src/fixture.ts");
    expect(findings.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("a wrapper call-site binding still proves inside a catch block", () => {
    const findings = scanSource(`
      function refused(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "Run mstar status validate." });
      }
      var recovery = "Run mstar status validate.";
      try { throw ""; } catch (recovery) {
        refused("Register the workflow first with mstar workflow register.");
      }
    `, "packages/commands/src/fixture.ts");
    expect(findings).toEqual([]);
  });

  test("terminates on a self-referential call-site field", () => {
    const findings = scanSource(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      fail({ code: facts.code });
      fail({ message: facts.message });
    `, "packages/engine/src/fixture.ts");
    expect(findings.length).toBeGreaterThan(0);
  });

  test("a loop-local binding does not invalidate an outer one", () => {
    const scan = (source: string) => scanSource(source, "packages/commands/src/fixture.ts").map(({ classification }) => classification);
    const refuse = (recovery: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`;
    expect(scan(`const recovery = "Run mstar status validate."; for (const recovery of ["x"]) { noop(); } ${refuse("recovery")}`)).toEqual([]);
    expect(scan(`let recovery = "Run mstar status validate."; for (recovery of ["x"]) { noop(); } ${refuse("recovery")}`)).toEqual(["missing-recovery"]);
    expect(scan(`let recovery = "Run mstar status validate."; for (const recovery of [""]) { ${refuse("recovery")} }`)).toEqual(["missing-recovery"]);
    expect(scan(`var recovery = "Run mstar status validate."; var recovery; ${refuse("recovery")}`)).toEqual([]);
  });

  test("tracks writes by declaration, not by name or member access", () => {
    const scan = (source: string) => scanSource(source, "packages/commands/src/fixture.ts").map(({ classification }) => classification);
    const refuse = (recovery: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: ${recovery} });`;
    expect(scan(`let recovery = "Run mstar status validate."; cache[recovery] = value; ${refuse("recovery")}`)).toEqual([]);
    expect(scan(`let recovery = "Run mstar status validate."; obj.recovery = ""; ${refuse("recovery")}`)).toEqual([]);
    expect(scan(`
      function first() {
        let recovery = "Run mstar status validate.";
        return ${refuse("recovery")}
      }
      function second() {
        let recovery = "Run mstar status validate.";
        recovery = dynamicRecovery();
        return ${refuse("recovery")}
      }
    `)).toEqual(["missing-recovery"]);
  });

  test("fails closed on a property access even from a const object", () => {
    const findings = scanSource(`
      const facts = { recovery: "Run mstar status validate." };
      const alias = facts;
      alias.recovery = "";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: facts.recovery });
      function refused(input: { recovery?: string }) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: input.recovery ?? "Run mstar status validate." });
      }
      refused(facts);
    `, "packages/commands/src/fixture.ts");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every(({ classification }) => classification === "missing-recovery")).toBe(true);
  });

  test("does not resolve an inner parameter to an outer const of the same name", () => {
    const scan = (call: string) => scanSource(`
      const recovery = "Run mstar status validate.";
      function refused(recovery: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "Run mstar status validate." });
      }
      ${call}
    `, "packages/commands/src/fixture.ts").map(({ classification }) => classification);
    expect(scan("refused(dynamicRecovery());")).toEqual(["missing-recovery"]);
    expect(scan(`refused("Register the workflow first with mstar workflow register.");`)).toEqual([]);
  });

  test("reads error-wrapper fields from an inline object literal only", () => {
    const scan = (call: string) => scanSource(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      const facts = { code: "", message: "Use mstar nonexistent --bad" };
      ${call}
    `, "packages/engine/src/fixture.ts").map(({ classification }) => classification);
    expect(scan(`fail({ code: "", message: "Use mstar nonexistent --bad" });`))
      .toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scan(`fail({ code: "valid.code", message: "Run mstar status validate." });`)).toEqual([]);
    expect(scan("fail(facts);")).toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scan(`fail({ code: "valid.code", message: "Run mstar status validate.", ...{ code: "", message: "Use mstar nonexistent --bad" } });`))
      .toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scan(`fail({ code: "valid.code", code: "", message: "Use mstar nonexistent --bad" });`))
      .toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scan(`fail({ ["code"]: "", message: "Use mstar nonexistent --bad" });`))
      .toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scan(`fail({ code: "valid.code", message: badMessage() });`)).toEqual(["unreachable-recovery"]);
  });

  test("checks every message arm and only proves a const message", () => {
    const scan = (source: string) => scanSource(source, "packages/engine/src/fixture.ts").map(({ classification }) => classification);
    expect(scan(`new CoordinationError("valid.code", flag ? "Run mstar status validate." : "Use mstar nonexistent --bad");`)).toEqual(["unreachable-recovery"]);
    expect(scan(`new CoordinationError("valid.code", flag ? "Run mstar status validate." : "Register the workflow first with mstar workflow register.");`)).toEqual([]);
    expect(scan(`let message = "Run mstar status validate."; message = "Use mstar nonexistent --bad"; new CoordinationError("valid.code", message);`)).toEqual(["unreachable-recovery"]);
    expect(scan(`const message = "Run mstar status validate."; new CoordinationError("valid.code", message);`)).toEqual([]);
    expect(scan(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      fail({ code: "valid.code", message: flag ? "Run mstar status validate." : "Use mstar nonexistent --bad" });
    `)).toEqual(["unreachable-recovery"]);
    expect(scan(`new CoordinationError("valid.code", flag ? "Use mstar nonexistent --bad" : dynamicMessage());`)).toEqual(["unreachable-recovery"]);
    expect(scan(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      fail({ code: "valid.code", message: flag ? "Run mstar status validate." : dynamicMessage() });
    `)).toEqual(["unreachable-recovery"]);
    expect(scan(`new CoordinationError("valid.code", flag ? "Run mstar status validate." : dynamicMessage());`)).toEqual(["unreachable-recovery"]);
    expect(scan(`
      function run() {
        const undefined = "Use mstar nonexistent --bad";
        return new CoordinationError("valid.code", undefined);
      }
    `)).toEqual(["unreachable-recovery"]);
  });

  test("carries the union shape through a resolved binding", () => {
    const scan = (source: string) => scanSource(source, "packages/engine/src/fixture.ts").map(({ classification }) => classification);
    expect(scan(`
      const message = flag ? "Run mstar status validate." : dynamicMessage();
      new CoordinationError("valid.code", message);
    `)).toEqual(["unreachable-recovery"]);
    expect(scan(`
      const message = flag ? "Run mstar status validate." : "Register the workflow first with mstar workflow register.";
      new CoordinationError("valid.code", message);
    `)).toEqual([]);
  });

  test("a stale allowlist entry reports its tracking issue and refresh action", () => {
    const snippet = `refusalEnvelope({ code: "x.bad" })`;
    const finding = {
      file: "packages/commands/src/fixture.ts", line: 1, column: 1, classification: "missing-recovery" as const,
      reason: "missing recovery", snippet,
    };
    const signature = signatureFor("missing-recovery", finding.file, snippet);
    const result = applyAllowlist([finding], [{
      signature, justification: "Tracked structured refusal cleanup.", trackingIssue: "SYNTH-STALE-COHORT", expectedCount: 2,
    }], "/repo");
    expect(result.stale.map(({ entry }) => entry.trackingIssue)).toEqual(["SYNTH-STALE-COHORT"]);
    expect(formatStaleAllowlist(result.stale)).toContain("SYNTH-STALE-COHORT");
    expect(formatStaleAllowlist(result.stale)).toContain("Refresh:");
    expect(formatStaleAllowlist(result.stale)).toContain("matches 1 finding(s) but the entry expects 2");
    expect(formatStaleAllowlist(result.stale)).toContain("set expectedCount to the observed count (1) after confirming the remaining occurrences");
    const unmatched = applyAllowlist([], [{ signature, justification: "Tracked structured refusal cleanup.", trackingIssue: "SYNTH-STALE-COHORT" }], "/repo");
    expect(formatStaleAllowlist(unmatched.stale)).toContain("no current finding matches this signature");
    expect(formatStaleAllowlist(unmatched.stale)).toContain("replace the signature with the current finding signature or delete the entry");
    expect(formatStaleAllowlist(unmatched.stale)).not.toContain("expectedCount");
    expect(formatStaleAllowlist(unmatched.stale)).toContain("SYNTH-STALE-COHORT");
    const overflow = applyAllowlist([finding, { ...finding, line: 2 }], [{
      signature, justification: "Tracked structured refusal cleanup.", trackingIssue: "SYNTH-STALE-COHORT", expectedCount: 1,
    }], "/repo");
    expect(formatStaleAllowlist(overflow.stale)).toContain("set expectedCount to the observed count (2) after confirming the extra occurrence");
    expect(exitCodeFor(result.findings, result.stale)).toBe(1);
  });
});
