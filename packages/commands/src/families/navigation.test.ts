import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindArgv, recoverArgv, scopedArgv, scopedNext, statusRead, statusReadThen, terminalRepairStep } from "./navigation.js";
import { getExecutionEntryCommandDefinitions } from "./execution-entries.js";
import { workflowRefusedNext } from "./workflow.impl.js";

const cwd = process.cwd();
const flagSession = { cwd, sessionId: "flag-session", sessionIdSource: "flag" as const };

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "navigation-"));
  roots.push(root);
  return root;
}

function harnessRoot(): string {
  const root = tempRoot();
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  mkdirSync(join(root, ".mstar"));
  return root;
}

function withinRoot<T>(root: string, fn: () => T): T {
  const previous = process.cwd();
  try {
    process.chdir(root);
    return fn();
  } finally {
    process.chdir(previous);
  }
}

describe("scopedArgv", () => {
  test("appends the flag-supplied session id and the harness", () => {
    expect(scopedArgv(["mstar", "plan", "prepare"], { ...flagSession, harness: "/tmp/harness" }))
      .toEqual(["mstar", "plan", "prepare", "--session-id", "flag-session", "--harness", "/tmp/harness"]);
  });

  test("leaves an env-supplied or absent session id out", () => {
    expect(scopedArgv(["mstar", "plan", "show"], { cwd, sessionId: "env-session", sessionIdSource: "env" }))
      .toEqual(["mstar", "plan", "show"]);
    expect(scopedArgv(["mstar", "plan", "show"], { cwd }))
      .toEqual(["mstar", "plan", "show"]);
  });

  test("does not repeat a selector the argv already names", () => {
    expect(scopedArgv(["mstar", "workflow", "resume", "--workflow", "wf", "--prior-session", "p", "--session-id", "<new-session-id>"], { ...flagSession, harness: "/tmp/harness" }))
      .toEqual(["mstar", "workflow", "resume", "--workflow", "wf", "--prior-session", "p", "--session-id", "<new-session-id>", "--harness", "/tmp/harness"]);
    expect(scopedArgv(["mstar", "plan", "prepare", "--harness", "<root>"], { ...flagSession, harness: "/tmp/harness" }))
      .toEqual(["mstar", "plan", "prepare", "--harness", "<root>", "--session-id", "flag-session"]);
  });

  test("names the identity only where the destination declares the selector", () => {
    // see packages/commands/src/families/navigation.ts (SESSION_SELECTOR_VERBS):
    // `store upgrade` and `store collaboration activate` declare no session
    // selector; a copy-runnable continuation must not carry one.
    expect(scopedArgv(["mstar", "store", "upgrade", "--operator", "<name>"], flagSession))
      .toEqual(["mstar", "store", "upgrade", "--operator", "<name>"]);
    expect(scopedArgv(["mstar", "store", "collaboration", "activate", "--harness", "/tmp/harness"], flagSession))
      .toEqual(["mstar", "store", "collaboration", "activate", "--harness", "/tmp/harness"]);
    // see packages/commands/src/families/issue.ts (issue show declares no --session-id):
    // the root is copied, the identity is not.
    expect(scopedArgv(["mstar", "issue", "show", "--id", "issue-1"], { ...flagSession, harness: "/tmp/harness" }))
      .toEqual(["mstar", "issue", "show", "--id", "issue-1", "--harness", "/tmp/harness"]);
  });

  test("names the addressed harness on `mstar status validate` too", () => {
    // see packages/commands/src/families/status.ts (status.validate --harness)
    expect(scopedArgv(["mstar", "status", "validate"], { ...flagSession, harness: "/tmp/harness" }))
      .toEqual(["mstar", "status", "validate", "--session-id", "flag-session", "--harness", "/tmp/harness"]);
    expect(scopedArgv(["mstar", "status", "show"], { cwd, harness: "/tmp/harness" }))
      .toEqual(["mstar", "status", "show", "--harness", "/tmp/harness"]);
  });

  test("resolves a relative harness against the invocation cwd for the next process", () => {
    const root = harnessRoot();
    const foreign = tempRoot();
    // A continuation runs in a fresh process: the relative root must not be re-resolved
    // against whatever cwd that shell uses.
    // see packages/commands/src/families/navigation.ts (scopedArgv)
    withinRoot(foreign, () => {
      expect(scopedArgv(["mstar", "plan", "show"], { cwd: root, harness: ".mstar" }))
        .toEqual(["mstar", "plan", "show", "--harness", join(root, ".mstar")]);
      expect(scopedNext([["mstar", "plan", "show"]], { cwd: root, harness: ".mstar" }))
        .toEqual([["mstar", "plan", "show", "--harness", join(root, ".mstar")]]);
    });
  });

  test("omits an unresolvable named root instead of publishing a rootless continuation", () => {
    // An empty named root in a non-git cwd cannot resolve; a rootless copy would read
    // whatever store the next shell discovers.
    // see packages/commands/src/families/navigation.ts (namedHarness)
    const foreign = tempRoot();
    expect(scopedArgv(["mstar", "status", "validate"], { cwd: foreign, harness: "" }))
      .toEqual(["mstar", "status", "validate"]);
    expect(scopedNext([["mstar", "status", "validate"]], { cwd: foreign, harness: "" })).toBeUndefined();
  });
});

