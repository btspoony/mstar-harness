import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import ts from "typescript5";
import { extractCliGrammar, type CliGrammar } from "./lint-refusal-quality";
import { applyManualMarkers, CORE_WORKFLOW_FAMILIES, run, scanCoreOptionHelp, scanDeclaredCapabilities, scanRecoveryText } from "./lint-help-reachability";

const ENGINE = "packages/engine/src/fixture.ts";
const COMMANDS = "packages/commands/src/fixture.ts";
const liveGrammar = extractCliGrammar();
const classes = (findings: readonly { classification: string }[]) => findings.map(({ classification }) => classification);

describe("help reachability lint", () => {
  const grammar = {
    verbs: new Set(["workflow", "workflow recover-coordinator"]),
    flagsByVerb: new Map([
      ["workflow", new Set(["--resume"])],
      ["workflow recover-coordinator", new Set(["--attestation"])],
    ]),
    optionsByVerb: new Map([
      ["workflow", [{ flags: ["--resume"], required: false, takesValue: false }]],
      ["workflow recover-coordinator", [{ flags: ["--attestation"], required: false, takesValue: true }]],
    ]),
  };
  const interpolationGrammar = {
    ...grammar,
    verbs: new Set([...grammar.verbs, "worktree verify", "worktree check"]),
    flagsByVerb: new Map([...grammar.flagsByVerb, ["worktree verify", new Set(["--plan"])], ["worktree check", new Set(["--plan"])]]),
    optionsByVerb: new Map([...grammar.optionsByVerb, ["worktree verify", [{ flags: ["--plan"], required: false, takesValue: true }]], ["worktree check", [{ flags: ["--plan"], required: false, takesValue: true }]]]),
  };
  const envelope = (recovery: string) => `refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: ${JSON.stringify(recovery)} });`;
  const engineFindings = (source: string, g: CliGrammar = grammar) => scanRecoveryText(source, ENGINE, g);
  const engineClasses = (source: string, g: CliGrammar = grammar) => classes(engineFindings(source, g));
  const commandClasses = (source: string, g: CliGrammar = grammar) => classes(scanRecoveryText(source, COMMANDS, g));
  const expectEngineUnreachable = (source: string) => expect(engineClasses(source)).toEqual(["capability-unreachable"]);
  const expectEngineClean = (source: string) => expect(engineClasses(source)).toEqual([]);

  test("recovery naming an existing verb and flag passes", () => {
    expectEngineClean(envelope("Run mstar workflow --resume"));
  });

  test("recovery naming a missing verb or flag reports capability-unreachable", () => {
    expectEngineUnreachable(envelope("Run mstar workflow --bogus"));
  });

  test("checks a literal CLI reference without an action word", () => {
    expect(commandClasses(envelope("mstar missing-command --bad"))).toEqual(["capability-unreachable"]);
  });

  test("rejects an unsupported child after a valid parent verb", () => {
    expect(classes(scanRecoveryText(envelope("mstar workflow nonexistent"), COMMANDS, { verbs: new Set(["workflow"]), flagsByVerb: new Map([["workflow", new Set<string>()]]) }))).toEqual(["capability-unreachable"]);
  });

  test("rejects an invalid explicit command after a valid explicit command", () => {
    expect(commandClasses(envelope("Run mstar workflow --resume; or run mstar nonexistent --bad"))).toEqual(["capability-unreachable"]);
  });

  test("finds unsupported recovery through a shorthand field", () => {
    expectEngineUnreachable(`const recovery = "Run mstar nonexistent --bad"; refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery });`);
  });

  test("finds unsupported recovery through conditional literal spread fields", () => {
    expectEngineUnreachable(`refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", ...(enabled ? { recovery: "Run mstar nonexistent --bad" } : {}) });`);
  });

  test("a declared verb and flag absent from the help grammar are reported", () => {
    const source = `const definition = { cli: { path: ["workflow", "launch"], options: [{ flags: "--bogus" }] } };`;
    expect(classes(scanDeclaredCapabilities(source, COMMANDS, grammar))).toEqual(["capability-unreachable", "capability-unreachable"]);
  });

  test("a supported declaration and conforming recovery are a clean control", () => {
    const source = `const definition = { cli: { path: ["workflow"], options: [{ flags: "--resume" }] } }; ${envelope("Run mstar workflow --resume")}`;
    expect([...scanDeclaredCapabilities(source, COMMANDS, grammar), ...scanRecoveryText(source, COMMANDS, grammar)]).toEqual([]);
  });

  test("uses the longest nested command and its flags", () => {
    expectEngineClean(envelope("supply workflow recover-coordinator --attestation <file>"));
  });

  test("rejects unsupported commands in mixed recovery alternatives", () => {
    expectEngineUnreachable(envelope("Run mstar workflow --resume; or run nonexistent --bad"));
  });

  test("accepts a supported positional argument", () => {
    const positionalGrammar = {
      verbs: new Set(["schema"]), flagsByVerb: new Map([["schema", new Set<string>()]]),
      positionalsByVerb: new Map([["schema", [{ key: "type", required: false, variadic: false }]]]),
    };
    expect(commandClasses(envelope("Run mstar schema ExampleType"), positionalGrammar)).toEqual([]);
  });

  test("a declaration using the extracted grammar is reachable", () => {
    const verb = liveGrammar.verbs.values().next().value as string;
    const flag = liveGrammar.flagsByVerb.get(verb)?.values().next().value;
    const options = flag ? `options: [{ flags: ${JSON.stringify(flag)} }]` : "options: []";
    const definition = `const definition = { cli: { path: ${JSON.stringify(verb.split(" "))}, ${options} } };`;
    expect(scanDeclaredCapabilities(definition, COMMANDS, liveGrammar)).toEqual([]);
  });

  test("checks every conditional spread recovery alternative", () => {
    expectEngineUnreachable(`refusalEnvelope({ code: "NO_STATE", message: "Cannot continue", ...(enabled ? { recovery: "Run mstar nonexistent --bad" } : { recovery: "Run mstar workflow --resume" }) });`);
  });

  test("classifies recovery prose that names no supported operation as a manual escape", () => {
    const findings = engineFindings(envelope("Delete .mstar/state.json manually"));
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toMatch(/manual-escape/i);
  });

  test("rejects a boolean flag spelled with a value in the extracted grammar", () => {
    for (const recovery of [
      "Run mstar issue move --discard true --id <id> --file <capture.json> --actor project-manager",
      "Run mstar issue move --discard= --id <id> --file <capture.json> --actor project-manager",
    ]) {
      const findings = scanRecoveryText(envelope(recovery), COMMANDS, liveGrammar);
      expect(classes(findings)).toEqual(["capability-unreachable"]);
      expect(findings[0]?.reason).toMatch(/boolean flag --discard/);
    }
    expect(commandClasses(envelope("Run mstar issue move --discard --id <id> --file <capture.json> --actor project-manager"), liveGrammar)).toEqual([]);
  });

  test("rejects a required option left without a value by the `--` terminator", () => {
    const findings = scanRecoveryText(envelope("Run mstar worktree register --workflow --"), COMMANDS, liveGrammar);
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toMatch(/option value for --workflow/);
  });

  test("checks a next argv entry beside a valid recovery", () => {
    const source = (next: string) => `refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Run mstar status validate", next: [${next}] });`;
    const findings = scanRecoveryText(source('["mstar", "plan", "status", "--workflow", "wf", "--bogus"]'), COMMANDS, liveGrammar);
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toMatch(/unsupported option --bogus/);
    expect(commandClasses(source('["mstar", "status", "validate"]'), liveGrammar)).toEqual([]);
  });

  test("checks a next argv value that is a prose connector without truncating it", () => {
    const source = (next: string) => `refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Run mstar status validate", next: [${next}] });`;
    // see scripts/lint-help-reachability.ts (nextArgvEntries)
    const findings = scanRecoveryText(source('["mstar", "plan", "findings-cleanup", "for", "--bogus"]'), COMMANDS, liveGrammar);
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toMatch(/unsupported option --bogus/);
  });

  test("treats `--` in a next argv entry as the terminator, not an option or operand", () => {
    const source = (next: string) => `refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Run mstar status validate", next: [${next}] });`;
    // see scripts/lint-refusal-quality.ts (commandFailure)
    const bare = scanRecoveryText(source('["mstar", "session", "run", "--workflow", "wf", "--"]'), COMMANDS, liveGrammar);
    expect(bare.map(({ reason }) => reason)).toEqual([expect.stringMatching(/missing a required positional argument/)]);
    expect(commandClasses(source('["mstar", "session", "run", "--workflow", "wf", "--", "--bogus"]'), liveGrammar)).toEqual([]);
  });

  test("the repository gate rejects an invalid next argv entry", () => {
    const root = mkdtempSync(join(tmpdir(), "help-reachability-next-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "next.ts"), `refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Run mstar status validate", next: [["mstar", "plan", "status", "--workflow", "wf", "--bogus"]] });`);
    const output: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => output.push(args.join(" "));
    try {
      expect(run(["--json"], { root, dirs: ["src"] })).toBe(1);
      const parsed = JSON.parse(output.join("\n")) as { findings: { reason: string }[] };
      expect(parsed.findings.map(({ reason }) => reason)).toEqual([expect.stringMatching(/unsupported option --bogus/)]);
    } finally {
      console.log = originalLog;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("accepts Commander's built-in help flag in extracted grammar", () => {
    expect([...liveGrammar.flagsByVerb.values()].every((flags) => flags.has("--help"))).toBe(true);
    expect(engineClasses(envelope("Run mstar status validate --help"), liveGrammar)).toEqual([]);
  });

  test("rejects recovery missing a required positional argument", () => {
    const positionalGrammar = {
      verbs: new Set(["status findings-cleanup"]),
      flagsByVerb: new Map([["status findings-cleanup", new Set<string>()]]),
      positionalsByVerb: new Map([["status findings-cleanup", [{ key: "planId", required: true, variadic: false }]]]),
    };
    expect(engineClasses(envelope("Run mstar status findings-cleanup"), positionalGrammar)).toEqual(["capability-unreachable"]);
  });

  test("counts required positionals after option values", () => {
    const positionalGrammar = {
      verbs: new Set(["status findings-cleanup"]),
      flagsByVerb: new Map([["status findings-cleanup", new Set(["--harness"])]]),
      positionalsByVerb: new Map([["status findings-cleanup", [{ key: "planId", required: true, variadic: false }]]]),
      optionsByVerb: new Map([["status findings-cleanup", [{ flags: ["--harness"], required: false, takesValue: true }]]]),
    };
    expect(engineClasses(envelope("Run mstar status findings-cleanup --harness /tmp plan-1"), positionalGrammar)).toEqual([]);
  });

  test("empty structured recovery is classified as unreachable", () => {
    expectEngineUnreachable(`refusalEnvelope({ code: "NO_STATE", message: "Cannot continue", recovery: "" });`);
  });

  test("checks both direct conditional recovery values", () => {
    expectEngineUnreachable(`refusalEnvelope({ code: "NO_STATE", message: "Cannot continue", recovery: enabled ? "Run mstar nonexistent" : "Run mstar status validate" });`);
  });

  test("rejects missing required options and values but accepts the complete option", () => {
    for (const recovery of ["Run mstar persist get review", "Run mstar persist get review --key"]) {
      const finding = scanRecoveryText(envelope(recovery), ENGINE, liveGrammar);
      expect(classes(finding)).toEqual(["capability-unreachable"]);
      expect(finding[0]?.reason).toMatch(/missing required option/i);
    }
    expect(classes(scanRecoveryText(envelope("Run mstar persist get review --key k"), ENGINE, liveGrammar))).toEqual([]);
  });

  test("validates flags after prose connectors rather than truncating them", () => {
    expect(engineClasses(envelope("Run mstar status validate and then --xyz"), liveGrammar)).toEqual(["capability-unreachable"]);
  });

  test("resolves recovery identifiers in function and nested block scopes", () => {
    expect(engineClasses(`
      function first() {
        const recovery = "Run mstar workflow nonexistent";
        return refusalEnvelope({ code: "NO_STATE", message: "No state", recovery });
      }
      function second() {
        const recovery = "Run mstar workflow --resume";
        return refusalEnvelope({ code: "NO_STATE", message: "No state", recovery });
      }
      function nested() {
        const recovery = "Run mstar workflow --resume";
        {
          const recovery = "Run mstar workflow missing-child";
          return refusalEnvelope({ code: "NO_STATE", message: "No state", recovery });
        }
      }
    `)).toEqual(["capability-unreachable", "capability-unreachable"]);
  });

  test("checks one-level refusal wrapper reachability at the call site", () => {
    expectEngineUnreachable(`
      function refused(recovery: string) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery });
      }
      refused("Run mstar nonexistent");
    `);
  });

  test("expands a declared closed-value interpolation and checks every value", () => {
    const source = `const verbUsage = flag ? "worktree verify" : "worktree check";
      refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Blocked", recovery: \`Rerun mstar \${verbUsage} --plan <plan-id>.\` });`;
    expect(commandClasses(source, interpolationGrammar)).toEqual([]);
    expect(commandClasses(source.replace("--plan", "--bogus"), interpolationGrammar)).toEqual(["capability-unreachable"]);
  });

  test("fails closed for a mutable interpolation binding", () => {
    const source = `let cmd = "worktree check";
      cmd = "worktree bogus";
      refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Blocked", recovery: \`Rerun mstar \${cmd} --plan <plan-id>.\` });`;
    const findings = scanRecoveryText(source, COMMANDS, interpolationGrammar);
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toContain("unresolved runtime substitution");
  });

  test("bounds an oversized interpolation expansion", () => {
    const source = `const verbUsage = flag ? "worktree verify" : "worktree check";
      refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Blocked", recovery: \`\${verbUsage}\${verbUsage}\${verbUsage}\${verbUsage}\${verbUsage}\${verbUsage}\` });`;
    expect(commandClasses(source)).toContain("capability-unreachable");
  });

  test("fails closed for a parameter-shadowed named interpolation", () => {
    const source = `const verbUsage = flag ? "worktree verify" : "worktree check";
      function scoped(verbUsage: string) {
        refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Blocked", recovery: \`mstar \${verbUsage} --plan <plan-id>.\` });
      }`;
    const findings = scanRecoveryText(source, COMMANDS, grammar);
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toContain("unresolved runtime substitution");
  });

  test("fails closed on a self-referential named interpolation", () => {
    expect(commandClasses(`const verbUsage = flag ? verbUsage : "worktree check";
      refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Blocked", recovery: \`mstar \${verbUsage} --plan <plan-id>.\` });`)).toEqual(["capability-unreachable"]);
  });

  test("fails closed for a bare mutable recovery", () => {
    expect(commandClasses(`
      let cmd = "mstar worktree verify";
      refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: cmd });
    `)).toEqual(["capability-unreachable"]);
  });

  test("fails closed when a wrapper receives a mutable recovery argument", () => {
    expect(commandClasses(`
      let cmd = "mstar worktree check --bogus";
      function refuse(recovery: string) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery });
      }
      refuse(cmd);
    `)).toEqual(["capability-unreachable"]);
  });

  test("fails closed when a parameter shadows a bare recovery binding", () => {
    expect(commandClasses(`
      const cmd = "mstar worktree check";
      function scoped({ cmd }: { cmd: string }) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: cmd });
      }
    `)).toEqual(["capability-unreachable"]);
  });

  test("fails closed when a destructured parameter shadows a declared value", () => {
    expect(commandClasses(`
      const verbUsage = flag ? "worktree verify" : "worktree check";
      function scoped({ verbUsage }: { verbUsage: string }) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked",
          recovery: \`Rerun mstar \${verbUsage} --plan <plan-id>.\` });
      }
    `)).toEqual(["capability-unreachable"]);
  });

  test("rejects runtime substitutions in otherwise-supported recovery templates", () => {
    const findings = engineFindings('refusalEnvelope({ code: "NO_STATE", message: "Blocked", recovery: `Run mstar workflow --resume ${flag}` });');
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toContain("unresolved runtime substitution — advertised command is not statically provable");
  });

  test("rejects coordination messages whose command contains a runtime substitution", () => {
    const findings = engineFindings('new CoordinationError("NO_STATE", `Use mstar status validate ${flag}`);');
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toContain("unresolved runtime substitution — advertised command is not statically provable");
  });

  test("rejects runtime suffixes in concatenated coordination commands", () => {
    const findings = engineFindings('new CoordinationError("NO_STATE", "Use mstar status validate " + flag);');
    expect(classes(findings)).toEqual(["capability-unreachable"]);
    expect(findings[0]?.reason).toContain("unresolved runtime substitution — advertised command is not statically provable");
  });

  test("validates declared positional choices and accepts a valid choice", () => {
    const invalid = scanRecoveryText(envelope("Run mstar persist get nonsense --key k"), ENGINE, liveGrammar);
    expect(classes(invalid)).toEqual(["capability-unreachable"]);
    expect(invalid[0]?.reason).toContain("positional value is not in declared choices");
    expect(classes(scanRecoveryText(envelope("Run mstar persist get review --key k"), ENGINE, liveGrammar))).toEqual([]);
  });

  test("prefers a relay parameter over an enclosing const binding", () => {
    const source = `
      const cmd = "Run mstar nonexistent";
      function relay(cmd: string) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${cmd}\` });
      }
      relay("workflow");
    `;
    expectEngineClean(source);
    const nested = `
      function factory() {
        const cmd = "Run mstar nonexistent";
        function relay(cmd: string) {
          return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${cmd}\` });
        }
        relay("workflow");
      }
    `;
    const nestedFindings = engineFindings(nested);
    expect(classes(nestedFindings)).toEqual(["capability-unreachable"]);
    expect(nestedFindings[0]?.reason).toContain("unresolved runtime substitution");
  });

  test("resolves a nearer verbUsage const declared beside the parameter", () => {
    expectEngineClean(`
      function scoped(verbUsage: string) {
        {
          const verbUsage = "workflow";
          return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Rerun mstar \${verbUsage} --resume\` });
        }
      }
    `);
  });

  test("prefers a nearer block const captured by a parameterless relay", () => {
    expectEngineClean(`
      function outer(cmd: string) {
        {
          const cmd = "workflow";
          function relay() {
            return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${cmd}\` });
          }
          relay();
        }
      }
    `);
  });

  test("defers an exported const-arrow wrapper's parameter", () => {
    expectEngineClean(`
      export const refuse = (verb: string) => refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${verb}\` });
    `);
  });

  test("reports a literal wrapper violation once despite its call site", () => {
    expectEngineUnreachable(`
      function refuse() {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: "Run mstar nonexistent" });
      }
      refuse();
    `);
  });

  test("resolves a nested const shadow of the wrapper parameter", () => {
    expectEngineClean(`
      export function refuse(verb: string) {
        {
          const verb = "workflow";
          return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${verb}\` });
        }
      }
    `);
  });

  test("fails closed when a declared-then-assigned local shadows the wrapper parameter", () => {
    expectEngineUnreachable(`
      export function refused(verb: string) {
        let verb: string;
        verb = "workflow";
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${verb} --resume\` });
      }
    `);
  });

  test("fails closed when a nested block shadows the deferred wrapper parameter", () => {
    expectEngineUnreachable(`
      export function refused(verb: string) {
        {
          let verb = "workflow";
          return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${verb} --resume\` });
        }
      }
    `);
  });

  test("fails closed for a mutable alias of a deferred parameter", () => {
    expectEngineUnreachable(`
      export function refused(verb: string) {
        let cmd = \`Run mstar \${verb} --resume\`;
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: cmd });
      }
    `);
  });

  test("follows an angle-bracket assertion alias to its deferred parameter", () => {
    expectEngineClean(`
      export function refused(verb: string) {
        const cmd = <string>\`Run mstar \${verb} --resume\`;
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: cmd });
      }
    `);
  });

  test("defers a parameter-derived recovery alias like its inline template", () => {
    expectEngineClean(`
      export function refused(verb: string) {
        const cmd = \`Run mstar \${verb} --resume\`;
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: cmd });
      }
    `);
    expectEngineClean(`
      export function refused(verb: string) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: \`Run mstar \${verb} --resume\` });
      }
    `);
    expectEngineUnreachable(`
      export function refused(verb: string) {
        const cmd = "Run mstar nonexistent";
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: cmd });
      }
    `);
  });

  test("checks an exported wrapper's literal recovery", () => {
    expectEngineUnreachable(`
      export function refused() {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: "Run mstar nonexistent" });
      }
    `);
    expectEngineClean(`
      export function refused() {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery: "Run mstar workflow --resume" });
      }
    `);
  });

  test("counts a qualified same-file wrapper call as its call site", () => {
    expectEngineUnreachable(`
      const recovery = "Run mstar workflow --resume";
      function refused(recovery: string) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery });
      }
      const api = { refused };
      api.refused("Run mstar nonexistent");
    `);
  });

  test("leaves an exported wrapper without same-file calls to its callers", () => {
    expectEngineClean(`
      const recovery = "Run mstar workflow --resume";
      export function refused(recovery: string) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery });
      }
    `);
  });

  test("uses wrapper call-site arguments instead of shadowed outer recovery declarations", () => {
    expectEngineUnreachable(`
      const recovery = "Run mstar workflow --resume";
      function refused(recovery: string) {
        return refusalEnvelope({ code: "NO_STATE", status: "refused", message: "Blocked", recovery });
      }
      refused("Run mstar nonexistent");
    `);
  });
});

