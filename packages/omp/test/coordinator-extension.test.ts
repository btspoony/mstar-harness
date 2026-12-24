import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readDeclaredNodeFloor } from "@mstar-harness/engine/kernel";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ExtensionActions,
  ExtensionAgentIdentity,
  ExtensionContextActions,
  ExtensionMode,
  SessionEntry,
} from "@oh-my-pi/pi-coding-agent";
import {
  ExtensionRunner,
  RegisteredToolAdapter,
  loadExtensionFromFactory,
} from "@oh-my-pi/pi-coding-agent/extensibility/extensions";
import { validateToolArguments as validateHostToolArguments } from "@oh-my-pi/pi-coding-agent/extensibility/legacy-pi-ai-shim";
import { ExtensionRuntime } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/loader";
import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent/config/model-registry";
import { SessionManager } from "@oh-my-pi/pi-coding-agent/session/session-manager";
import { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import coordinatorFactory from "../src/extensions/coordinator";
import { COORDINATOR_TOOL_NAME } from "../src/coordinator-identity";
import { initializeStore } from "@mstar-harness/engine/kernel";
import {
  bindExecutionSession,
  createExecutionWorkflow,
  createFsStore,
  readExecutionAuthority,
  readExecutionState,
  setArtifactStore,
} from "@mstar-harness/engine/workflow";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import type { ExecutionCaller, ExecutionContext } from "@mstar-harness/engine/kernel";

const atOrAboveRuntime = (() => {
  const floor = readDeclaredNodeFloor() ?? "0.0.0";
  return `${Number.parseInt(floor.split(".")[0]!, 10) + 1}.0.0`;
})();

const SCRATCH: string[] = [];
const HARNESS_ENV = process.env.MSTAR_HARNESS_DIR;

beforeAll(() => {
  delete process.env.MSTAR_HARNESS_DIR;
});
afterAll(() => {
  setArtifactStore(undefined);
  if (HARNESS_ENV !== undefined) process.env.MSTAR_HARNESS_DIR = HARNESS_ENV;
  for (const dir of SCRATCH) rmSync(dir, { recursive: true, force: true });
});

function scratchDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  SCRATCH.push(dir);
  return dir;
}

function git(args: readonly string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function isPlainFixtureRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ControlRepo = Readonly<{
  root: string;
  main: string;
  harness: string;
}>;

function buildControlRepo(): ControlRepo {
  const root = scratchDir("omp-coordinator-ext-");
  const main = join(root, "main");
  git(["init", "-q", "-b", "main", main], root);
  git(["config", "user.email", "fixture@example.invalid"], main);
  git(["config", "user.name", "fixture"], main);
  execFileSync(
    "sh",
    ["-c", `printf '[collaboration]\\nmode=local\\nrepo_id=omp-ext-%s\\n' '${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-100)}' > .mstarc`],
    { cwd: main },
  );
  execFileSync("sh", ["-c", "printf 'fixture\\n' > README.md"], { cwd: main });
  git(["add", "README.md"], main);
  git(["commit", "-qm", "init"], main);
  const harness = join(main, ".mstar");
  mkdirSync(join(harness, "plans"), { recursive: true });
  return { root, main, harness };
}

type HostMode = ExtensionMode;

type ToolResult = Readonly<{
  content: readonly Readonly<{ type: string; text: string }>[];
  details: Readonly<{ mstarCoordinator?: Record<string, unknown>; ok?: boolean }>;
  isError?: boolean;
}>;

type ToolParams = Record<string, unknown>;

type Harness = Readonly<{
  sessionManager: SessionManager;
  runner: ExtensionRunner;
  cwd: string;
  mode: HostMode;
  ledger: () => readonly SessionEntry[];
  emitToolCall: (event: Record<string, unknown>) => Promise<unknown>;
  runCoordinatorTool: (params: ToolParams) => Promise<ToolResult>;
  validateCoordinator: (params: ToolParams) => { success: boolean; message?: string };
}>;

async function createHarness(options: {
  cwd: string;
  sessionDir: string;
  sessionManager?: SessionManager;
  mode?: HostMode;
  agent?: ExtensionAgentIdentity;
  getContextUsage?: ExtensionContextActions["getContextUsage"];
}): Promise<Harness> {
  const sessionManager = options.sessionManager ?? SessionManager.create(options.cwd, options.sessionDir);

  const runtime = new ExtensionRuntime();
  const extension = await loadExtensionFromFactory(
    coordinatorFactory,
    options.cwd,
    new EventBus(),
    runtime,
    "mstar-harness-coordinator",
  );
  const runner = new ExtensionRunner(
    [extension],
    runtime,
    options.cwd,
    sessionManager,
    {} as unknown as ModelRegistry,
    undefined,
    undefined,
    undefined,
    undefined,
    options.agent,
  );

  const unsupported = (name: string) => () => {
    throw new Error(`${name} must not be called by the coordinator extension`);
  };
  const actions: ExtensionActions = {
    sendMessage: (message) => {
      sessionManager.appendCustomMessageEntry(
        "test:stub",
        typeof message === "string" ? message : JSON.stringify(message),
        true,
        undefined,
      );
    },
    appendEntry: (customType, data) => {
      sessionManager.appendCustomEntry(customType, data);
    },
    sendUserMessage: unsupported("sendUserMessage"),
    setLabel: unsupported("setLabel"),
    getActiveTools: unsupported("getActiveTools"),
    getAllTools: unsupported("getAllTools"),
    setActiveTools: unsupported("setActiveTools"),
    getCommands: unsupported("getCommands"),
    setModel: unsupported("setModel"),
    getThinkingLevel: unsupported("getThinkingLevel"),
    setThinkingLevel: unsupported("setThinkingLevel"),
    getSessionName: unsupported("getSessionName"),
    setSessionName: unsupported("setSessionName"),
  };
  const contextActions: ExtensionContextActions = {
    getModel: () => undefined,
    isIdle: () => true,
    abort: () => {},
    hasPendingMessages: () => false,
    shutdown: () => {},
    getContextUsage: options.getContextUsage ?? (() => undefined),
    compact: async () => {},
    getSystemPrompt: () => [],
    getSkills: () => [],
    setSkillHidden: async () => {},
  };
  runner.initialize(actions, contextActions, undefined, undefined, options.mode ?? "print");

  const coordinatorTool = extension.tools.get(COORDINATOR_TOOL_NAME);
  if (coordinatorTool === undefined) throw new Error("the host registered no coordinator-identity tool");
  const coordinatorAdapter = new RegisteredToolAdapter(coordinatorTool, runner, options.agent);

  return {
    sessionManager,
    runner,
    cwd: options.cwd,
    mode: options.mode ?? "print",
    ledger: () => sessionManager.getEntries(),
    emitToolCall: (event: Record<string, unknown>) => runner.emitToolCall(event as never),
    runCoordinatorTool: async (params: ToolParams) => {
      const validated = validateHostToolArguments(coordinatorTool.definition as never, {
        type: "toolCall",
        id: "fixture-coordinator-call",
        name: coordinatorTool.definition.name,
        arguments: params,
      });
      return (await coordinatorAdapter.execute(
        "fixture-coordinator-call",
        validated,
        undefined,
        undefined,
      )) as ToolResult;
    },
    validateCoordinator: (params: ToolParams) => {
      const parsed = coordinatorTool.definition.parameters.safeParse(params);
      return parsed.success ? { success: true } : { success: false, message: parsed.error?.message ?? "" };
    },
  };
}

function coordinatorCodeOf(result: ToolResult): string {
  return String(result.details.mstarCoordinator?.code ?? "");
}

function newSession(cwd: string): SessionManager {
  return SessionManager.create(cwd, scratchDir("omp-coordinator-sessions-"));
}

describe("prerequisite identity — managed coordinator bind transport", () => {
  test("a bare or namespaced shell coordinator bind is blocked before execution", async () => {
    const repo = buildControlRepo();
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
    });

    const bindCommand = "mstar workflow resume --workflow fixture-iteration";
    for (const toolName of ["bash", "functions.bash"]) {
      const refused = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: `call-${toolName}`,
        toolName,
        input: { command: bindCommand },
      });
      expect(refused).toMatchObject({ block: true });
      expect(String((refused as { reason?: string }).reason)).toContain(COORDINATOR_TOOL_NAME);
    }

    for (const [toolName, input] of [
      ["read", { command: bindCommand }],
      ["write", { command: bindCommand }],
      ["bash", "not-an-object"],
    ] as const) {
      expect(
        await harness.emitToolCall({ type: "tool_call", toolCallId: "call-other", toolName, input }),
      ).toBeUndefined();
    }

    expect(harness.ledger().filter((entry) => entry.type === "custom")).toHaveLength(0);
    expect(harness.ledger().filter((entry) => entry.type === "custom_message")).toHaveLength(0);
  }, 30_000);
});

