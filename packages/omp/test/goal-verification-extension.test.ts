import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Extension, ExtensionActions, ExtensionContext, ExtensionContextActions } from "@oh-my-pi/pi-coding-agent";
import { ExtensionRunner, loadExtensionFromFactory } from "@oh-my-pi/pi-coding-agent/extensibility/extensions";
import { ExtensionRuntime } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/loader";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";

const pluginsModule = await import("@oh-my-pi/pi-coding-agent/extensibility/plugins");
let pluginSettings: unknown = {};
let pluginSettingsUnreadable = false;
mock.module("@oh-my-pi/pi-coding-agent/extensibility/plugins", () => ({
  ...pluginsModule,
  getPluginSettings: async () => {
    if (pluginSettingsUnreadable) throw new Error("plugin settings unreadable");
    return pluginSettings as Record<string, unknown>;
  },
}));
// see packages/commands/test/uncoded-family-failures.test.ts — mock.module must register before the extension module loads.
const { default: goalVerificationFactory } = await import("../src/extensions/goal-verification");

const SCRATCH: string[] = [];

afterEach(() => {
  pluginSettings = {};
  pluginSettingsUnreadable = false;
});

afterAll(() => {
  for (const dir of SCRATCH.splice(0)) rmSync(dir, { recursive: true, force: true });
  mock.module("@oh-my-pi/pi-coding-agent/extensibility/plugins", () => pluginsModule);
});

function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  SCRATCH.push(dir);
  return dir;
}

function buildRepo(): { root: string; main: string; plans: string } {
  const root = scratchDir("omp-goal-verification-repo-");
  const main = join(root, "main");
  mkdirSync(main, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: main, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "fixture@example.invalid"], { cwd: main, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "fixture"], { cwd: main, stdio: "ignore" });
  writeFileSync(join(main, "README.md"), "fixture\n");
  execFileSync("git", ["add", "README.md"], { cwd: main, stdio: "ignore" });
  execFileSync("git", ["commit", "-qm", "init"], { cwd: main, stdio: "ignore" });
  const plans = join(main, ".mstar", "plans");
  mkdirSync(plans, { recursive: true });
  return { root, main, plans };
}

function planDocument(fields: Record<string, string>): string {
  return ["---", ...Object.entries(fields).map(([key, value]) => `${key}: ${value}`), "---", "", "# Fixture Plan", ""].join("\n");
}

function writePlan(dir: string, name: string, fields: Record<string, string>): string {
  const path = join(dir, name);
  writeFileSync(path, planDocument(fields));
  return path;
}

const CONFIRMED_FIELDS = {
  goal_contract_revision: "r1",
  goal_contract_confirmed_revision: "r1",
  goal_contract_confirmation: "owner-confirmed",
} as const;

type StubModel = { provider: string; id: string };

const COORDINATOR: StubModel = { provider: "anthropic", id: "claude-coordinator" };
const SLOW: StubModel = { provider: "anthropic", id: "claude-slow" };
const SAME_FAMILY_VERIFIER: StubModel = { provider: "anthropic", id: "claude-verifier" };
const OTHER_FAMILY_VERIFIER: StubModel = { provider: "openai", id: "gpt-verifier" };
const MANUAL: StubModel = { provider: "google", id: "gemini-manual" };

function resolver(entries: ReadonlyArray<readonly [string, StubModel | undefined]>): (spec: string) => StubModel | undefined {
  const map = new Map(entries);
  return (spec) => map.get(spec);
}

type Harness = {
  extension: Extension;
  setModelCalls: StubModel[];
  resolvedSpecs: string[];
  current: () => StubModel | undefined;
  setCurrent: (model: StubModel | undefined) => void;
  setModelResult: (value: boolean | Error) => void;
  context: (overrides?: {
    cwd?: string;
    sessionId?: string;
    kind?: "main" | "sub";
    current?: StubModel | null;
  }) => ExtensionContext;
  handler: (eventName: string) => (event: unknown, ctx: ExtensionContext) => Promise<unknown>;
};