describe("terminalRepairStep", () => {
  test("never advertises a terminal write when the gap facts are unknown", () => {
    // A command commit integrated before its engine publication sees no
    // `promotionGaps`: unknown admissibility is not permission to write.
    // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded promotionGaps)
    expect(terminalRepairStep(undefined)).toBe("escalate");
    expect(terminalRepairStep({ cause: "already-recorded", members: ["merge"] })).toBe("escalate");
    expect(terminalRepairStep({ members: ["compound"] })).toBe("escalate");
    // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded promotionGaps):
    // malformed gap facts are not an empty (repairable) list.
    expect(terminalRepairStep({ members: ["merge"], promotionGaps: "none" })).toBe("escalate");
  });

  test("advertises the repair its recorded members and remaining gaps allow", () => {
    expect(terminalRepairStep({ members: ["merge"], promotionGaps: [] })).toBe("retry");
    expect(terminalRepairStep({ members: ["compound"], promotionGaps: [] })).toBe("discard");
    // see packages/engine/src/domains/workflow/execution-discard.ts (promotionGapDisposition):
    // a remaining non-delivery gap blocks every write, including the discard.
    expect(terminalRepairStep({ members: ["merge"], promotionGaps: ["plans[row-a].status is 'Todo', not 'Done'"] })).toBe("escalate");
    expect(terminalRepairStep({ members: ["compound"], promotionGaps: ["plans[row-a].status is 'Todo', not 'Done'"] })).toBe("escalate");
    // see packages/commands/src/families/navigation.ts (terminalRepairStep):
    // unknown member facts prove no repair either.
    expect(terminalRepairStep({ promotionGaps: [] })).toBe("escalate");
  });
});

describe("scopedNext", () => {
  test("keeps an absent continuation absent", () => {
    expect(scopedNext(undefined, flagSession)).toBeUndefined();
  });

  test("scopes every argv of a continuation", () => {
    expect(scopedNext([["mstar", "status", "validate"], ["mstar", "plan", "prepare"]], { ...flagSession, harness: "/tmp/harness" }))
      .toEqual([
        ["mstar", "status", "validate", "--session-id", "flag-session", "--harness", "/tmp/harness"],
        ["mstar", "plan", "prepare", "--session-id", "flag-session", "--harness", "/tmp/harness"],
      ]);
  });
});

