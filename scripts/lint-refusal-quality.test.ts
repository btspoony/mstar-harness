import { describe, expect, test } from "bun:test";
import { applyAllowlist, argvFailure, countViolations, exitCodeFor, extractCliGrammar, formatStaleAllowlist, normalizeSnippet, parseAllowlist, recoveryFailure, REFUSAL_SCAN_ROOTS, scanRetiredCliCommands, scanSource, signatureFor, validateAllowlistEntries, type CliGrammar, type RefusalFinding } from "./lint-refusal-quality";

const COMMANDS = "packages/commands/src/fixture.ts";
const ENGINE = "packages/engine/src/fixture.ts";
const liveGrammar = extractCliGrammar();
const classes = (findings: readonly RefusalFinding[]) => findings.map(({ classification }) => classification);
const scanClasses = (source: string, file = COMMANDS) => classes(scanSource(source, file));
const expectClasses = (source: string, expected: string[], file = COMMANDS) => expect(scanClasses(source, file)).toEqual(expected);
const expectClean = (source: string, file = COMMANDS) => expect(scanSource(source, file)).toEqual([]);
const refuse = (fields: string) => `refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", ${fields} });`;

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
    expect(recoveryFailure("Run mstar planboard add", liveGrammar)).toMatch(/missing a required positional argument/);
    expect(recoveryFailure("Run mstar planboard add -- <text>", liveGrammar)).toBeUndefined();
  });

  test("`--` terminates the argv: it is not an operand and its tokens are never parent options", () => {
    // see scripts/lint-refusal-quality.ts (commandFailure)
    expect(recoveryFailure("Run mstar planboard add --", liveGrammar)).toMatch(/missing a required positional argument/);
    expect(argvFailure(["mstar", "planboard", "add", "--"], liveGrammar)).toMatch(/missing a required positional argument/);
    expect(argvFailure(["mstar", "planboard", "add", "--", "--bogus"], liveGrammar)).toBeUndefined();
    expect(recoveryFailure("Run mstar planboard add -- --bogus", liveGrammar)).toBeUndefined();
  });

  test("`--` is never an option value: the option is left without one", () => {
    // see scripts/lint-refusal-quality.ts (commandFailure)
    expect(recoveryFailure("Run mstar plan bind --workflow --", grammar)).toMatch(/option value for --workflow/);
    expect(argvFailure(["mstar", "plan", "bind", "--workflow", "--"], grammar)).toMatch(/option value for --workflow/);
    expect(recoveryFailure("Run mstar issue show --id --", liveGrammar)).toMatch(/option value for --id/);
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
    // see scripts/lint-refusal-quality.ts (recoveryFailure)
    expect(recoveryFailure("Run mstar store collaboration restore-raised --harness <path> from a shell.", restoreGrammar)).toMatch(/absent from the help grammar/);
  });

  test("does not end a candidate at the dot inside a path value", () => {
    expect(recoveryFailure("Run mstar verify status --run=wf --plan p --plan-file /tmp/evidence.json --bogus", liveGrammar)).toMatch(/unsupported option --bogus/);
    expect(recoveryFailure("Run mstar verify status --run=wf --plan p --plan-file /tmp/evidence.json", liveGrammar)).toBeUndefined();
  });
});