async function createHarness(options: {
  cwd?: string;
  resolveModel?: (spec: string) => StubModel | undefined;
  current?: StubModel | null;
  setModelResult?: boolean | Error;
} = {}): Promise<Harness> {
  const cwd = options.cwd ?? scratchDir("omp-goal-verification-cwd-");
  const sessionDir = join(cwd, "sessions");
  mkdirSync(sessionDir, { recursive: true });
  const sessionManager = SessionManager.create(cwd, sessionDir);
  const runtime = new ExtensionRuntime();
  const extension = await loadExtensionFromFactory(
    goalVerificationFactory,
    cwd,
    new EventBus(),
    runtime,
    "mstar-harness-goal-verification",
  );
  const runner = new ExtensionRunner([extension], runtime, cwd, sessionManager, {} as unknown as ModelRegistry);

  let currentModel: StubModel | undefined = options.current === undefined ? COORDINATOR : options.current ?? undefined;
  const setModelCalls: StubModel[] = [];
  const resolvedSpecs: string[] = [];
  let setModelOutcome: boolean | Error = options.setModelResult ?? true;
  const resolveModel = options.resolveModel ?? resolver([["@slow", SLOW]]);
  const trackedResolve = (spec: string) => {
    resolvedSpecs.push(spec);
    return resolveModel(spec);
  };
  const unsupported = (name: string) => () => {
    throw new Error(`${name} must not be called by the goal-verification extension`);
  };

  const actions: ExtensionActions = {
    sendMessage: unsupported("sendMessage"),
    sendUserMessage: unsupported("sendUserMessage"),
    appendEntry: unsupported("appendEntry"),
    setLabel: unsupported("setLabel"),
    getActiveTools: unsupported("getActiveTools"),
    getAllTools: () => [],
    setActiveTools: unsupported("setActiveTools"),
    getCommands: unsupported("getCommands"),
    setModel: async (model) => {
      if (setModelOutcome instanceof Error) throw setModelOutcome;
      const stub = model as unknown as StubModel;
      setModelCalls.push(stub);
      if (!setModelOutcome) return false;
      currentModel = stub;
      return true;
    },
    getThinkingLevel: unsupported("getThinkingLevel"),
    setThinkingLevel: unsupported("setThinkingLevel"),
    getSessionName: unsupported("getSessionName"),
    setSessionName: unsupported("setSessionName"),
  };
  const contextActions: ExtensionContextActions = {
    getModel: () => currentModel as never,
    isIdle: () => true,
    abort: () => {},
    hasPendingMessages: () => false,
    shutdown: () => {},
    getContextUsage: () => undefined,
    compact: async () => {},
    getSystemPrompt: () => [],
    getSkills: () => [],
    setSkillHidden: async () => {},
  };
  runner.initialize(actions, contextActions, undefined, undefined, "tui");

  const context: Harness["context"] = (overrides = {}) => {
    const current = "current" in overrides ? () => overrides.current ?? undefined : () => currentModel;
    return {
      cwd: overrides.cwd ?? cwd,
      agent: { kind: overrides.kind ?? "main", id: "Main", name: "main", depth: 0 },
      sessionManager: { getSessionId: () => overrides.sessionId ?? "session-1" },
      models: {
        list: () => [],
        current,
        resolve: (spec: string) => trackedResolve(spec) as never,
        family: (model: never) => (model as unknown as StubModel).provider,
      },
    } as unknown as ExtensionContext;
  };

  return {
    extension,
    setModelCalls,
    resolvedSpecs,
    current: () => currentModel,
    setCurrent: (model) => {
      currentModel = model;
    },
    setModelResult: (value) => {
      setModelOutcome = value;
    },
    context,
    handler: (eventName) => {
      const handlers = extension.handlers.get(eventName) ?? [];
      if (handlers.length !== 1) throw new Error(`expected one ${eventName} handler, got ${handlers.length}`);
      return handlers[0]!;
    },
  };
}