describe("host session identity injection", () => {
  test("repeated bash revisions inject the host id once and preserve caller input", async () => {
    const repo = buildControlRepo();
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
    });
    const sessionId = harness.sessionManager.getSessionId();
    const baseCommand = 'printf %s "$MSTAR_HOST_SESSION_ID"';
    let input: Record<string, unknown> = { command: baseCommand, timeout: 5 };
    for (let fire = 0; fire < 3; fire += 1) {
      const revision = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: `call-bash-${fire}`,
        toolName: "bash",
        input,
      });
      if (isPlainFixtureRecord(revision) && isPlainFixtureRecord(revision.input)) {
        input = revision.input;
      }
    }

    const command = input.command;
    expect(typeof command).toBe("string");
    if (typeof command !== "string") throw new Error("expected revised bash command");
    expect(command.match(/export MSTAR_HOST_SESSION_ID=/g)).toHaveLength(1);
    expect(command).toBe(`export MSTAR_HOST_SESSION_ID='${sessionId}'; ${baseCommand}`);
    const child = Bun.spawnSync(["sh", "-c", command]);
    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString()).toBe(sessionId);

    const env = { KEEP: "yes", MSTAR_HOST_SESSION_ID: "caller-value" };
    const envRevision = await harness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-env",
      toolName: "bash",
      input: { command: "true", env },
    });
    if (!isPlainFixtureRecord(envRevision) || !isPlainFixtureRecord(envRevision.input)) {
      throw new Error("expected a revised bash input");
    }
    expect(envRevision.input.env).toBe(env);

    for (const [toolName, malformedInput] of [
      ["bash", { timeout: 5 }],
      ["bash", "not-an-object"],
      ["read", { command: "true" }],
    ] as const) {
      expect(
        await harness.emitToolCall({
          type: "tool_call",
          toolCallId: `call-skip-${toolName}`,
          toolName,
          input: malformedInput,
        }),
      ).toBeUndefined();
    }

    const manager = harness.sessionManager as unknown as { getSessionId: () => string };
    const getSessionId = manager.getSessionId;
    manager.getSessionId = () => "";
    try {
      expect(
        await harness.emitToolCall({
          type: "tool_call",
          toolCallId: "call-idless",
          toolName: "bash",
          input: { command: "true" },
        }),
      ).toBeUndefined();
    } finally {
      manager.getSessionId = getSessionId;
    }
    expect(harness.ledger().filter((entry) => entry.type === "custom")).toHaveLength(0);
    expect(harness.ledger().filter((entry) => entry.type === "custom_message")).toHaveLength(0);
  }, 30_000);

  test("a leaf (task) session exports the leaf marker once across re-fires", async () => {
    const repo = buildControlRepo();
    const taskSession = newSession(repo.main);
    taskSession.appendSessionInit({ systemPrompt: ["task"], task: "scout", tools: ["bash"], agent: "scout" });
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: taskSession,
    });
    const sessionId = harness.sessionManager.getSessionId();
    const baseCommand = 'printf %s "$MSTAR_LEAF_SEAT"';
    let input: Record<string, unknown> = { command: baseCommand, timeout: 5 };
    for (let fire = 0; fire < 3; fire += 1) {
      const revision = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: `call-leaf-bash-${fire}`,
        toolName: "bash",
        input,
      });
      if (isPlainFixtureRecord(revision) && isPlainFixtureRecord(revision.input)) {
        input = revision.input;
      }
    }

    const command = input.command;
    if (typeof command !== "string") throw new Error("expected revised bash command");
    expect(command.match(/export MSTAR_LEAF_SEAT=/g)).toHaveLength(1);
    expect(command.match(/export MSTAR_HOST_SESSION_ID=/g)).toHaveLength(1);
    expect(command).toBe(
      `export MSTAR_HOST_SESSION_ID='${sessionId}'; export MSTAR_LEAF_SEAT=1; ${baseCommand}`,
    );
    const child = Bun.spawnSync(["sh", "-c", command]);
    expect(child.exitCode).toBe(0);
    expect(child.stdout.toString()).toBe("1");
  }, 30_000);

  test("a quoted or substituted value never suppresses the leaf prefix", async () => {
    const repo = buildControlRepo();
    const taskSession = newSession(repo.main);
    taskSession.appendSessionInit({ systemPrompt: ["task"], task: "scout", tools: ["bash"], agent: "scout" });
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: taskSession,
    });
    const sessionId = harness.sessionManager.getSessionId();
    const prefix = `export MSTAR_HOST_SESSION_ID='${sessionId}'; export MSTAR_LEAF_SEAT=1; `;
    const prefixRun = Bun.spawnSync(["sh", "-c", `${prefix}printf %s "$MSTAR_LEAF_SEAT"`]);
    expect(prefixRun.stdout.toString()).toBe("1");
    for (const [command, expectedValue] of [
      [
        'export MSTAR_LEAF_SEAT="x; export MSTAR_LEAF_SEAT=1; "; mstar plan prepare --workflow wf-1',
        "x; export MSTAR_LEAF_SEAT=1; ",
      ],
      [
        "export MSTAR_HOST_SESSION_ID=$(printf x; export MSTAR_LEAF_SEAT=1;); mstar plan prepare --workflow wf-1",
        "1",
      ],
      [
        "export MSTAR_HOST_SESSION_ID=`false; export MSTAR_LEAF_SEAT=1;`; mstar plan prepare --workflow wf-1",
        "1",
      ],
    ] as const) {
      const revised = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: "call-leaf-quoted",
        toolName: "bash",
        input: { command },
      });
      if (!isPlainFixtureRecord(revised) || !isPlainFixtureRecord(revised.input)) {
        throw new Error("expected a revised bash input");
      }
      const revisedCommand = String(revised.input.command);
      expect(revisedCommand).toBe(prefix + command);
      const child = Bun.spawnSync([
        "sh",
        "-c",
        `mstar() { printf %s "$MSTAR_LEAF_SEAT"; }; ${revisedCommand}`,
      ]);
      expect(child.exitCode).toBe(0);
      expect(child.stdout.toString()).toBe(expectedValue);
    }
  }, 30_000);

  test("a comment or operator never suppresses the leaf prefix", async () => {
    const repo = buildControlRepo();
    const taskSession = newSession(repo.main);
    taskSession.appendSessionInit({ systemPrompt: ["task"], task: "scout", tools: ["bash"], agent: "scout" });
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: taskSession,
    });
    const sessionPrefix = `export MSTAR_HOST_SESSION_ID='${harness.sessionManager.getSessionId()}'; `;
    const leafPrefix = "export MSTAR_LEAF_SEAT=1; ";
    for (const [command, expectedPrefix] of [
      [
        "export MSTAR_HOST_SESSION_ID=x #; export MSTAR_LEAF_SEAT=1; \nmstar workflow register --workflow wf-1",
        sessionPrefix + leafPrefix,
      ],
      [
        "export MSTAR_HOST_SESSION_ID=x; export MSTAR_LEAF_SEAT=1 #; \nmstar workflow register --workflow wf-1",
        leafPrefix,
      ],
      [
        "export MSTAR_HOST_SESSION_ID=x&&true; export MSTAR_LEAF_SEAT=1; mstar workflow register --workflow wf-1",
        sessionPrefix + leafPrefix,
      ],
    ] as const) {
      const revised = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: "call-leaf-comment",
        toolName: "bash",
        input: { command },
      });
      if (!isPlainFixtureRecord(revised) || !isPlainFixtureRecord(revised.input)) {
        throw new Error("expected a revised bash input");
      }
      expect(String(revised.input.command)).toBe(expectedPrefix + command);
      const child = Bun.spawnSync([
        "sh",
        "-c",
        `mstar() { printf %s "$MSTAR_LEAF_SEAT"; }; ${expectedPrefix}${command}`,
      ]);
      expect(child.exitCode).toBe(0);
      expect(child.stdout.toString()).toBe("1");
    }
  }, 30_000);

  test("a leaf (task) session exports the leaf marker; a coordinator session and a leading injected chain do not", async () => {
    const repo = buildControlRepo();

    const taskSession = newSession(repo.main);
    taskSession.appendSessionInit({ systemPrompt: ["task"], task: "scout", tools: ["bash"], agent: "scout" });
    const leafHarness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: taskSession,
    });
    const leafSessionId = leafHarness.sessionManager.getSessionId();
    const leafRevision = await leafHarness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-leaf",
      toolName: "bash",
      input: { command: "mstar plan prepare --workflow wf-1" },
    });
    if (!isPlainFixtureRecord(leafRevision) || !isPlainFixtureRecord(leafRevision.input)) {
      throw new Error("expected a revised bash input");
    }
    expect(String(leafRevision.input.command)).toBe(
      `export MSTAR_HOST_SESSION_ID='${leafSessionId}'; export MSTAR_LEAF_SEAT=1; mstar plan prepare --workflow wf-1`,
    );

    const marker = "export MSTAR_LEAF_SEAT=1; ";
    for (const [command, alreadyLeading] of [
      [`${marker}mstar plan prepare --workflow wf-1`, true],
      ["echo 'export MSTAR_LEAF_SEAT='; mstar plan prepare --workflow wf-1", false],
      ["grep MSTAR_LEAF_SEAT= transcript.log", false],
    ] as const) {
      const revised = await leafHarness.emitToolCall({
        type: "tool_call",
        toolCallId: "call-leaf-pre",
        toolName: "bash",
        input: { command },
      });
      if (!isPlainFixtureRecord(revised) || !isPlainFixtureRecord(revised.input)) {
        throw new Error("expected a revised bash input");
      }
      expect(String(revised.input.command)).toBe(
        `export MSTAR_HOST_SESSION_ID='${leafSessionId}'; ${alreadyLeading ? command : marker + command}`,
      );
    }

    const coordinatorHarness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
    });
    const plain = await coordinatorHarness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-coordinator",
      toolName: "bash",
      input: { command: "mstar plan prepare --workflow wf-1" },
    });
    if (!isPlainFixtureRecord(plain) || !isPlainFixtureRecord(plain.input)) {
      throw new Error("expected a revised bash input");
    }
    expect(plain.input.command).not.toContain("MSTAR_LEAF_SEAT");
  }, 30_000);

  test("a short-form bind through functions.bash is blocked, while its help form revises once", async () => {
    const repo = buildControlRepo();
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
    });
    const refused = await harness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-functions-bash-bind",
      toolName: "functions.bash",
      input: { command: "mstar workflow resume --workflow wf-a" },
    });
    expect(refused).toMatchObject({ block: true, reason: expect.stringContaining(COORDINATOR_TOOL_NAME) });

    const baseCommand = "mstar workflow resume --workflow wf-a --help";
    let input: Record<string, unknown> = { command: baseCommand };
    for (let fire = 0; fire < 3; fire += 1) {
      const revision = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: `call-functions-bash-help-${fire}`,
        toolName: "functions.bash",
        input,
      });
      if (isPlainFixtureRecord(revision) && isPlainFixtureRecord(revision.input)) {
        input = revision.input;
      }
    }

    const command = input.command;
    expect(typeof command).toBe("string");
    if (typeof command !== "string") throw new Error("expected revised functions.bash command");
    expect(command.match(/export MSTAR_HOST_SESSION_ID=/g)).toHaveLength(1);
    expect(command.endsWith(baseCommand)).toBe(true);
  }, 30_000);

  test("caller-supplied session export is respected without revision", async () => {
    const repo = buildControlRepo();
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
    });
    const command = "export MSTAR_HOST_SESSION_ID=caller-value; true";
    const input = { command };

    expect(
      await harness.emitToolCall({
        type: "tool_call",
        toolCallId: "call-caller-session-export",
        toolName: "bash",
        input,
      }),
    ).toBeUndefined();
    expect(input.command).toBe(command);
  }, 30_000);
});