describe("recovery executability at the repository gate", () => {
  const failures = (source: string) => scanSource(source, COMMANDS);
  const expectFailure = (source: string, reason: RegExp) => {
    const findings = failures(source);
    expect(classes(findings)).toEqual(["unreachable-recovery"]);
    expect(findings[0]?.reason).toMatch(reason);
  };

  test("rejects an unknown flag in envelope recovery text", () => {
    expectFailure(refuse('recovery: "Run mstar status snapshot --bogus"'), /unsupported option --bogus/);
  });

  test("rejects a value supplied to a boolean flag in envelope recovery text", () => {
    expectFailure(refuse('recovery: "Run mstar status snapshot --pending true"'), /boolean flag --pending/);
  });

  test("rejects every malformed arm of a helper-produced recovery command", () => {
    // see scripts/lint-refusal-quality.ts (stringHelperReturns)
    expectFailure(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status snapshot.";
        return "Run mstar status snapshot --pending true";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `, /boolean flag --pending/);
    expectFailure(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status snapshot.";
        return "Run mstar status snapshot --bogus";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `, /unsupported option --bogus/);
  });

  test("fails closed on a string helper that can return without a value", () => {
    // see scripts/lint-refusal-quality.ts (stringHelperReturns)
    expectClasses(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status snapshot.";
        return;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `, ["missing-recovery"]);
    expectClasses(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status snapshot.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `, ["missing-recovery"]);
    expectClean(`
      function repair(state: string): string {
        if (state === "read") return "Run mstar status snapshot.";
        return "Run mstar status snapshot --pending.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
  });

  test("fails closed on a bare return in finally", () => {
    // see scripts/lint-refusal-quality.ts (reachesValueLessReturn)
    for (const finallyBody of ["return;", "{ return; }", "if (condition) { return; }"]) {
      expect(scanClasses(`
        function repair(state: string): string {
          try { return "Run mstar status snapshot."; } finally { ${finallyBody} }
        }
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
      `), finallyBody).toEqual(["missing-recovery"]);
    }
    expectClean(`
      function repair(state: string): string {
        try { return "Run mstar status snapshot."; } finally { cleanup(); }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
  });

  test("accepts a helper whose every recovery arm names an executable command", () => {
    expectClean(`
      function repair(state: string): string {
        return state === "read" ? "Run mstar status snapshot." : "Run mstar status snapshot --pending.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: repair(state) });
    `);
  });

  test("rejects a malformed empty-suffix concatenation arm", () => {
    // see scripts/lint-refusal-quality.ts (RECOVERY_EMPTY)
    expectFailure(refuse('recovery: "Run mstar verify status --run" + (condition ? "" : " wf")'), /option value for --run/);
  });

  test("rejects a malformed empty/nullish concatenation arm", () => {
    // see scripts/lint-refusal-quality.ts (coalescing texts)
    expectFailure(refuse('recovery: "Run mstar verify status --run" + ((condition ? "" : undefined) ?? " wf")'), /option value for --run/);
  });

  test("accounts for switch fallthrough and try/finally", () => {
    // see scripts/lint-refusal-quality.ts (clauseReturnsValue)
    expectClean(`
      function retry(kind: string) {
        switch (kind) {
          case "a":
          case "b":
            return [["mstar", "plan", "show", "--workflow", "wf"]];
          default:
            return [["mstar", "plan", "show", "--workflow", "wf"]];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status snapshot", next: retry("a") });
    `);
    expectClean(`
      function build() { try { return [["mstar", "status", "snapshot"]]; } finally { cleanup(); } }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status snapshot", next: build() });
    `);
    expectFailure(`
      function build(kind: string) {
        switch (kind) {
          case "a": return ["mstar", "status", "snapshot"];
          default: break;
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status snapshot", next: [build("a")] });
    `, /entry may be absent/);
    const buildSource = (clause: string) => `
      function build(kind: string) {
        switch (kind) {
          case "a":
            ${clause}
            return ["mstar", "status", "snapshot"];
          default: return ["mstar", "status", "snapshot"];
        }
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: "Run mstar status snapshot", next: [build("a")] });
    `;
    // see scripts/lint-refusal-quality.ts (containsBreakOrContinue)
    expectFailure(buildSource('if (kind === "a") break;'), /entry may be absent/);
    for (const clause of [
      'for (const step of ["a", "b"]) if (step === "a") continue;',
      'for (const step of ["a", "b"]) if (step === "a") break;',
      'switch (kind) { case "a": break; default: break; }',
      'for (const step of ["a", "b"]) if (step === "a") log(step);',
    ]) {
      expectClean(buildSource(clause));
    }
  });

  test("bounds an oversized recovery-text expansion", () => {
    // see scripts/lint-refusal-quality.ts (concatenation texts)
    const prefix = (count: number) => Array.from({ length: count }, () => '(condition ? "Run " : "Run ") + ').join("");
    expectClean(refuse(`recovery: ${prefix(5)}"mstar status snapshot"`));
    expectClasses(refuse(`recovery: ${prefix(6)}"mstar status snapshot"`), ["missing-recovery"]);
  });

  test("rejects a recovery missing a required positional argument", () => {
    expectFailure(refuse('recovery: "Run mstar planboard add"'), /missing a required positional argument/);
  });

  test("rejects a required option left without a value by the `--` terminator", () => {
    // see scripts/lint-refusal-quality.ts (ARGV_CLASS)
    expectFailure(refuse('recovery: "Run mstar verify status --run --"'), /option value for --run/);
  });

  test("rejects an empty attached value on a boolean flag", () => {
    expectFailure(refuse('recovery: "Run mstar status snapshot --pending="'), /boolean flag --pending/);
  });

  test("rejects an unknown flag after a dotted path value", () => {
    expectFailure(refuse('recovery: "Run mstar verify status --run=wf --plan p --plan-file /tmp/evidence.json --bogus"'), /unsupported option --bogus/);
  });
});

describe("refusal quality scanner", () => {
  const scan = (source: string) => scanClasses(source);
  const refuseRecovery = (recovery: string) => refuse(`recovery: ${recovery}`);
  const recoveryScan = (recovery: string) => scan(refuseRecovery(recovery));
  const allowEntry = (signature: string, expectedCount?: number, trackingIssue = "SYNTH-REFUSAL-COHORT") => ({
    signature, justification: "Tracked structured refusal cleanup.", trackingIssue, ...(expectedCount === undefined ? {} : { expectedCount }),
  });
  const findingAt = (line: number, file = COMMANDS, snippet = `refusalEnvelope({ code: "x.bad" })`): RefusalFinding => ({
    file, line, column: 1, classification: "missing-recovery", reason: "missing recovery", snippet,
  });

  test("finds missing cause codes without enforcing recovery reachability", () => {
    const source = `
      refusalEnvelope({ command: "x", status: "refused", exitCode: 1, message: "Cannot continue",
        recovery: "Run mstar execution restore-preview --path <path>" });
      refusalEnvelope({ command: "x", status: "refused", code: "MISSING_STATE", exitCode: 1,
        message: "Cannot continue", recovery: "Run mstar status snapshot" });
    `;
    expectClasses(source, ["missing-cause-code"], ENGINE);
  });

  test("accepts a refusal envelope with a supported recovery", () => {
    expectClean(`refusalEnvelope({ command: "x", status: "refused", code: "MISSING_STATE", exitCode: 1, message: "Cannot continue", recovery: "Run mstar status snapshot" });`, ENGINE);
  });

  test("ignores internal validators and flags an optional recovery branch", () => {
    const source = `
      const code = "problem.missing";
      const recovery = "Run mstar status snapshot";
      throw invalidInput("sessionId must be a string");
      out.push(violation(CODE_SCHEMA, "record must be an object"));
      throw new Error("internal invariant failed");
      refusalEnvelope({ command: "x", status: "refused", code, exitCode: 1, message: "Failure",
        ...(recovery === undefined ? {} : { recovery }) });
    `;
    expectClasses(source, ["missing-recovery"], ENGINE);
  });

  test("one allowlist signature suppresses repeated identical occurrences", () => {
    const snippet = `refusalEnvelope({ code: "x.bad" })`;
    const findings = [1, 8].map((line) => findingAt(line));
    const allowlist = [allowEntry(signatureFor("missing-recovery", COMMANDS, snippet), 2)];
    const result = applyAllowlist(findings, allowlist, "/repo");
    expect(result.findings.map((finding) => finding.classification)).toEqual(["allowlisted", "allowlisted"]);
    expect(result.used).toHaveLength(1);
    expect(countViolations(result.findings)).toBe(0);
    expect(exitCodeFor(result.findings, result.stale)).toBe(0);
  });

  test("marks an under-filled expectedCount as stale and keeps the lint failing", () => {
    const snippet = `refusalEnvelope({ code: "x.bad" })`;
    const finding = findingAt(1);
    const signature = signatureFor("missing-recovery", finding.file, snippet);
    const result = applyAllowlist([finding], [allowEntry(signature, 3)], "/repo");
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
    const entry = { signature: "missing-recovery:scripts/a.ts:123456789abc", justification: "Tracked issue.", trackingIssue: "SYNTH-REFUSAL-COHORT" };
    expect(() => parseAllowlist(JSON.stringify([entry, entry]))).toThrow(/duplicate/i);
  });

  test("normalizes snippet whitespace for stable allowlist signatures", () => {
    expect(normalizeSnippet("  foo(  bar );  ")).toBe("foo( bar );");
    expect(signatureFor("missing-cause-code", "scripts/file.ts", "foo(  bar );"))
      .toBe(signatureFor("missing-cause-code", "scripts/file.ts", " foo( bar ); "));
  });

  test("requires nonempty cause and recovery strings", () => {
    expectClasses(`
      refusalEnvelope({ code: "", status: "refused", recovery: "Run mstar status snapshot" });
      refusalEnvelope({ code: "valid.code", status: "refused", recovery: "" });
    `, ["missing-cause-code", "missing-recovery"], ENGINE);
  });

  test("each conditional recovery branch must provide nonempty recovery text", () => {
    expectClasses(`
      refusalEnvelope({ code: "valid.code", status: "refused", ...(enabled ? { recovery: "Run mstar status snapshot" } : {}) });
      refusalEnvelope({ code: "valid.code", status: "refused", ...(enabled ? { recovery: "Run mstar status snapshot" } : { recovery: "" }) });
    `, ["missing-recovery", "missing-recovery"], ENGINE);
  });

  test("validates explicit command references in CoordinationError messages", () => {
    expectClasses(`
      new CoordinationError("known.code", "Use mstar nonexistent --bad");
      new CoordinationError("known.code", "Use mstar status snapshot");
    `, ["unreachable-recovery"], ENGINE);
  });

  test("allowlist exemptions have a bounded occurrence count", () => {
    const snippet = "same()";
    const findings = [1, 2].map((line) => ({
      file: "scripts/a.ts", line, column: 1, classification: "missing-recovery" as const,
      reason: "missing recovery", snippet,
    }));
    const entry = { signature: signatureFor("missing-recovery", "scripts/a.ts", snippet), justification: "Tracked issue.", trackingIssue: "SYNTH-REFUSAL-COHORT", expectedCount: 1 };
    const result = applyAllowlist(findings, [entry], "/repo");
    expect(result.findings.map(({ classification }) => classification)).toEqual(["allowlisted", "missing-recovery"]);
    expect(countViolations(result.findings)).toBe(1);
  });

  test("rejects non-positive or non-integer allowlist occurrence bounds", () => {
    const signature = signatureFor("missing-recovery", "scripts/a.ts", "same()");
    for (const expectedCount of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => validateAllowlistEntries([{ signature, justification: "Tracked.", trackingIssue: "SYNTH", expectedCount }])).toThrow(/expectedCount must be a positive integer/);
    }
  });

  test("flags empty recovery in a direct conditional branch", () => {
    expectClasses(`
      refusalEnvelope({ code: "valid.code", status: "refused", recovery: enabled ? "Run mstar status snapshot" : "" });
    `, ["missing-recovery"], ENGINE);
  });

  test("correlates status and recovery alternatives with the same condition", () => {
    expectClean(`
      refusalEnvelope({
        code: "valid.code",
        status: usage ? "usage" : "refused",
        recovery: usage ? undefined : "Run mstar status snapshot",
      });
    `, ENGINE);
  });

  test("checks calls to one-level same-file refusal wrappers using call-site arguments", () => {
    const findings = scanSource(`
      function refused(input: unknown) {
        return refusalEnvelope(input as RefusalInput);
      }
      refused({ command: "status", status: "refused", code: "status.blocked", message: "Blocked" });
      refused({ command: "status", status: "refused", code: "", message: "Bad", recovery: "Run mstar status snapshot" });
    `, "packages/commands/src/wrapper-fixture.ts");
    expect(findings.map(({ line, classification }) => [line, classification])).toEqual([
      [5, "missing-recovery"],
      [6, "missing-cause-code"],
    ]);
  });

  test("scans each whole conditional refusalEnvelope argument branch", () => {
    expectClasses(`
      refusalEnvelope(flag
        ? { status: "refused", code: "", message: "Missing" }
        : { status: "refused", code: "valid.code", message: "Valid", recovery: "Run mstar status snapshot" });
    `, ["missing-cause-code", "missing-recovery"], ENGINE);
  });

  test("resolves code and recovery values in their function-local scopes", () => {
    expectClasses(`
      function first() {
        const code = "";
        const recovery = "";
        refusalEnvelope({ status: "refused", code, message: "Missing", recovery });
      }
      function second() {
        const code = "valid.code";
        const recovery = "Run mstar status snapshot";
        refusalEnvelope({ status: "refused", code, message: "Valid", recovery });
      }
    `, ["missing-cause-code", "missing-recovery"], ENGINE);
  });

  test("treats opaque object spreads as unprovable unless later literal fields override them", () => {
    const findings = scanSource(`
      refusalEnvelope({
        status: "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: "Run mstar status snapshot",
        ...overrides,
      });
    `, ENGINE);
    expect(classes(findings)).toEqual(["missing-cause-code", "missing-recovery"]);
    expect(findings.every(({ reason }) => reason.includes("overrides"))).toBe(true);

    for (const spread of [
      "loadOverrides()",
      'flag ? { status: "refused", code: "valid.code", recovery: "Run mstar status snapshot" } : overrides',
    ]) {
      expectClasses(`
        refusalEnvelope({
          status: "refused",
          code: "valid.code",
          message: "Blocked",
          recovery: "Run mstar status snapshot",
          ...(${spread}),
        });
      `, ["missing-cause-code", "missing-recovery"], ENGINE);
    }
    expectClean(`
      refusalEnvelope({
        ...overrides,
        status: "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: "Run mstar status snapshot",
      });
    `, ENGINE);
  });

  test("fails closed on an opaque call-result envelope argument", () => {
    const findings = scanSource("refusalEnvelope(buildRefusal())", ENGINE);
    expect(classes(findings)).toEqual(["missing-cause-code", "missing-recovery"]);
    expect(findings.every(({ reason }) => reason.includes("buildRefusal()"))).toBe(true);
  });

  test("does not correlate repeated impure predicate text across independent field evaluations", () => {
    const findings = scanSource(`
      refusalEnvelope({
        status: coin() ? "usage" : "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: coin() ? "" : "Run mstar status snapshot",
      });
    `, ENGINE);
    expect(classes(findings)).toEqual(["missing-recovery"]);
    expect(findings[0]?.reason).toContain("coin()");
    expectClean(`
      refusalEnvelope({
        status: flag ? "usage" : "refused",
        code: "valid.code",
        message: "Blocked",
        recovery: flag ? "" : "Run mstar status snapshot",
      });
    `, ENGINE);
  });

  test("scans parameterized refusal wrappers that have no same-file callsite", () => {
    expectClasses(`
      export function refuse(message: string) {
        return refusalEnvelope({ status: "refused", code: "", message });
      }
    `, ["missing-cause-code", "missing-recovery"], "packages/engine/src/exported-wrapper.ts");
  });

  test("separates a stable predicate identifier after an intervening assignment", () => {
    const findings = scanSource(`
      let flag = false;
      refusalEnvelope({
        status: flag ? "usage" : "refused",
        code: "valid.code",
        message: (flag = true) ? "Changed" : "Unchanged",
        recovery: flag ? "" : "Run mstar status snapshot",
      });
    `, ENGINE);
    expect(classes(findings)).toEqual(["missing-recovery"]);
    expect(findings[0]?.reason).toContain("flag = true");
  });

  test("proves recovery text from a same-file string helper with declared-safe placeholders", () => {
    expectClean(`
      function unboundRecovery(state: string, workflow: string): string {
        switch (state) {
          case "paused":
            return \`Resume the lifecycle first with mstar workflow lifecycle --workflow \${workflow} --status running, then retry mstar session run --workflow \${workflow} --role coordinator <argv>.\`;
          case "unregistered":
            return "Start the iteration with mstar status snapshot.";
          default:
            return "Inspect the binding state with mstar status snapshot.";
        }
      }
      refusalEnvelope({ command: "session.run", status: "refused", code: "session.run-unbound", message: "Unbound",
        recovery: unboundRecovery(state, workflow) });
    `);
  });

  test("proves a fallback recovery chain of literal and placeholder-template branches", () => {
    expectClean(`
      const holderList = "a, b";
      const recovery = flag ? \`Add every listed session (\${holderList}) and retry.\` : undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: recovery ?? (flag ? "Run mstar status snapshot." : "Start a new lifecycle with mstar status snapshot.") });
    `);
  });

  test("expands a declared closed-value interpolation over every value", () => {
    expectClean(`
      const verbUsage = flag ? "worktree verify" : "run status";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --run <id>.\` });
    `);
    expectClasses(`
      const verbUsage = flag ? "worktree verify" : "run status";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --bogus.\` });
    `, ["unreachable-recovery"]);
  });

  test("resolves a nearer verbUsage const beside a parameter", () => {
    expectClean(`
      function scoped(verbUsage: string) {
        {
          const verbUsage = "run status";
          refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Rerun mstar \${verbUsage} --run=<id>\` });
        }
      }
    `);
  });

  test("fails closed when a destructured parameter shadows a declared value", () => {
    expectClasses(`
      const verbUsage = flag ? "worktree verify" : "run status";
      function scoped({ verbUsage }: { verbUsage: string }) {
        refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked",
          recovery: \`Rerun mstar \${verbUsage} --run <id>.\` });
      }
    `, ["missing-recovery"]);
  });

  test("resolves a declared interpolation through its lexical immutable binding", () => {
    expectClasses(`
      let verbUsage = "worktree verify";
      verbUsage = "worktree bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --run <id>.\` });
    `, ["missing-recovery"]);
    expectClasses(`
      const verbUsage = "worktree verify --bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar \${verbUsage} --run <id>.\` });
    `, ["unreachable-recovery"]);
  });

  test("keeps failing recovery text whose interpolation is not a declared-safe placeholder", () => {
    expectClasses(`
      function dynamicRecovery(code: string): string {
        return buildRecovery(code);
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Run mstar status snapshot \${argv.join(" ")}\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: dynamicRecovery(code) });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Run mstar status snapshot \${flag ? "one" : "two"}\` });
    `, ["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("keeps failing a helper return whose interpolation is computed", () => {
    expectClasses(`
      function interpolatedRecovery(argv: string[]): string {
        return \`Run mstar status snapshot \${argv.join(" ")}\`;
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: interpolatedRecovery(argv) });
    `, ["missing-recovery"]);
  });

  test("keeps failing a shadowed helper that shares the proven helper's name", () => {
    expectClasses(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar verify status --run=\${workflow}.\`;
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
    `, ["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("keeps failing uninitialized, destructured and catch-clause shadows of the proven helper", () => {
    expectClasses(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar verify status --run=\${workflow}.\`;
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
    `, ["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("keeps failing a named function expression that reuses the proven helper's name", () => {
    expectClasses(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar verify status --run=\${workflow}.\`;
      }
      const localRecovery = function provenRecovery(flag: boolean): string {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: provenRecovery(flag) });
        return flag ? "" : provenRecovery(false);
      };
    `, ["missing-recovery"]);
  });

  test("keeps failing a class expression whose own name reuses the proven helper's name", () => {
    expectClasses(`
      function provenRecovery(workflow: string): string {
        return \`Rerun mstar verify status --run=\${workflow}.\`;
      }
      const Local = class provenRecovery {
        static refusal(flag: boolean) {
          refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
            recovery: provenRecovery(flag) });
        }
      };
    `, ["missing-recovery"]);
  });

  test("fails every interpolation outside the declared-safe identifier set", () => {
    expectClasses(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar verify status --run=\${userInput}.\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar verify status --run=\${someLocalVar}.\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar verify status --run=\${obj.field}.\` });
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar verify status --run=\${workflow}.\` });
    `, ["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("proves concatenated recovery text only when both operands are provable", () => {
    expectClean(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: \`Rerun mstar verify status --run=\${workflow}. \` + "Then retry." });
    `);
    expectClasses(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: "Run mstar status snapshot " + buildSuffix() });
    `, ["missing-recovery"]);
  });

  test("requires both operands of a coalescing recovery to be provable", () => {
    expectClean(`
      const chosen = flag ? \`Rerun mstar verify status --run=\${workflow}.\` : undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: chosen ?? "Run mstar status snapshot." });
    `);
    expectClasses(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: dynamic() ?? "Run mstar status snapshot." });
    `, ["missing-recovery"]);
    expectClasses(`
      const chosen = flag ? "Run mstar status snapshot." : undefined;
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: "Register the workflow first." ?? chosen });
    `, ["missing-recovery"]);
  });

  test("proves a wrapper recovery from its call-site argument and fails a dynamic one", () => {
    const findings = scanSource(`
      function refused(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "Run mstar status snapshot." });
      }
      function outer(runtimeRecovery: string) {
        refused(runtimeRecovery);
      }
      refused("Start the iteration with mstar status snapshot.");
    `, COMMANDS);
    expect(classes(findings)).toEqual(["missing-recovery"]);
    expect(findings[0]?.line).toBe(7);
  });

  test("keeps failing a recovery whose undefined is shadowed by a binding", () => {
    expectClasses(`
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
    `, ["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("distinguishes an empty string from a nullish recovery", () => {
    expect(recoveryScan(`"" ?? "Run mstar status snapshot."`)).toEqual(["missing-recovery"]);
    expect(recoveryScan(`"" || "Run mstar status snapshot."`)).toEqual([]);
    expect(recoveryScan(`"   " ?? "Run mstar status snapshot."`)).toEqual(["missing-recovery"]);
    expect(recoveryScan(`(flag ? "" : undefined) ?? "Run mstar status snapshot."`)).toEqual(["missing-recovery"]);
    expect(recoveryScan(`(flag ? "" : "Run mstar status snapshot.") || "Start the iteration with mstar status snapshot."`)).toEqual([]);
  });

  test("keeps a helper's parameters out of the caller's wrapper bindings", () => {
    expectClasses(`
      function helper(recovery: string): string {
        return recovery;
      }
      function refused(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: helper(dynamicRecovery()) });
      }
      refused("Run mstar status snapshot.");
      function literalHelper(unused: string): string {
        return "Start the iteration with mstar status snapshot.";
      }
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: literalHelper(dynamicRecovery()) });
    `, ["missing-recovery"]);
  });

  test("keeps a whitespace-only arm from being masked by a sibling arm's text", () => {
    expect(recoveryScan(`(flag ? "Run mstar status snapshot." : "   ") ?? "Run mstar status snapshot."`)).toEqual(["missing-recovery"]);
    expect(recoveryScan(`(flag ? "Run mstar status snapshot." : "   ") || "Run mstar status snapshot."`)).toEqual(["missing-recovery"]);
    expect(recoveryScan(`(flag ? "Run mstar status snapshot." : "Start the iteration with mstar status snapshot.") ?? "Run mstar status snapshot."`)).toEqual([]);
  });

  test("fails closed on an omitted wrapper recovery argument (deliberate limitation)", () => {
    expectClasses(`
      function refused(command: string, code: string, message: string, details?: Record<string, unknown>, recovery?: string) {
        return refusalEnvelope({ command, status: "refused", code, exitCode: 1, message, details: details ?? {},
          recovery: recovery ?? "Run mstar status snapshot." });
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
    `, ["missing-recovery", "missing-recovery", "missing-recovery"]);
  });

  test("proves a let binding only while no write resolves to that declaration", () => {
    expect(scan(`let recovery = "Run mstar status snapshot."; recovery = dynamicRecovery(); ${refuseRecovery("recovery")}`)).toEqual(["missing-recovery"]);
    expect(scan(`let untouched = "Run mstar status snapshot."; ${refuseRecovery("untouched")}`)).toEqual([]);
    expect(scan(`var hoisted = "Run mstar status snapshot."; ${refuseRecovery("hoisted")}`)).toEqual([]);
    expect(scan(`let looped = "Run mstar status snapshot."; for (looped of [""]) { noop(); } ${refuseRecovery("looped")}`)).toEqual(["missing-recovery"]);
    expect(scan(`const stable = "Run mstar status snapshot."; ${refuseRecovery("stable")}`)).toEqual([]);
  });

  test("proves a declaration only after its initializer runs", () => {
    expect(scan(`function f() { ${refuseRecovery("hoisted")} var hoisted = "Run mstar status snapshot."; }`)).toEqual(["missing-recovery"]);
    expect(scan(`function f() { var hoisted = "Run mstar status snapshot."; ${refuseRecovery("hoisted")} }`)).toEqual([]);
    expect(scan(`function f() { ${refuseRecovery("tdz")} let tdz = "Run mstar status snapshot."; }`)).toEqual(["missing-recovery"]);
  });

  test("resolves a repeated var to the nearest preceding declaration", () => {
    expect(scan(`var recovery = "Run mstar status snapshot."; for (var recovery of [""]) { noop(); } ${refuseRecovery("recovery")}`)).toEqual(["missing-recovery"]);
    expect(scan(`function f() { ${refuseRecovery("recovery")} var recovery = "Run mstar status snapshot."; }`)).toEqual(["missing-recovery"]);
    expect(scan(`var recovery = "Run mstar status snapshot."; var recovery = "Start the iteration with mstar status snapshot."; ${refuseRecovery("recovery")}`)).toEqual([]);
    expect(scan(`var recovery = "Run mstar status snapshot."; recovery = dynamicRecovery(); var recovery = "Start the iteration with mstar status snapshot."; ${refuseRecovery("recovery")}`)).toEqual([]);
  });

  test("fails closed when a mutable binding is captured and written anywhere", () => {
    expectClasses(`
      let recovery = "Run mstar status snapshot.";
      function helper(): string { return recovery; }
      recovery = "";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: helper() });
    `, ["missing-recovery"]);
  });

  test("keeps an earlier initializer through a bare redeclaration", () => {
    expect(scan(`var recovery = "Run mstar status snapshot."; var recovery; ${refuseRecovery("recovery")}`)).toEqual([]);
    expect(scan(`let recovery = "Run mstar status snapshot."; recovery = dynamicRecovery(); ${refuseRecovery("recovery")}`)).toEqual(["missing-recovery"]);
  });

  test("a catch binding shadows an outer var and proves nothing", () => {
    expectClasses(`
      var recovery = "Run mstar status snapshot.";
      try { throw ""; } catch (recovery) {
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery });
      }
    `, ["missing-recovery"]);
  });

  test("a wrapper call-site binding still proves inside a catch block", () => {
    expectClean(`
      function refused(recovery?: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "Run mstar status snapshot." });
      }
      var recovery = "Run mstar status snapshot.";
      try { throw ""; } catch (recovery) {
        refused("Start the iteration with mstar status snapshot.");
      }
    `);
  });

  test("terminates on a self-referential call-site field", () => {
    const findings = scanSource(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      fail({ code: facts.code });
      fail({ message: facts.message });
    `, ENGINE);
    expect(findings.length).toBeGreaterThan(0);
  });

  test("a loop-local binding does not invalidate an outer one", () => {
    expect(scan(`const recovery = "Run mstar status snapshot."; for (const recovery of ["x"]) { noop(); } ${refuseRecovery("recovery")}`)).toEqual([]);
    expect(scan(`let recovery = "Run mstar status snapshot."; for (recovery of ["x"]) { noop(); } ${refuseRecovery("recovery")}`)).toEqual(["missing-recovery"]);
    expect(scan(`let recovery = "Run mstar status snapshot."; for (const recovery of [""]) { ${refuseRecovery("recovery")} }`)).toEqual(["missing-recovery"]);
    expect(scan(`var recovery = "Run mstar status snapshot."; var recovery; ${refuseRecovery("recovery")}`)).toEqual([]);
  });

  test("tracks writes by declaration, not by name or member access", () => {
    expect(scan(`let recovery = "Run mstar status snapshot."; cache[recovery] = value; ${refuseRecovery("recovery")}`)).toEqual([]);
    expect(scan(`let recovery = "Run mstar status snapshot."; obj.recovery = ""; ${refuseRecovery("recovery")}`)).toEqual([]);
    expect(scan(`
      function first() {
        let recovery = "Run mstar status snapshot.";
        return ${refuseRecovery("recovery")}
      }
      function second() {
        let recovery = "Run mstar status snapshot.";
        recovery = dynamicRecovery();
        return ${refuseRecovery("recovery")}
      }
    `)).toEqual(["missing-recovery"]);
  });

  test("fails closed on a property access even from a const object", () => {
    const findings = scanSource(`
      const facts = { recovery: "Run mstar status snapshot." };
      const alias = facts;
      alias.recovery = "";
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: facts.recovery });
      function refused(input: { recovery?: string }) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: input.recovery ?? "Run mstar status snapshot." });
      }
      refused(facts);
    `, COMMANDS);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every(({ classification }) => classification === "missing-recovery")).toBe(true);
  });

  test("does not resolve an inner parameter to an outer const of the same name", () => {
    const scanCall = (call: string) => scanClasses(`
      const recovery = "Run mstar status snapshot.";
      function refused(recovery: string) {
        return refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
          recovery: recovery ?? "Run mstar status snapshot." });
      }
      ${call}
    `);
    expect(scanCall("refused(dynamicRecovery());")).toEqual(["missing-recovery"]);
    expect(scanCall(`refused("Run mstar verify status --run=p.");`)).toEqual([]);
  });

  test("reads error-wrapper fields from an inline object literal only", () => {
    const scanCall = (call: string) => scanClasses(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      const facts = { code: "", message: "Use mstar nonexistent --bad" };
      ${call}
    `, ENGINE);
    expect(scanCall(`fail({ code: "", message: "Use mstar nonexistent --bad" });`)).toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scanCall(`fail({ code: "valid.code", message: "Run mstar status snapshot." });`)).toEqual([]);
    expect(scanCall("fail(facts);")).toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scanCall(`fail({ code: "valid.code", message: "Run mstar status snapshot.", ...{ code: "", message: "Use mstar nonexistent --bad" } });`)).toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scanCall(`fail({ code: "valid.code", code: "", message: "Use mstar nonexistent --bad" });`)).toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scanCall(`fail({ ["code"]: "", message: "Use mstar nonexistent --bad" });`)).toEqual(["missing-cause-code", "unreachable-recovery"]);
    expect(scanCall(`fail({ code: "valid.code", message: badMessage() });`)).toEqual(["unreachable-recovery"]);
  });

  test("checks every message arm and only proves a const message", () => {
    const scanSourceEngine = (source: string) => scanClasses(source, ENGINE);
    expect(scanSourceEngine(`new CoordinationError("valid.code", flag ? "Run mstar status snapshot." : "Use mstar nonexistent --bad");`)).toEqual(["unreachable-recovery"]);
    expect(scanSourceEngine(`new CoordinationError("valid.code", flag ? "Run mstar status snapshot." : "Run mstar verify status --run=p.");`)).toEqual([]);
    expect(scanSourceEngine(`let message = "Run mstar status snapshot."; message = "Use mstar nonexistent --bad"; new CoordinationError("valid.code", message);`)).toEqual(["unreachable-recovery"]);
    expect(scanSourceEngine(`const message = "Run mstar status snapshot."; new CoordinationError("valid.code", message);`)).toEqual([]);
    expect(scanSourceEngine(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      fail({ code: "valid.code", message: flag ? "Run mstar status snapshot." : "Use mstar nonexistent --bad" });
    `)).toEqual(["unreachable-recovery"]);
    expect(scanSourceEngine(`new CoordinationError("valid.code", flag ? "Use mstar nonexistent --bad" : dynamicMessage());`)).toEqual(["unreachable-recovery"]);
    expect(scanSourceEngine(`
      function fail(facts: { code: string; message: string }) {
        return new CoordinationError(facts.code, facts.message);
      }
      fail({ code: "valid.code", message: flag ? "Run mstar status snapshot." : dynamicMessage() });
    `)).toEqual(["unreachable-recovery"]);
    expect(scanSourceEngine(`new CoordinationError("valid.code", flag ? "Run mstar status snapshot." : dynamicMessage());`)).toEqual(["unreachable-recovery"]);
    expect(scanSourceEngine(`
      function run() {
        const undefined = "Use mstar nonexistent --bad";
        return new CoordinationError("valid.code", undefined);
      }
    `)).toEqual(["unreachable-recovery"]);
  });

  test("carries the union shape through a resolved binding", () => {
    const scanSourceEngine = (source: string) => scanClasses(source, ENGINE);
    expect(scanSourceEngine(`
      const message = flag ? "Run mstar status snapshot." : dynamicMessage();
      new CoordinationError("valid.code", message);
    `)).toEqual(["unreachable-recovery"]);
    expect(scanSourceEngine(`
      const message = flag ? "Run mstar status snapshot." : "Start the iteration with mstar status snapshot.";
      new CoordinationError("valid.code", message);
    `)).toEqual([]);
  });

  test("a stale allowlist entry reports its tracking issue and refresh action", () => {
    const snippet = `refusalEnvelope({ code: "x.bad" })`;
    const finding = findingAt(1);
    const signature = signatureFor("missing-recovery", finding.file, snippet);
    const result = applyAllowlist([finding], [allowEntry(signature, 2, "SYNTH-STALE-COHORT")], "/repo");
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
    const overflow = applyAllowlist([finding, { ...finding, line: 2 }], [allowEntry(signature, 1, "SYNTH-STALE-COHORT")], "/repo");
    expect(formatStaleAllowlist(overflow.stale)).toContain("set expectedCount to the observed count (2) after confirming the extra occurrence");
    expect(exitCodeFor(result.findings, result.stale)).toBe(1);
  });
});