async function spawnVerifier(
  harness: Harness,
  options: { agent?: string; patterns?: string[]; ctx?: ExtensionContext } = {},
): Promise<Record<string, unknown> | undefined> {
  const result = await harness.handler("before_subagent_spawn")(
    {
      type: "before_subagent_spawn",
      agent: options.agent ?? "verifier",
      invocationKind: "task",
      patterns: options.patterns ?? [],
    },
    options.ctx ?? harness.context(),
  );
  return result as Record<string, unknown> | undefined;
}

async function readPrepareSkill(harness: Harness, ctx?: ExtensionContext): Promise<void> {
  const result = await harness.handler("tool_call")(
    { type: "tool_call", toolCallId: "prepare-read", toolName: "read", input: { path: "skill://mstar-prepare" } },
    ctx ?? harness.context(),
  );
  expect(result).toBeUndefined();
}

async function inputPrepareSkill(harness: Harness, text = "/skill:mstar-prepare", ctx?: ExtensionContext): Promise<void> {
  const result = await harness.handler("input")({ type: "input", text, source: "interactive" }, ctx ?? harness.context());
  expect(result).toBeUndefined();
}

async function emitTurnEnd(harness: Harness, ctx?: ExtensionContext): Promise<void> {
  const result = await harness.handler("turn_end")(
    { type: "turn_end", turnIndex: 0, message: { role: "assistant", content: [] }, toolResults: [] },
    ctx ?? harness.context(),
  );
  expect(result).toBeUndefined();
}

function expectVerifierEcho(result: Record<string, unknown> | undefined, patterns: readonly string[]): void {
  expect(result).toBeDefined();
  expect(Object.keys(result!).sort()).toEqual(["model", "note"]);
  expect(result!.model).toEqual([...patterns]);
  expect(result).not.toHaveProperty("block");
  expect(result).not.toHaveProperty("reason");
}

async function armedHarness(options: {
  resolveModel?: (spec: string) => StubModel | undefined;
  current?: StubModel | null;
  setModelResult?: boolean | Error;
  beforeHarness?: (repo: { root: string; main: string; plans: string }) => void;
} = {}): Promise<{ repo: { root: string; main: string; plans: string }; harness: Harness }> {
  const { beforeHarness, ...harnessOptions } = options;
  const repo = buildRepo();
  beforeHarness?.(repo);
  const harness = await createHarness({ cwd: repo.main, ...harnessOptions });
  pluginSettings = { prepareSlow: true };
  return { repo, harness };
}