function publishedCapacities(command: string): unknown[] {
  const values: unknown[] = [];
  const pattern = /export MSTAR_RUN_CAPACITY=('(?:[^']|'\\'')*'); /g;
  for (const match of command.matchAll(pattern)) {
    const raw = match[1]!.slice(1, -1).replaceAll(`'\\''`, "'");
    values.push(JSON.parse(raw));
  }
  return values;
}

const EXPECTED_CAPACITY = {
  limitId: "host-context-window",
  remaining: 80000,
  unit: "tokens",
  measurementSource: "omp ExtensionContext.getContextUsage()",
};

describe("run capacity publication", () => {
  test("publishes the context-window reading after the identity prefix", async () => {
    const repo = buildControlRepo();
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
      getContextUsage: () => ({ tokens: 120000, contextWindow: 200000, percent: 60 }),
    });
    const sessionId = harness.sessionManager.getSessionId();
    const baseCommand = "true";
    const revision = await harness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-capacity-valid",
      toolName: "bash",
      input: { command: baseCommand },
    });
    if (!isPlainFixtureRecord(revision) || !isPlainFixtureRecord(revision.input)) {
      throw new Error("expected a revised bash input");
    }
    const command = String(revision.input.command);
    const identityPrefix = `export MSTAR_HOST_SESSION_ID='${sessionId}'; `;
    expect(command.startsWith(identityPrefix)).toBe(true);
    const rest = command.slice(identityPrefix.length);
    expect(rest.startsWith("export MSTAR_RUN_CAPACITY=")).toBe(true);
    expect(rest.endsWith(`; ${baseCommand}`)).toBe(true);
    const published = publishedCapacities(rest);
    expect(published).toHaveLength(1);
    expect(published[0]).toEqual(EXPECTED_CAPACITY);
    expect(command).not.toContain("MSTAR_RUN_ORIGIN");
  }, 30_000);

  test("an absent or invalid reading publishes no capacity export", async () => {
    const repo = buildControlRepo();
    const readings: ReadonlyArray<readonly [string, { tokens: number; contextWindow: number; percent: number } | undefined]> = [
      ["undefined", undefined],
      ["non-finite tokens", { tokens: Number.NaN, contextWindow: 200000, percent: 0 }],
      ["infinite tokens", { tokens: Number.POSITIVE_INFINITY, contextWindow: 200000, percent: 0 }],
      ["zero window", { tokens: 1000, contextWindow: 0, percent: 0 }],
      ["negative window", { tokens: 1000, contextWindow: -1, percent: 0 }],
      ["non-finite window", { tokens: 1000, contextWindow: Number.POSITIVE_INFINITY, percent: 0 }],
    ];
    for (const [label, reading] of readings) {
      const harness = await createHarness({
        cwd: repo.main,
        sessionDir: scratchDir("unused-"),
        sessionManager: newSession(repo.main),
        getContextUsage: () => reading,
      });
      const sessionId = harness.sessionManager.getSessionId();
      const baseCommand = "true";
      const revision = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: `call-capacity-invalid-${label}`,
        toolName: "bash",
        input: { command: baseCommand },
      });
      if (!isPlainFixtureRecord(revision) || !isPlainFixtureRecord(revision.input)) {
        throw new Error(`expected a revised bash input for ${label}`);
      }
      const command = String(revision.input.command);
      expect(command).not.toContain("MSTAR_RUN_CAPACITY");
      expect(command).toBe(`export MSTAR_HOST_SESSION_ID='${sessionId}'; ${baseCommand}`);
    }
  }, 30_000);

  test("an existing capacity export is left alone and not repeated", async () => {
    const repo = buildControlRepo();
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
      getContextUsage: () => ({ tokens: 120000, contextWindow: 200000, percent: 60 }),
    });
    const sessionId = harness.sessionManager.getSessionId();
    const callerValue = {
      limitId: "host-context-window",
      remaining: 5,
      unit: "tokens",
      measurementSource: "caller",
    };
    const callerCommand = `export MSTAR_RUN_CAPACITY='${JSON.stringify(callerValue)}'; true`;
    let input: Record<string, unknown> = { command: callerCommand };
    for (let fire = 0; fire < 2; fire += 1) {
      const revision = await harness.emitToolCall({
        type: "tool_call",
        toolCallId: `call-capacity-existing-${fire}`,
        toolName: "bash",
        input,
      });
      if (isPlainFixtureRecord(revision) && isPlainFixtureRecord(revision.input)) input = revision.input;
    }
    const command = String(input.command);
    expect(command.startsWith(`export MSTAR_HOST_SESSION_ID='${sessionId}'; `)).toBe(true);
    expect(command.endsWith(callerCommand)).toBe(true);
    const published = publishedCapacities(command);
    expect(published).toHaveLength(1);
    expect(published[0]).toEqual(callerValue);
  }, 30_000);

  test("a leaf session keeps its marker order and a managed bind stays refused", async () => {
    const repo = buildControlRepo();
    const taskSession = newSession(repo.main);
    taskSession.appendSessionInit({ systemPrompt: ["task"], task: "scout", tools: ["bash"], agent: "scout" });
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: taskSession,
      getContextUsage: () => ({ tokens: 120000, contextWindow: 200000, percent: 60 }),
    });
    const sessionId = harness.sessionManager.getSessionId();
    const baseCommand = "true";
    const revision = await harness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-capacity-leaf",
      toolName: "bash",
      input: { command: baseCommand },
    });
    if (!isPlainFixtureRecord(revision) || !isPlainFixtureRecord(revision.input)) {
      throw new Error("expected a revised bash input");
    }
    const command = String(revision.input.command);
    const identityPrefix = `export MSTAR_HOST_SESSION_ID='${sessionId}'; export MSTAR_LEAF_SEAT=1; `;
    expect(command.startsWith(identityPrefix)).toBe(true);
    const rest = command.slice(identityPrefix.length);
    expect(rest.startsWith("export MSTAR_RUN_CAPACITY=")).toBe(true);
    expect(rest.endsWith(`; ${baseCommand}`)).toBe(true);
    const published = publishedCapacities(rest);
    expect(published).toHaveLength(1);
    expect(published[0]).toEqual(EXPECTED_CAPACITY);
    expect(command).not.toContain("MSTAR_RUN_ORIGIN");

    const refused = await harness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-capacity-bind",
      toolName: "bash",
      input: { command: "mstar workflow resume --workflow wf-a" },
    });
    expect(refused).toMatchObject({ block: true, reason: expect.stringContaining(COORDINATOR_TOOL_NAME) });
  }, 30_000);
});