describe("statusRead", () => {
  test("publishes the caller's fallback when the call names no harness", () => {
    expect(statusRead({ cwd }, ["mstar", "plan", "show"]))
      .toEqual([["mstar", "plan", "show"]]);
  });

  test("reads the resolved root the call names, including the process root", () => {
    const root = harnessRoot();
    expect(statusRead({ cwd: root, harness: ".mstar" }, ["mstar", "plan", "show"]))
      .toEqual([["mstar", "status", "validate", "--harness", join(root, ".mstar")]]);
  });

  test("resolves a named harness lexically against the invocation cwd", () => {
    const root = harnessRoot();
    const named = join(root, "named-root");
    expect(statusRead({ cwd: root, harness: "named-root" }, ["mstar", "plan", "show"]))
      .toEqual([["mstar", "status", "validate", "--harness", named]]);
  });

  test("reads another named root at its resolved absolute path", () => {
    const root = harnessRoot();
    const other = tempRoot();
    expect(statusRead({ cwd: root, harness: other }, ["mstar", "plan", "show"]))
      .toEqual([["mstar", "status", "validate", "--harness", other]]);
  });

  test("classifies the named harness against the invocation cwd, not the process cwd", () => {
    const processRoot = harnessRoot();
    const invocation = tempRoot();
    withinRoot(processRoot, () => {
      expect(statusRead({ cwd: invocation, harness: ".mstar" }, ["mstar", "plan", "show"]))
        .toEqual([["mstar", "status", "validate", "--harness", join(invocation, ".mstar")]]);
    });
  });
});

describe("status read root-unresolved handling", () => {
  test("an unresolved named root yields undefined instead of a fallback status read", async () => {
    const root = tempRoot();
    expect(statusRead({ cwd: root, harness: "" }, ["mstar", "status", "validate"])).toBeUndefined();
    expect(statusReadThen({ cwd: root, harness: "" }, ["mstar", "workflow", "evidence", "--workflow", "wf-1"])).toBeUndefined();
    const next = await workflowRefusedNext(
      "workflow.resume",
      "execution.stale-token",
      { workflow_id: "wf-1" },
      "wf-1",
      { context: { cwd: root } as never, harness: "" },
      undefined,
    );
    expect(next).toBeUndefined();
  });
});

describe("statusReadThen", () => {
  test("publishes the scoped re-read followed by the scoped retry", () => {
    const root = harnessRoot();
    expect(statusReadThen({ cwd: root, harness: ".mstar" }, ["mstar", "workflow", "evidence", "--workflow", "wf-1"]))
      .toEqual([
        ["mstar", "status", "validate", "--harness", join(root, ".mstar")],
        ["mstar", "workflow", "evidence", "--workflow", "wf-1", "--harness", join(root, ".mstar")],
      ]);
  });

  test("keeps the bare status read when the call names no root", () => {
    expect(statusReadThen({ cwd }, ["mstar", "workflow", "evidence"])).toEqual([
      ["mstar", "status", "validate"],
      ["mstar", "workflow", "evidence"],
    ]);
  });
});

describe("bindArgv", () => {
  test("names a replacement identity only when one is supplied", () => {
    expect(bindArgv("wf-1")).toEqual(["mstar", "workflow", "resume", "--workflow", "wf-1"]);
    expect(bindArgv("wf-1", "<session-id>"))
      .toEqual(["mstar", "workflow", "resume", "--workflow", "wf-1", "--session-id", "<session-id>"]);
  });
});

describe("recoverArgv", () => {
  test("carries the prior holder and the operator's own proof document", () => {
    expect(recoverArgv("wf-1", "prior-session")).toEqual([
      "mstar", "workflow", "resume", "--workflow", "wf-1", "--recover",
      "--prior-session", "prior-session", "--reason", "<text>", "--operation", "<id>",
      "--attestation", "<absolute-attestation.json>",
    ]);
  });

  test("emits only options accepted by the workflow.resume parser", () => {
    const resume = getExecutionEntryCommandDefinitions().find((definition) => definition.id === "workflow.resume");
    expect(resume).toBeDefined();
    if (resume === undefined) return;
    const optionKeys = new Map(
      resume.cli.options.map((option) => [option.flags.split(" ")[0]!, option.key]),
    );
    const argv = recoverArgv("wf-1", "prior-session");
    expect(argv.slice(0, 3)).toEqual(["mstar", ...resume.cli.path]);
    const parsedInput: Record<string, unknown> = {};
    for (let i = 3; i < argv.length; i += 1) {
      const token = argv[i]!;
      const key = optionKeys.get(token);
      expect(key, `workflow.resume missing option ${token}`).toBeDefined();
      if (token === "--recover") {
        parsedInput[key!] = true;
      } else {
        parsedInput[key!] = argv[i + 1];
        i += 1;
      }
    }
    expect(resume.input.safeParse(parsedInput).success).toBe(true);
  });
});