describe("goal-verification verifier family hint", () => {
  test("different-family configured candidate returns note with unchanged model echo and never calls setModel", async () => {
    const harness = await createHarness({
      resolveModel: resolver([["openai/gpt-verifier", OTHER_FAMILY_VERIFIER]]),
    });
    const patterns = ["openai/gpt-verifier"];
    const result = await spawnVerifier(harness, { patterns });

    expectVerifierEcho(result, patterns);
    expect(String(result!.note)).toContain("mstar goal-verification:");
    expect(String(result!.note).toLowerCase()).toContain("different");
    expect(String(result!.note).toLowerCase()).toContain("configured");
    expect(harness.setModelCalls).toEqual([]);
  });

  test("same-family configured candidate reports cross-family unavailable with unchanged model echo", async () => {
    const harness = await createHarness({
      resolveModel: resolver([["anthropic/claude-verifier", SAME_FAMILY_VERIFIER]]),
    });
    const patterns = ["anthropic/claude-verifier"];
    const result = await spawnVerifier(harness, { patterns });

    expectVerifierEcho(result, patterns);
    expect(String(result!.note)).toContain("cross-family unavailable");
    expect(harness.setModelCalls).toEqual([]);
  });

  test("unresolved verifier candidates report cross-family unavailable with unchanged model echo", async () => {
    const harness = await createHarness({ resolveModel: () => undefined });
    const patterns = ["missing/verifier"];
    const result = await spawnVerifier(harness, { patterns });

    expectVerifierEcho(result, patterns);
    expect(String(result!.note)).toContain("configured verifier candidate family is unresolved");
    expect(String(result!.note)).not.toContain("current model family is unresolved");
    expect(String(result!.note)).toContain("cross-family unavailable");
    expect(harness.setModelCalls).toEqual([]);
  });

  test("unavailable parent model reports parent-family-unresolved note with unchanged model echo", async () => {
    const harness = await createHarness({
      current: null,
      resolveModel: resolver([["openai/gpt-verifier", OTHER_FAMILY_VERIFIER]]),
    });
    const patterns = ["openai/gpt-verifier"];
    const result = await spawnVerifier(harness, { patterns });

    expectVerifierEcho(result, patterns);
    expect(String(result!.note)).toContain("this session's current model family is unresolved");
    expect(String(result!.note)).not.toContain("configured verifier candidate family is unresolved");
    expect(String(result!.note)).toContain("cross-family unavailable");
    expect(String(result!.note)).toContain("(candidate configuration, not the final selected model)");
    expect(harness.setModelCalls).toEqual([]);
  });

  test("multiple configured patterns are echoed in their original order", async () => {
    const harness = await createHarness({
      resolveModel: resolver([
        ["anthropic/claude-verifier", SAME_FAMILY_VERIFIER],
        ["openai/gpt-verifier", OTHER_FAMILY_VERIFIER],
      ]),
    });
    const patterns = ["anthropic/claude-verifier", "openai/gpt-verifier"];
    const result = await spawnVerifier(harness, { patterns });

    expectVerifierEcho(result, patterns);
    expect(String(result!.note).toLowerCase()).toContain("different");
    expect(harness.setModelCalls).toEqual([]);
  });

  test("default settings never substitute a cross-family verifier pattern or switch the session model", async () => {
    const harness = await createHarness({
      resolveModel: resolver([
        ["@slow", OTHER_FAMILY_VERIFIER],
        ["anthropic/claude-verifier", SAME_FAMILY_VERIFIER],
        ["openai/gpt-verifier", OTHER_FAMILY_VERIFIER],
      ]),
    });
    pluginSettings = {};
    const patterns = ["anthropic/claude-verifier", "openai/gpt-verifier"];
    const result = await spawnVerifier(harness, { patterns });

    expectVerifierEcho(result, patterns);
    expect(harness.setModelCalls).toEqual([]);
    expect(harness.current()).toEqual(COORDINATOR);
  });

  test("non-verifier agent returns no spawn result", async () => {
    const harness = await createHarness({
      resolveModel: resolver([["openai/gpt-verifier", OTHER_FAMILY_VERIFIER]]),
    });
    const result = await spawnVerifier(harness, { agent: "explore", patterns: ["openai/gpt-verifier"] });

    expect(result).toBeUndefined();
    expect(harness.setModelCalls).toEqual([]);
  });

  test("empty verifier patterns return no spawn result", async () => {
    const harness = await createHarness({
      resolveModel: resolver([["openai/gpt-verifier", OTHER_FAMILY_VERIFIER]]),
    });
    const result = await spawnVerifier(harness, { patterns: [] });

    expect(result).toBeUndefined();
    expect(harness.setModelCalls).toEqual([]);
  });

  test("registers no tools and only the declared event handlers", async () => {
    const harness = await createHarness();

    expect(harness.extension.tools.size).toBe(0);
    expect([...harness.extension.handlers.keys()].sort()).toEqual([
      "before_subagent_spawn",
      "input",
      "tool_call",
      "turn_end",
    ]);
  });
});