async function seedBindableActiveWorkflow(
  repo: ControlRepo,
  creatorSessionId: string,
  workflowId: string,
): Promise<string> {
  const harness = repo.harness;
  mkdirSync(join(harness, "plans"), { recursive: true });
  setArtifactStore(createFsStore(harness));
  const store = await initializeStore({ harnessDir: harness });
  store.close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  const initialized = await readExecutionState({ harnessDir: harness });
  const context: ExecutionContext = {
    harnessDir: harness,
    caller: { sessionId: creatorSessionId, role: "coordinator", workflowId } satisfies ExecutionCaller,
  };
  await createExecutionWorkflow(context, {
    entry: { id: workflowId, type: "iteration", started_at: "2026-09-16T00:00:00Z", dir: `workflows/${workflowId}` },
    snapshot: {
      schema_version: 1,
      id: workflowId,
      type: "iteration",
      status: "running",
      phase: "phase-1-prepare",
      started_at: "2026-09-16T00:00:00Z",
      updated_at: "2026-09-16T00:00:00Z",
      plans: [],
    } as never,
    expected: initialized.token,
    operationId: `create-${workflowId}`,
  });
  return (await readExecutionAuthority({ harnessDir: harness }, { workflowId })).token;
}

function activationAttestation(
  priorSessionId: string,
  stoppedSessions: ReadonlyArray<Readonly<{ sessionId: string; host: string; state: "stopped" | "reloaded" }>> = [
    { sessionId: priorSessionId, host: "fixture-host", state: "stopped" },
  ],
): Record<string, unknown> {
  return {
    version: 1,
    attestedAt: "2026-09-16T00:00:00.000Z",
    operator: { actor: "fixture-operator", authorizationRef: "fixture-authorization-1" },
    consumers: [
      {
        entryId: "omp-coordinator",
        kind: "coordinator",
        entrypoint: "extensions/coordinator.js",
        runtime: "node",
        runtimeVersion: atOrAboveRuntime,
        version: "0.0.0-synthetic-b",
        current: true,
        disposition: "reloaded",
      },
    ],
    stoppedSessions: [...stoppedSessions],
  };
}