describe("manual-recovery marker", () => {
  const grammar = { verbs: new Set<string>(), flagsByVerb: new Map<string, Set<string>>() };
  const site = (marker = "") => `${marker ? `${marker}\n` : ""}refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Correct the reported file path and retry." });`;
  const marked = (source: string) => applyManualMarkers(ts.createSourceFile(ENGINE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS), source, scanRecoveryText(source, ENGINE, grammar));
  const markedClasses = (source: string) => classes(marked(source));

  test("accepts a non-empty manual marker on the site's own line or the line above", () => {
    for (const source of [
      site("// reachability: manual — legacy layout migration has no CLI retry verb"),
      site() + " // reachability: manual — legacy layout migration has no CLI retry verb",
    ]) {
      const findings = marked(source);
      expect(classes(findings)).toEqual(["manual-recovery"]);
      expect(findings[0]?.reason).toBe("legacy layout migration has no CLI retry verb");
    }
  });

  test("reports an empty or whitespace manual reason as a violation", () => {
    const findings = marked(site("// reachability: manual —   "));
    expect(classes(findings)).toEqual(["invalid-manual-marker"]);
    expect(findings[0]?.reason).toBe("manual marker requires a non-empty reason");
  });

  test("does not authorize marker text inside a string literal or a block comment", () => {
    for (const source of [
      `refusalEnvelope({ command: "x", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "// reachability: manual — diagnostic" });`,
      `/* // reachability: manual — diagnostic */\n${site()}`,
    ]) {
      expect(markedClasses(source)).toEqual(["capability-unreachable"]);
    }
  });

  test("does not treat multiline block-comment continuations or template text as markers", () => {
    for (const source of [
      `/*\n// reachability: manual — diagnostic */\n${site()}`,
      `const note = \`example\n// reachability: manual — diagnostic\`;\n${site()}`,
    ]) {
      expect(markedClasses(source)).toEqual(["capability-unreachable"]);
    }
  });

  test("authorizes only the marked site when an unmarked sibling lacks a reachable recovery", () => {
    const source = `${site("// reachability: manual — legacy layout migration has no CLI retry verb")}\nrefusalEnvelope({ command: "y", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Correct the reported file path and retry." });`;
    const classifications = markedClasses(source);
    expect(classifications.filter((value) => value === "manual-recovery")).toHaveLength(1);
    expect(classifications.filter((value) => value === "capability-unreachable")).toHaveLength(1);
  });

  test("a trailing marker binds to its own line only, never the sibling below", () => {
    const source = `${site()} // reachability: manual — legacy layout migration has no CLI retry verb\nrefusalEnvelope({ command: "y", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Correct the reported file path and retry." });`;
    const classifications = markedClasses(source);
    expect(classifications.filter((value) => value === "manual-recovery")).toHaveLength(1);
    expect(classifications.filter((value) => value === "capability-unreachable")).toHaveLength(1);
  });

  test("two refusals on one line are distinct sites; one marker authorizes one of them", () => {
    const call = (command: string) => `refusalEnvelope({ command: "${command}", status: "refused", code: "NO_STATE", exitCode: 1, message: "Cannot continue", recovery: "Correct the reported file path and retry." })`;
    const source = `${call("x")}; ${call("y")}; // reachability: manual — legacy layout migration has no CLI retry verb`;
    const classifications = markedClasses(source);
    expect(classifications.filter((value) => value === "manual-recovery")).toHaveLength(1);
    expect(classifications.filter((value) => value === "capability-unreachable")).toHaveLength(1);
    expect(marked(source)[1]?.classification).toBe("manual-recovery");
  });

  test("two adjacent markers authorize two sites independently", () => {
    const source = `${site("// reachability: manual — first site")}\n${site("// reachability: manual — second site")}`;
    const findings = marked(source);
    expect(classes(findings)).toEqual(["manual-recovery", "manual-recovery"]);
    expect(findings.map(({ reason }) => reason)).toEqual(["first site", "second site"]);
  });

  test("reports the manual recoveries separately, exits 0, and keeps them out of findings", async () => {
    const root = mkdtempSync(join(tmpdir(), "help-reachability-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "marked.ts"), site("// reachability: manual — legacy layout migration has no CLI retry verb"));
    const output: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => output.push(args.join(" "));
    try {
      const exitCode = run(["--json"], { root, dirs: ["src"] });
      const parsed = JSON.parse(output.join("\n")) as { findings: unknown[]; manualRecoveries: { reason: string }[] };
      expect(exitCode).toBe(0);
      expect(parsed.findings).toHaveLength(0);
      expect(parsed.manualRecoveries).toHaveLength(1);
      expect(parsed.manualRecoveries[0]?.reason).toBe("legacy layout migration has no CLI retry verb");
      output.length = 0;
      const textExit = run([], { root, dirs: ["src"] });
      expect(textExit).toBe(0);
      expect(output.join("\n")).toContain("0 violations; 1 manual recoveries");
      expect(output.join("\n")).toContain("manual recovery (authorized)");
    } finally {
      console.log = originalLog;
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an empty manual reason keeps the file at exit 1", () => {
    const root = mkdtempSync(join(tmpdir(), "help-reachability-"));
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "invalid.ts"), site("// reachability: manual —   "));
    const originalLog = console.log;
    console.log = () => {};
    try {
      expect(run(["--json"], { root, dirs: ["src"] })).toBe(1);
    } finally {
      console.log = originalLog;
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("core workflow option help ratchet", () => {
  test("fails when a core workflow option omits help text", () => {
    const findings = scanCoreOptionHelp([
      { id: "plan.run", cli: { path: ["plan", "run"], options: [{ key: "planFile", flags: "--plan-file <value>" }] } },
      { id: "roles.dispatch", cli: { path: ["roles", "dispatch"], options: [{ key: "assignment", flags: "--assignment <path>" }] } },
    ]);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.file).toBe("packages/commands/src/families/execution-entries.ts");
    expect(findings[0]?.classification).toBe("capability-unreachable");
    expect(findings[0]?.reason).toContain("plan run");
    expect(findings[0]?.reason).toContain("planFile");
    expect(findings[0]?.reason).toContain("--plan-file <value>");
    expect(findings[0]?.reason).toContain("Fix hint:");
    expect(findings[1]?.file).toBe("packages/commands/src/families/validation.ts");
    expect(findings[1]?.reason).toContain("roles dispatch");
  });

  test("fails when a core workflow option uses blank or raw-key help text", () => {
    const findings = scanCoreOptionHelp([
      {
        id: "verify.record",
        cli: {
          path: ["verify", "record"],
          options: [
            { key: "attemptId", flags: "--attempt-id <id>", help: "   " },
            { key: "planFile", flags: "--plan-file <abs-path>", help: "planFile" },
          ],
        },
      },
    ]);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.reason).toContain("attemptId");
    expect(findings[1]?.reason).toContain("raw option key");
    expect(findings[1]?.reason).toContain("planFile");
  });

  test("passes descriptive help text across core workflow families", () => {
    const findings = scanCoreOptionHelp(
      [...CORE_WORKFLOW_FAMILIES].map((family) => ({
        id: `${family}.demo`,
        cli: {
          path: [family, "demo"],
          options: [{ key: "planFile", flags: "--plan-file <value>", help: "Path to the plan document." }],
        },
      })),
    );
    expect(findings).toEqual([]);
  });

  test("ignores non-core families without option help text", () => {
    const findings = scanCoreOptionHelp([
      { id: "doctor", cli: { path: ["doctor"], options: [{ key: "target", flags: "--target <host>" }] } },
    ]);
    expect(findings).toEqual([]);
  });

  test("run returns exit 1 when injected core definitions lack option help", () => {
    const root = mkdtempSync(join(tmpdir(), "help-reachability-core-"));
    mkdirSync(join(root, "src"));
    const output: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => output.push(args.join(" "));
    try {
      const code = run(["--json"], {
        root,
        dirs: ["src"],
        definitions: [{ id: "pr.checks", cli: { path: ["pr", "checks"], options: [{ key: "pr", flags: "--pr <n>" }] } }],
      });
      expect(code).toBe(1);
      const parsed = JSON.parse(output.join("\n")) as { findings: { reason: string }[] };
      expect(parsed.findings).toHaveLength(1);
      expect(parsed.findings[0]?.reason).toContain("pr checks");
    } finally {
      console.log = originalLog;
      rmSync(root, { recursive: true, force: true });
    }
  });
});
