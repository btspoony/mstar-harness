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

  test("does not read an action word inside a multi-token verb path as a second command", () => {
    const restoreGrammar: CliGrammar = {
      ...grammar,
      verbs: new Set([...grammar.verbs, "store collaboration restore"]),
      flagsByVerb: new Map([...grammar.flagsByVerb, ["store collaboration restore", new Set(["--harness", "--backup"])]]),
      optionsByVerb: new Map([...grammar.optionsByVerb, ["store collaboration restore", [
        { flags: ["--harness"], required: true, takesValue: true },
        { flags: ["--backup"], required: true, takesValue: true },
      ]]]),
    };
    expect(recoveryFailure("Run mstar store collaboration restore --harness <path> --backup <path> from a shell.", restoreGrammar)).toBeUndefined();
    // see scripts/lint-refusal-quality.ts (recoveryFailure) — the same word
    // outside a declared verb path still has to parse as one.
    expect(recoveryFailure("Run mstar store collaboration restore-raised --harness <path> from a shell.", restoreGrammar)).toMatch(/absent from the help grammar/);
  });

  test("does not end a candidate at the dot inside a path value", () => {
    const surface = extractCliGrammar();
    expect(recoveryFailure("Run mstar plan done --workflow wf --plan p --file /tmp/evidence.json --bogus", surface)).toMatch(/unsupported option --bogus/);
    expect(recoveryFailure("Run mstar plan done --workflow wf --plan p --file /tmp/evidence.json", surface)).toBeUndefined();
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
    const findings = failures(envelope('recovery: "Run mstar issue move --discard true --id <id> --file <capture.json> --actor project-manager"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/boolean flag --discard/);
  });

  test("rejects every malformed arm of a helper-produced recovery command", () => {
    // see scripts/lint-refusal-quality.ts (stringHelperReturns): every return is an alternative, so each arm is validated.
    const source = `
      function repair(state: string): string {
        if (state === "read") return "Run mstar status validate.";
        return "Run mstar issue move --discard true --id <id> --file <capture.json> --actor project-manager";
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
        return "Run mstar issue move --discard --id <id> --file <capture.json> --actor project-manager.";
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
        return state === "read" ? "Run mstar status validate." : "Run mstar issue move --discard --id <id> --file <capture.json> --actor project-manager.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
    expect(findings).toEqual([]);
  });

  test("rejects a malformed empty-suffix concatenation arm", () => {
    // see scripts/lint-refusal-quality.ts (RECOVERY_EMPTY): the empty suffix is a real
    // command (`--workflow` with no value), not an unreachable representative.
    const findings = failures(envelope('recovery: "Run mstar worktree register --workflow" + (condition ? "" : " wf")'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/option value for --workflow/);
  });

  test("rejects a malformed empty/nullish concatenation arm", () => {
    // see scripts/lint-refusal-quality.ts (coalescing texts): `??` keeps an empty left operand while the sibling outcome is nullish.
    const findings = failures(envelope('recovery: "Run mstar worktree register --workflow" + ((condition ? "" : undefined) ?? " wf")'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/option value for --workflow/);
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

  test("bounds an oversized recovery-text expansion", () => {
    // see scripts/lint-refusal-quality.ts (concatenation texts): 2^5 arms are proven, 2^6 fail closed.
    const prefix = (count: number) => Array.from({ length: count }, () => '(condition ? "Run " : "Run ") + ').join("");
    expect(failures(envelope(`recovery: ${prefix(5)}"mstar status validate"`))).toEqual([]);
    const over = failures(envelope(`recovery: ${prefix(6)}"mstar status validate"`));
    expect(over.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("rejects a recovery missing a required positional argument", () => {
    const findings = failures(envelope('recovery: "Run mstar status findings-cleanup"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/missing a required positional argument/);
  });

  test("rejects a required option left without a value by the `--` terminator", () => {
    // see scripts/lint-refusal-quality.ts (ARGV_CLASS): a terminator is never an option value,
    // so this recovery is as unexecutable as a missing positional and must reach this gate.
    const findings = failures(envelope('recovery: "Run mstar worktree register --workflow --"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/option value for --workflow/);
  });

  test("rejects an empty attached value on a boolean flag", () => {
    const findings = failures(envelope('recovery: "Run mstar issue move --discard= --id <id> --file <capture.json> --actor project-manager"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/boolean flag --discard/);
  });

  test("rejects an unknown flag after a dotted path value", () => {
    const findings = failures(envelope('recovery: "Run mstar plan done --workflow wf --plan p --file /tmp/evidence.json --bogus"'));
    expect(findings.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(/unsupported option --bogus/);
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
            return "Start the iteration with mstar iteration run --compass <compass.md>.";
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
        recovery: recovery ?? (flag ? "Run mstar status validate." : "Start a new lifecycle with mstar iteration run --compass <compass.md>.") });
    `, "packages/commands/src/fixture.ts");
    expect(findings).toEqual([]);
  });

  test("expands a declared closed-value interpolation over every value", () => {
    const proven = scanSource(`
      const verbUsage = flag ? "worktree verify" : "plan status";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --plan <plan-id>.\` });
    `, "packages/commands/src/fixture.ts");
    expect(proven).toEqual([]);
    const broken = scanSource(`
      const verbUsage = flag ? "worktree verify" : "plan status";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --bogus.\` });
    `, "packages/commands/src/fixture.ts");
    expect(broken.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
  });

  test("resolves a nearer verbUsage const beside a parameter", () => {
    const source = `
      function scoped(verbUsage: string) {
        {
          const verbUsage = "workflow";
          refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Rerun mstar \${verbUsage} --resume\` });
        }
      }
    `;
    expect(scanSource(source, "packages/commands/src/fixture.ts")).toEqual([]);
  });

  test("fails closed when a destructured parameter shadows a declared value", () => {
    const source = `
      const verbUsage = flag ? "worktree verify" : "plan status";
      function scoped({ verbUsage }: { verbUsage: string }) {
        refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked",
          recovery: \`Rerun mstar \${verbUsage} --plan <plan-id>.\` });
      }
    `;
    expect(scanSource(source, "packages/commands/src/fixture.ts").map(({ classification }) => classification)).toEqual(["missing-recovery"]);
  });

  test("resolves a declared interpolation through its lexical immutable binding", () => {
    const mutable = scanSource(`
      let verbUsage = "worktree verify";
      verbUsage = "worktree bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --plan <plan-id>.\` });
    `, "packages/commands/src/fixture.ts");
    expect(mutable.map(({ classification }) => classification)).toEqual(["missing-recovery"]);
    const shadowed = scanSource(`
      const verbUsage = "worktree verify --bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --plan <plan-id>.\` });
    `, "packages/commands/src/fixture.ts");
    expect(shadowed.map(({ classification }) => classification)).toEqual(["unreachable-recovery"]);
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
      refused("Start the iteration with mstar iteration run --compass <compass.md>.");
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
    expect(scan(`(flag ? "" : "Run mstar status validate.") || "Start the iteration with mstar iteration run --compass <compass.md>."`)).toEqual([]);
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
        return "Start the iteration with mstar iteration run --compass <compass.md>.";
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
    expect(scan(`(flag ? "Run mstar status validate." : "Start the iteration with mstar iteration run --compass <compass.md>.") ?? "Run mstar status validate."`)).toEqual([]);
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
    expect(scan(`var recovery = "Run mstar status validate."; var recovery = "Start the iteration with mstar iteration run --compass <compass.md>."; ${refuse("recovery")}`)).toEqual([]);
    expect(scan(`var recovery = "Run mstar status validate."; recovery = dynamicRecovery(); var recovery = "Start the iteration with mstar iteration run --compass <compass.md>."; ${refuse("recovery")}`)).toEqual([]);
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
        refused("Start the iteration with mstar iteration run --compass <compass.md>.");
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
    expect(scan(`refused("Run mstar plan status --plan p.");`)).toEqual([]);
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
    expect(scan(`new CoordinationError("valid.code", flag ? "Run mstar status validate." : "Run mstar plan status --plan p.");`)).toEqual([]);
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
      const message = flag ? "Run mstar status validate." : "Start the iteration with mstar iteration run --compass <compass.md>.";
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