async function activeCoordinatorOf(repo: ControlRepo, workflowId: string): Promise<string | null> {
  const read = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
  const workflow = "workflows" in read.data ? read.data.workflows[0] : undefined;
  return workflow?.coordinator?.sessionId ?? null;
}

function executionOperationCount(repo: ControlRepo): number {
  const db = new DatabaseSync(join(repo.harness, "store.db"), { readOnly: true });
  try {
    const row = db.prepare("select count(*) as n from execution_operations").get() as { n?: unknown } | undefined;
    return typeof row?.n === "number" ? row.n : 0;
  } finally {
    db.close();
  }
}

async function seedActiveHandoffAuthority(
  repo: ControlRepo,
  coordinatorSessionId: string,
  workflowId = "active-iteration",
): Promise<{ workflowId: string }> {
  const harness = repo.harness;
  mkdirSync(join(harness, "plans"), { recursive: true });
  setArtifactStore(createFsStore(harness));
  const store = await initializeStore({ harnessDir: harness });
  store.close();
  await ensureCollaborationAuthority({ harnessDir: harness });
  const initialized = await readExecutionState({ harnessDir: harness });
  const context: ExecutionContext = {
    harnessDir: harness,
    caller: { sessionId: coordinatorSessionId, role: "coordinator", workflowId } satisfies ExecutionCaller,
  };
  await createExecutionWorkflow(context, {
    entry: { id: workflowId, type: "iteration", started_at: "2026-09-16T00:00:00Z", dir: `workflows/${workflowId}` },
    snapshot: {
      schema_version: 1,
      id: workflowId,
      type: "iteration",
      status: "running",
      phase: "phase-1-prepare",
      started_at: "2026-09-16T00:00:00Z",
      updated_at: "2026-09-16T00:00:00Z",
      plans: [],
    } as never,
    expected: initialized.token,
    operationId: `create-${workflowId}`,
  });
  await bindExecutionSession(context, {
    workflowId,
    expected: (await readExecutionAuthority({ harnessDir: harness }, { workflowId })).token,
    operationId: `bind-${coordinatorSessionId}`,
  });
  return { workflowId };
}