describe("structured refusal proof soundness regressions", () => {
  test("does not borrow recovery across const-spread branches", () => {
    expectClasses(`
      const refusal = { code: "x.blocked", message: "Blocked",
        ...(flag ? { recovery: "Run mstar status snapshot" } : {}) };
      refusalEnvelope({ ...refusal, status: "refused" });
    `, ["missing-recovery"], ENGINE);
    expectClean(`
      const refusal = { code: "x.blocked", message: "Blocked", recovery: "Run mstar status snapshot" };
      refusalEnvelope({ ...refusal, status: "refused" });
    `, ENGINE);
  });

  test("builds and checks each conditional array-spread join separately", () => {
    expectClasses(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: [...(flag ? ["Run mstar status snapshot"] : [])].filter(Boolean).join("; ") });
    `, ["missing-recovery"], ENGINE);
    expectClean(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: [...(flag ? ["Run mstar status snapshot"] : ["Run mstar run status --run r1"])].filter(Boolean).join("; ") });
    `, ENGINE);
    expectClasses(`
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked",
        recovery: [...(flag ? ["Run mstar run status --bogus"] : ["Run mstar status snapshot"])].filter(Boolean).join("; ") });
    `, ["unreachable-recovery"], ENGINE);
  });

  test("preserves next fields in const spreads", () => {
    expectClasses(`
      const refusal = { code: "x.blocked", message: "Blocked", recovery: "Run mstar status snapshot", next: continuation() };
      refusalEnvelope({ ...refusal, status: "refused" });
    `, ["unreachable-recovery"], ENGINE);
    expectClasses(`
      const RETRY = [["mstar", "status", "snapshot"]];
      const refusal = { code: "x.blocked", message: "Blocked", recovery: "Run mstar status snapshot", next: RETRY };
      refusalEnvelope({ ...refusal, status: "refused" });
    `, ["unreachable-recovery"], ENGINE);
  });

  test("keeps call-result properties and typeof nullish branches unproven", () => {
    expectClasses(`
      function facts() { return { recovery: "" }; }
      const result = facts();
      refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery: result.recovery });
      function nullable(details: { recovery?: string }) {
        const recovery = typeof details.recovery === "string" ? details.recovery : undefined;
        refusalEnvelope({ command: "x", status: "refused", code: "x.blocked", message: "Blocked", recovery });
      }
    `, ["missing-recovery", "missing-recovery"], ENGINE);
  });
});

describe("retired CLI runtime scan", () => {
  test("flags retired commands in runtime string and template literals", () => {
    const findings = scanRetiredCliCommands(
      'const a = "Run `mstar plan prepare`.";\nconst b = `Use mstar store init`;',
      "packages/dsh/src/fixture.ts",
    );
    expect(findings.map((finding) => finding.snippet)).toEqual(["mstar plan prepare", "mstar store init"]);
    expect(findings.map((finding) => finding.line)).toEqual([1, 2]);
    expect(findings.every((finding) => finding.classification === "unreachable-recovery")).toBe(true);
  });

  test("ignores live commands, comments and identifiers", () => {
    const source = [
      "// mstar plan prepare is only mentioned in a comment",
      'const live = "Run `mstar status snapshot`.";',
      "const identifier = mstarWorkflowName;",
    ].join("\n");
    expect(scanRetiredCliCommands(source, "packages/omp/src/fixture.ts")).toEqual([]);
  });

  test("scans all six runtime packages", () => {
    expect([...REFUSAL_SCAN_ROOTS]).toEqual([
      "packages/engine/src",
      "packages/commands/src",
      "packages/cli/src",
      "packages/dsh/src",
      "packages/omp/src",
      "packages/opencode-v2/src",
    ]);
  });
});