describe("goal-verification prepareSlow arming and Goal-confirmed handoff", () => {
  test("prepareSlow disabled, malformed, or unreadable is a silent no-op", async () => {
    const repo = buildRepo();
    const harness = await createHarness({ cwd: repo.main });

    for (const value of [{}, { prepareSlow: false }, { prepareSlow: "true" }, null, "malformed"]) {
      pluginSettings = value;
      await readPrepareSkill(harness);
    }
    pluginSettingsUnreadable = true;
    await readPrepareSkill(harness);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    pluginSettingsUnreadable = false;
    pluginSettings = { prepareSlow: false };
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([]);
    expect(harness.current()).toEqual(COORDINATOR);
  });

  test("default settings never resolve or switch to a cross-family @slow; explicit opt-in does", async () => {
    const repo = buildRepo();
    const harness = await createHarness({
      cwd: repo.main,
      resolveModel: resolver([["@slow", OTHER_FAMILY_VERIFIER]]),
    });

    for (const value of [{}, undefined]) {
      pluginSettings = value;
      await readPrepareSkill(harness);
      await inputPrepareSkill(harness);
      writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
      await emitTurnEnd(harness);
    }
    expect(harness.setModelCalls).toEqual([]);
    expect(harness.resolvedSpecs).not.toContain("@slow");
    expect(harness.current()).toEqual(COORDINATOR);

    pluginSettings = { prepareSlow: true };
    await readPrepareSkill(harness);
    expect(harness.setModelCalls).toEqual([OTHER_FAMILY_VERIFIER]);
    expect(harness.current()).toEqual(OTHER_FAMILY_VERIFIER);
  });

  test("top-level prepare read arms @slow once and repeated activation does not re-arm", async () => {
    const { harness } = await armedHarness();

    await readPrepareSkill(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
    expect(harness.current()).toEqual(SLOW);

    await readPrepareSkill(harness);
    await inputPrepareSkill(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
  });

  test("interactive /skill:mstar-prepare input arms the top-level session", async () => {
    const { harness } = await armedHarness();

    await inputPrepareSkill(harness, "/skill:mstar-prepare focus");
    expect(harness.setModelCalls).toEqual([SLOW]);
  });

  test("newly owner-confirmed plan restores the prior model once and clears pending", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
    writePlan(repo.plans, "plan-a.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
    expect(harness.current()).toEqual(COORDINATOR);

    writePlan(repo.plans, "plan-b.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("plan already owner-confirmed at arm time does not trigger until a new plan is confirmed", async () => {
    const { repo, harness } = await armedHarness({
      beforeHarness: (repo) => writePlan(repo.plans, "pre-confirmed.md", CONFIRMED_FIELDS),
    });

    await readPrepareSkill(harness);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);

    writePlan(repo.plans, "newly-confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("mismatched revisions and unconfirmed Goal Contracts do not trigger handoff", async () => {
    let mismatched = "";
    const { harness } = await armedHarness({
      beforeHarness: (repo) => {
        mismatched = writePlan(repo.plans, "plan.md", {
          goal_contract_revision: "r2",
          goal_contract_confirmed_revision: "r1",
          goal_contract_confirmation: "owner-confirmed",
        });
      },
    });

    await readPrepareSkill(harness);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);

    writeFileSync(
      mismatched,
      planDocument({
        goal_contract_revision: "r1",
        goal_contract_confirmed_revision: "r1",
        goal_contract_confirmation: "pending",
      }),
    );
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);

    writeFileSync(mismatched, planDocument(CONFIRMED_FIELDS));
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("manual model change cancels pending without restoring the prior model", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    harness.setCurrent(MANUAL);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);

    harness.setCurrent(SLOW);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
  });

  test("unresolved @slow is a silent no-op", async () => {
    const { repo, harness } = await armedHarness({ resolveModel: resolver([["@slow", undefined]]) });

    await readPrepareSkill(harness);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([]);
    expect(harness.current()).toEqual(COORDINATOR);
  });

  test("current model already at @slow does not arm", async () => {
    const { repo, harness } = await armedHarness({ current: SLOW });

    await readPrepareSkill(harness);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([]);
  });

  test("subagent session does not arm", async () => {
    const { repo, harness } = await armedHarness();
    const subCtx = harness.context({ kind: "sub" });

    await readPrepareSkill(harness, subCtx);
    await inputPrepareSkill(harness, "/skill:mstar-prepare", subCtx);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness, subCtx);

    expect(harness.setModelCalls).toEqual([]);
  });

  test("failed setModel(@slow) records no pending handoff", async () => {
    const { repo, harness } = await armedHarness({ setModelResult: false });

    await readPrepareSkill(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([SLOW]);
    expect(harness.current()).toEqual(COORDINATOR);
  });

  test("throwing setModel(@slow) is a silent no-op", async () => {
    const { repo, harness } = await armedHarness({ setModelResult: new Error("no credentials") });

    await readPrepareSkill(harness);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([]);
    expect(harness.current()).toEqual(COORDINATOR);
  });

  test("failed restore clears pending regardless of the boolean result", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    harness.setModelResult(false);
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
    expect(harness.current()).toEqual(SLOW);
    harness.setModelResult(true);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("session mismatch clears pending without changing models", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    writePlan(repo.plans, "confirmed.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness, harness.context({ sessionId: "other-session" }));
    expect(harness.setModelCalls).toEqual([SLOW]);

    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
  });

  test("missing control harness still switches to @slow and handoff stays a no-op", async () => {
    const root = scratchDir("omp-goal-verification-no-harness-");
    const main = join(root, "main");
    mkdirSync(main, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: main, stdio: "ignore" });
    const harness = await createHarness({ cwd: main });
    pluginSettings = { prepareSlow: true };

    await readPrepareSkill(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
  });

  test("newly owner-confirmed Layer 3 Anchor Bundle goal-contract.md restores the prior model once", async () => {
    let contractPath = "";
    const { repo, harness } = await armedHarness({
      beforeHarness: (repo) => {
        const bundleDir = join(repo.main, ".mstar", "notes", "2026-12-21", "sample-anchor");
        mkdirSync(bundleDir, { recursive: true });
        contractPath = join(bundleDir, "goal-contract.md");
        writeFileSync(
          contractPath,
          planDocument({
            goal_contract_revision: "r1",
            goal_contract_confirmed_revision: "r1",
            goal_contract_confirmation: "pending",
          }),
        );
      },
    });

    await readPrepareSkill(harness);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);

    writeFileSync(contractPath, planDocument(CONFIRMED_FIELDS));
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
    expect(harness.current()).toEqual(COORDINATOR);

    const secondBundle = join(repo.main, ".mstar", "notes", "2026-12-21", "second-anchor");
    mkdirSync(secondBundle, { recursive: true });
    writePlan(secondBundle, "goal-contract.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("documented body-only Anchor Bundle restores prior model", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    const bundleDir = join(repo.main, ".mstar", "notes", "2026-12-21", "body-only");
    mkdirSync(bundleDir, { recursive: true });
    writeFileSync(
      join(bundleDir, "goal-contract.md"),
      ["# Goal Contract (r1)", "", "**Confirmation**: owner-confirmed", ""].join("\n"),
    );
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
    expect(harness.current()).toEqual(COORDINATOR);
  });

  test("generic frontmatter Anchor Bundle restores prior model", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    const bundleDir = join(repo.main, ".mstar", "notes", "2026-12-21", "generic-fm");
    mkdirSync(bundleDir, { recursive: true });
    writePlan(bundleDir, "goal-contract.md", {
      revision: "r1",
      confirmation: "owner-confirmed",
    });
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
    expect(harness.current()).toEqual(COORDINATOR);
  });

  test("Anchor Bundle frontmatter with mismatched confirmed_revision does not trigger", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    const bundleDir = join(repo.main, ".mstar", "notes", "2026-12-21", "mismatch-fm");
    mkdirSync(bundleDir, { recursive: true });
    const contractPath = join(bundleDir, "goal-contract.md");
    writeFileSync(
      contractPath,
      planDocument({
        revision: "r2",
        confirmed_revision: "r1",
        confirmation_source: "owner-confirmed",
      }),
    );
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);

    writeFileSync(
      contractPath,
      planDocument({
        revision: "r2",
        confirmed_revision: "r2",
        confirmation_source: "owner-confirmed",
      }),
    );
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("negated, unconfirmed, or code-fenced Anchor Bundle drafts do not trigger restoration", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    const bundleDir = join(repo.main, ".mstar", "notes", "2026-12-21", "draft-anchor");
    mkdirSync(bundleDir, { recursive: true });
    const contractPath = join(bundleDir, "goal-contract.md");

    for (const draft of [
      ["# Goal Contract (r1)", "", "**Confirmation**: not yet owner-confirmed", ""].join("\n"),
      ["# Goal Contract (r1)", "", "**Confirmation**: pending", ""].join("\n"),
      ["# Goal Contract (r1)", "", "```yaml", "confirmation: owner-confirmed", "```", ""].join("\n"),
      ["# Goal Contract (r1)", "", "Status: unconfirmed", ""].join("\n"),
    ]) {
      writeFileSync(contractPath, draft);
      await emitTurnEnd(harness);
      expect(harness.setModelCalls).toEqual([SLOW]);
      expect(harness.current()).toEqual(SLOW);
    }

    writeFileSync(contractPath, ["# Goal Contract (r2)", "", "Status: owner-confirmed", ""].join("\n"));
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("contradictory frontmatter confirmation or stale cross-surface revision does not trigger", async () => {
    const { repo, harness } = await armedHarness();

    await readPrepareSkill(harness);
    const bundleDir = join(repo.main, ".mstar", "notes", "2026-12-21", "contradictory-anchor");
    mkdirSync(bundleDir, { recursive: true });
    const contractPath = join(bundleDir, "goal-contract.md");

    for (const draft of [
      planDocument({
        revision: "r1",
        confirmation_source: "owner-confirmed",
        confirmation: "pending",
      }),
      planDocument({
        revision: "r1",
        confirmation_source: "pending",
        confirmation: "owner-confirmed",
      }),
      planDocument({
        goal_contract_revision: "R1",
        goal_contract_confirmed_revision: "r1",
        goal_contract_confirmation: "owner-confirmed",
      }),
      planDocument({
        confirmation_source: "owner-confirmed",
        goal_contract_confirmed_revision: "r1",
      }),
      [
        "---",
        "goal_contract_revision: r1",
        "goal_contract_confirmed_revision: r1",
        "goal_contract_confirmation: owner-confirmed",
        "---",
        "",
        "# Goal Contract (r2)",
      ].join("\n"),
      [
        "---",
        "revision: r1",
        "confirmation: owner-confirmed",
        "---",
        "",
        "# Goal Contract (r2)",
      ].join("\n"),
      [
        "# Goal Contract (r2)",
        "goal_contract_revision: r2",
        "goal_contract_confirmed_revision: r1",
        "goal_contract_confirmation: owner-confirmed",
      ].join("\n"),
    ]) {
      writeFileSync(contractPath, draft);
      await emitTurnEnd(harness);
      expect(harness.setModelCalls).toEqual([SLOW]);
      expect(harness.current()).toEqual(SLOW);
    }

    writeFileSync(
      contractPath,
      [
        "# Goal Contract (r2)",
        "goal_contract_revision: r2",
        "goal_contract_confirmed_revision: r2",
        "goal_contract_confirmation: owner-confirmed",
      ].join("\n"),
    );
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("pre-existing owner-confirmed Anchor Bundle before armPrepare does not spuriously trigger", async () => {
    const { repo, harness } = await armedHarness({
      beforeHarness: (repo) => {
        const preExisting = join(repo.main, ".mstar", "notes", "2026-12-20", "existing-anchor");
        mkdirSync(preExisting, { recursive: true });
        writeFileSync(
          join(preExisting, "goal-contract.md"),
          ["# Goal Contract (r1)", "", "**Confirmation**: owner-confirmed", ""].join("\n"),
        );
      },
    });

    await readPrepareSkill(harness);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW]);
    expect(harness.current()).toEqual(SLOW);

    const freshBundle = join(repo.main, ".mstar", "notes", "2026-12-21", "fresh-anchor");
    mkdirSync(freshBundle, { recursive: true });
    writePlan(freshBundle, "goal-contract.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);
    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });

  test("missing plans dir does not block Anchor Bundle handoff", async () => {
    const { repo, harness } = await armedHarness({
      beforeHarness: (repo) => rmSync(repo.plans, { recursive: true, force: true }),
    });

    await readPrepareSkill(harness);
    const bundleDir = join(repo.main, ".mstar", "notes", "2026-12-21", "notes-only");
    mkdirSync(bundleDir, { recursive: true });
    writePlan(bundleDir, "goal-contract.md", CONFIRMED_FIELDS);
    await emitTurnEnd(harness);

    expect(harness.setModelCalls).toEqual([SLOW, COORDINATOR]);
  });
});