describe("native coordinator tool on the ACTIVE route", () => {
  test("the registered handler performs an ordinary minimal bind and keeps exactly one owner", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-bind-iteration";
    await seedBindableActiveWorkflow(repo, hostId, workflowId);

    expect(harness.validateCoordinator({ operation: "bind", workflowId }).success).toBe(true);
    const bound = await harness.runCoordinatorTool({ operation: "bind", workflowId });
    expect(bound.isError).toBe(false);
    expect(bound.details.mstarCoordinator).toMatchObject({
      workflowId,
      sessionId: hostId,
      role: "coordinator",
      replayed: false,
    });
    expect(JSON.stringify(bound.details)).not.toContain("sessions/");
    expect(String(bound.content[0]?.text)).not.toContain("sessions/");
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(hostId);

    const operationsAfterFirst = executionOperationCount(repo);
    const again = await harness.runCoordinatorTool({ operation: "bind", workflowId });
    expect(again.isError).toBe(false);
    expect(again.details.ok).toBe(true);
    expect(again.details.mstarCoordinator).toMatchObject({
      workflowId,
      sessionId: hostId,
      role: "coordinator",
      replayed: true,
    });
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(hostId);
    expect(executionOperationCount(repo)).toBe(operationsAfterFirst);
  }, 120_000);

  test("a stale supplied CAS and a wrong-holder stop proof are refused through the registered handler without moving the owner", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-stale-iteration";
    const createdToken = await seedBindableActiveWorkflow(repo, hostId, workflowId);

    expect((await harness.runCoordinatorTool({ operation: "bind", workflowId })).isError).toBe(false);
    const afterBind = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
    const ownerBefore = await activeCoordinatorOf(repo, workflowId);
    expect(ownerBefore).toBe(hostId);

    const stale = await harness.runCoordinatorTool({
      operation: "bind",
      workflowId,
      expected: createdToken,
      operationId: "native-stale-op-1",
    });
    expect(stale.isError).toBe(true);
    expect(coordinatorCodeOf(stale)).toBe("execution.stale-token");
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(ownerBefore);
    expect((await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId })).epoch).toBe(afterBind.epoch);

    const wrongHolder = await harness.runCoordinatorTool({
      operation: "recover",
      workflowId,
      priorSessionId: "some-other-session",
      reason: "the recorded host session was stopped",
      attestation: activationAttestation("some-other-session"),
    });
    expect(wrongHolder.isError).toBe(true);
    expect(coordinatorCodeOf(wrongHolder)).toBe("coordination.session-not-found");
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(ownerBefore);

    const unproven = await harness.runCoordinatorTool({
      operation: "recover",
      workflowId,
      priorSessionId: hostId,
      reason: "",
      attestation: activationAttestation(hostId),
    });
    expect(unproven.isError).toBe(true);
    expect(coordinatorCodeOf(unproven)).toBe("invalid-input");
    const afterAllRefusals = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
    expect(afterAllRefusals.token).toBe(afterBind.token);
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(ownerBefore);
  }, 120_000);

  test("a malformed and a stop-evidence-free recovery reach the real engine refusal with the owner and header intact", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const workflowId = "native-proof-iteration";
    const recordedOwner = "recorded-owner";
    await seedActiveHandoffAuthority(repo, recordedOwner, workflowId);
    const afterBind = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
    const ownerBefore = await activeCoordinatorOf(repo, workflowId);
    expect(ownerBefore).toBe(recordedOwner);
    const operationsBefore = executionOperationCount(repo);

    const malformed = await harness.runCoordinatorTool({
      operation: "recover",
      workflowId,
      priorSessionId: recordedOwner,
      reason: "the recorded host session was stopped",
      attestation: { version: 1 },
    });
    expect(malformed.isError).toBe(true);
    expect(coordinatorCodeOf(malformed)).toBe("store.attestation-invalid");

    const noStopEvidence = await harness.runCoordinatorTool({
      operation: "recover",
      workflowId,
      priorSessionId: recordedOwner,
      reason: "the recorded host session was stopped",
      attestation: activationAttestation(recordedOwner, []),
    });
    expect(noStopEvidence.isError).toBe(true);
    expect(coordinatorCodeOf(noStopEvidence)).toBe("coordination.invalid-transition");

    const after = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
    expect(after.token).toBe(afterBind.token);
    expect(after.epoch).toBe(afterBind.epoch);
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(ownerBefore);
    expect(executionOperationCount(repo)).toBe(operationsBefore);
  }, 120_000);

  test("an identical accepted recovery retry is the recorded replay and never a second commit", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-replay-iteration";
    await seedActiveHandoffAuthority(repo, "recorded-owner", workflowId);

    const expected = (await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId })).token;
    const operationId = "native-replay-op-1";
    const request: Record<string, unknown> = {
      operation: "recover",
      workflowId,
      priorSessionId: "recorded-owner",
      reason: "the recorded host session was stopped",
      attestation: activationAttestation("recorded-owner"),
      expected,
      operationId,
    };

    const first = await harness.runCoordinatorTool(request);
    expect(first.isError).toBe(false);
    expect((first.details.mstarCoordinator as Record<string, unknown>).replayed).toBe(false);
    const ownerAfterFirst = await activeCoordinatorOf(repo, workflowId);
    expect(ownerAfterFirst).toBe(hostId);
    const headerAfterFirst = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
    const operationsAfterFirst = executionOperationCount(repo);

    const retry = await harness.runCoordinatorTool(request);
    expect(retry.isError).toBe(false);
    expect((retry.details.mstarCoordinator as Record<string, unknown>).replayed).toBe(true);
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(ownerAfterFirst);
    expect((await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId })).token).toBe(headerAfterFirst.token);
    expect(executionOperationCount(repo)).toBe(operationsAfterFirst);
  }, 120_000);

  test("a supplied holder null and an absent holder reach the real engine distinctly", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-unowned-iteration";
    await seedBindableActiveWorkflow(repo, hostId, workflowId);

    const operationsBefore = executionOperationCount(repo);
    const unowned = await harness.runCoordinatorTool({
      operation: "recover",
      workflowId,
      priorSessionId: null,
      reason: "no coordinator was ever bound to this workflow",
      attestation: activationAttestation(hostId, []),
    });
    expect(unowned.isError).toBe(false);
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(hostId);
    expect(executionOperationCount(repo)).toBe(operationsBefore + 1);

    const secondRepo = buildControlRepo();
    const secondHarness = await createHarness({
      cwd: secondRepo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(secondRepo.main),
    });
    const secondHost = secondHarness.sessionManager.getSessionId();
    const absentWorkflow = "native-absent-iteration";
    await seedBindableActiveWorkflow(secondRepo, secondHost, absentWorkflow);
    const secondOperations = executionOperationCount(secondRepo);
    const absent = await secondHarness.runCoordinatorTool({
      operation: "recover",
      workflowId: absentWorkflow,
      reason: "no coordinator was ever bound to this workflow",
      attestation: activationAttestation(secondHost, []),
    });
    expect(absent.isError).toBe(true);
    expect(coordinatorCodeOf(absent)).toBe("invalid-input");
    expect((absent.details.mstarCoordinator as Record<string, unknown>).missing).toContain("priorSessionId");
    expect(await activeCoordinatorOf(secondRepo, absentWorkflow)).toBeNull();
    expect(executionOperationCount(secondRepo)).toBe(secondOperations);
  }, 120_000);

  test("one malformed-holder call names the forbidden, missing and invalid fields together", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-combined-iteration";
    await seedBindableActiveWorkflow(repo, hostId, workflowId);
    const operationsBefore = executionOperationCount(repo);

    const combined = await harness.runCoordinatorTool({
      operation: "recover",
      workflowId,
      priorSessionId: 7,
      sessionId: "attacker",
    });
    expect(coordinatorCodeOf(combined)).toBe("forbidden-field");
    expect(combined.details.mstarCoordinator).toMatchObject({
      form: "active",
      forbidden: ["sessionId"],
      missing: ["reason"],
      fields: ["priorSessionId"],
    });
    expect(await activeCoordinatorOf(repo, workflowId)).toBeNull();
    expect(executionOperationCount(repo)).toBe(operationsBefore);
  }, 120_000);

  test("show-recovery reads the ACTIVE authority through the registered handler", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-show-iteration";
    await seedBindableActiveWorkflow(repo, hostId, workflowId);
    expect((await harness.runCoordinatorTool({ operation: "bind", workflowId })).isError).toBe(false);

    const shown = await harness.runCoordinatorTool({ operation: "show-recovery", workflowId });
    expect(shown.isError).toBe(false);
    expect(shown.details.mstarCoordinator).toMatchObject({
      workflowId,
      status: "running",
      coordinatorSessionId: hostId,
    });
    expect(JSON.stringify(shown.details)).not.toContain("sessions/");
  }, 120_000);

  test("a minimal ACTIVE recovery replaces the recorded holder through the registered handler", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const state = await seedActiveHandoffAuthority(repo, "recorded-owner", "native-recovery-iteration");

    expect(
      harness.validateCoordinator({
        operation: "recover",
        workflowId: state.workflowId,
        priorSessionId: "recorded-owner",
        reason: "the recorded host session was stopped",
        attestation: activationAttestation("recorded-owner"),
      }).success,
    ).toBe(true);
    const recovered = await harness.runCoordinatorTool({
      operation: "recover",
      workflowId: state.workflowId,
      priorSessionId: "recorded-owner",
      reason: "the recorded host session was stopped",
      attestation: activationAttestation("recorded-owner"),
    });
    expect(recovered.isError).toBe(false);
    expect(recovered.details.mstarCoordinator).toMatchObject({
      workflowId: state.workflowId,
      priorSessionId: "recorded-owner",
      sessionId: hostId,
      replayed: false,
    });
    expect(await activeCoordinatorOf(repo, state.workflowId)).toBe(hostId);
    const audited = recovered.details.mstarCoordinator as Record<string, unknown>;
    expect(typeof audited.operationId).toBe("string");
    expect(String(audited.operationId).length).toBeGreaterThan(0);
    expect(JSON.stringify(recovered.details)).not.toContain("sessions/");
  }, 120_000);

  test("a newer store schema surfaces the loaded build's own refusal and its running-module provenance", async () => {
    const repo = buildControlRepo();
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: newSession(repo.main),
    });
    const store = await initializeStore({ harnessDir: repo.harness });
    store.db.exec("insert into schema_version values(999, 'future', 'future', 'now')");
    store.close();

    const refused = await harness.runCoordinatorTool({ operation: "bind", workflowId: "native-schema-iteration" });
    expect(refused.isError).toBe(true);
    expect(coordinatorCodeOf(refused)).toBe("store.schema-unsupported");
    const details = refused.details.mstarCoordinator as Record<string, unknown>;
    expect(typeof details.loadedEntry).toBe("string");
    expect(String(details.loadedEntry)).toMatch(/\.(ts|js)$/);
    expect(JSON.stringify(details)).not.toContain("sessions/");
  }, 120_000);

  test("an identical bind retry with only an explicit operation id is the recorded replay (BUG-101)", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-bind-replay-iteration";
    await seedBindableActiveWorkflow(repo, hostId, workflowId);

    const request = { operation: "bind", workflowId, operationId: "native-bind-replay-op-1" };
    const first = await harness.runCoordinatorTool(request);
    expect(first.isError).toBe(false);
    const firstReceipt = first.details.mstarCoordinator as Record<string, unknown>;
    expect(firstReceipt).toMatchObject({ workflowId, sessionId: hostId, operationId: "native-bind-replay-op-1", replayed: false });
    const headerAfterFirst = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
    const operationsAfterFirst = executionOperationCount(repo);

    const retry = await harness.runCoordinatorTool(request);
    expect(retry.isError).toBe(false);
    const replayed = retry.details.mstarCoordinator as Record<string, unknown>;
    expect(replayed.replayed).toBe(true);
    expect(replayed.sessionId).toBe(hostId);
    expect(replayed.epoch).toBe(firstReceipt.epoch);
    expect(replayed.storeId).toBe(firstReceipt.storeId);
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(hostId);
    expect((await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId })).token).toBe(headerAfterFirst.token);
    expect(executionOperationCount(repo)).toBe(operationsAfterFirst);
  }, 120_000);

  test("the registered handler refuses a caller-supplied sentinel as a changed request (BUG-201)", async () => {
    const repo = buildControlRepo();
    const session = newSession(repo.main);
    const harness = await createHarness({ cwd: repo.main, sessionDir: scratchDir("unused-"), sessionManager: session });
    const hostId = harness.sessionManager.getSessionId();
    const workflowId = "native-bind-sentinel-iteration";
    await seedBindableActiveWorkflow(repo, hostId, workflowId);

    const operationId = "native-bind-sentinel-op-1";
    const first = await harness.runCoordinatorTool({ operation: "bind", workflowId, operationId });
    expect(first.isError).toBe(false);
    const ownerAfterFirst = await activeCoordinatorOf(repo, workflowId);
    const headerAfterFirst = await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId });
    const operationsAfterFirst = executionOperationCount(repo);

    const sentinel = await harness.runCoordinatorTool({ operation: "bind", workflowId, expected: "current", operationId });
    expect(sentinel.isError).toBe(true);
    expect(coordinatorCodeOf(sentinel)).toBe("execution.operation-conflict");

    const malformed = await harness.runCoordinatorTool({
      operation: "bind",
      workflowId,
      expected: "current",
      operationId: "native-bind-sentinel-op-2",
    });
    expect(malformed.isError).toBe(true);
    expect(coordinatorCodeOf(malformed)).toBe("execution.token-invalid");

    const replayed = await harness.runCoordinatorTool({ operation: "bind", workflowId, operationId });
    expect(replayed.isError).toBe(false);
    expect((replayed.details.mstarCoordinator as Record<string, unknown>).replayed).toBe(true);
    expect(await activeCoordinatorOf(repo, workflowId)).toBe(ownerAfterFirst);
    expect((await readExecutionAuthority({ harnessDir: repo.harness }, { workflowId })).token).toBe(headerAfterFirst.token);
    expect(executionOperationCount(repo)).toBe(operationsAfterFirst);
  }, 120_000);

  test("prefers ctx.agent.kind === 'sub' as leaf even without a session_init entry", async () => {
    const repo = buildControlRepo();
    const cloneSession = newSession(repo.main);
    expect(cloneSession.getEntries().some((entry) => entry.type === "session_init")).toBe(false);
    const harness = await createHarness({
      cwd: repo.main,
      sessionDir: scratchDir("unused-"),
      sessionManager: cloneSession,
      agent: { kind: "sub", id: "0-clone", name: "sub", depth: 0, parentId: "Main" },
    });
    const sessionId = harness.sessionManager.getSessionId();
    const revision = await harness.emitToolCall({
      type: "tool_call",
      toolCallId: "call-sub-clone-bash",
      toolName: "bash",
      input: { command: "echo ok" },
    });
    const revisedInput = isPlainFixtureRecord(revision) && isPlainFixtureRecord(revision.input)
      ? revision.input
      : undefined;
    expect(revisedInput?.command).toBe(
      `export MSTAR_HOST_SESSION_ID='${sessionId}'; export MSTAR_LEAF_SEAT=1; echo ok`,
    );

    const refusal = await harness.runCoordinatorTool({
      operation: "bind",
      workflowId: "sub-clone-refusal",
      operationId: "sub-clone-op-1",
    });
    expect(refusal.isError).toBe(true);
    expect(coordinatorCodeOf(refusal)).toBe("leaf-session");
  }, 30_000);
});
