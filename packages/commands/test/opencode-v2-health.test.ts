/**
 * V2 OpenCode host-health contract:
 *   - `OPENCODE_V2_CONFIG_SCHEMA` pins the preserve-don't-invent `$schema`
 *     fallback (opencode tag v2.0.26 `schema/src/config.ts` declares
 *     `$schema` optional with no published id);
 *   - `isMstarHarnessOpencodeV2Slot` matches string AND `{package}` object
 *     forms of the owned V2 plugin slot;
 *   - `validateOpencodeConfigV2` checks the plural-key contract (never a
 *     `$schema` requirement) and accepts object-form slots;
 *   - `getOpencodeDoctorWarningsV2` mirrors the model-coverage warning on the
 *     plural `agents` key;
 *   - `diagnoseOpencodeV2Host` validates the V2 config only;
 *   - the doctor validates V2 OpenCode config and the nested MCP shape and
 *     accepts no retired generation flag.
 * All fixtures live in temp dirs — no real host binary is involved.
 * see packages/commands/src/host-health/opencode-v2.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { tmpdir } from "node:os";
import path from "node:path";
import { join } from "node:path";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  diagnoseOpencodeV2Host,
  getOpencodeDoctorWarningsV2,
  hasOpencodeV2Markers,
  isMstarHarnessOpencodeV2Slot,
  OPENCODE_V2_CONFIG_SCHEMA,
  validateOpencodeConfigV2,
} from "../src/host-health/opencode-v2.js";
import { diagnoseMcpTarget, type McpRuntime } from "../src/host-health/mcp.js";
import { executeCommand } from "../src/definitions.js";
import { getLocalCommandDefinitions } from "../src/index.js";
import type { InvocationContext } from "../src/types.js";

type EngineManifest = { engines?: { node?: string } };
// Repo manifest read at runtime: no test pins the runtime floor, and
// package.json stays the sole version authority.
const declaredNodeFloor = (
  (JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "engine", "package.json"), "utf8")) as EngineManifest)
    .engines?.node ?? ""
).replace(/^>=\s*/, "").trim();
/** Injected current runtime: at/above the declared floor. */
const MCP_RUNTIME_VERSION = `${Number.parseInt(declaredNodeFloor.split(".")[0]!, 10) + 1}.0.0`;

const MCP_RUNTIME: McpRuntime = { version: MCP_RUNTIME_VERSION };

function writeMcpConfig(root: string, config: unknown): void {
  const configDir = join(root, ".config", "opencode");
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "opencode.json"), JSON.stringify(config));
}

const ALL_ROLES = ["orchestrator", "fullstack-dev"] as const;

const V2_CONFIG = {
  plugins: ["other-plugin", { package: "@some/pkg", options: { enabled: true } }, "@mstar-harness/opencode-v2@latest"],
  agents: { orchestrator: { model: "model-a" }, "fullstack-dev": { model: "model-b" } },
  mcp: { servers: { "morning-star": { type: "local", command: ["npx", "@mstar-harness/cli", "mcp"] } } },
};

const V1_CONFIG = {
  $schema: "https://opencode.ai/config.json",
  plugin: ["@mstar-harness/opencode@latest"],
};

function tempRoot(config: Record<string, unknown> | null): string {
  const root = mkdtempSync(join(tmpdir(), "opencode-v2-health-"));
  if (config !== null) writeFileSync(join(root, "opencode.json"), JSON.stringify(config, null, 2));
  return root;
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("V2 $schema pin decision", () => {
  test("opencode v2.0.26 publishes no V2 $schema id — the constant records the preserve-don't-invent fallback", () => {
    expect(OPENCODE_V2_CONFIG_SCHEMA).toBeNull();
  });

  test("the V2 validator checks the plural-key contract without requiring $schema", () => {
    expect(validateOpencodeConfigV2({ plugins: ["@mstar-harness/opencode-v2@latest"] })).toEqual([]);
  });
});

describe("isMstarHarnessOpencodeV2Slot", () => {
  test("matches string forms of the owned V2 slot at any version", () => {
    expect(isMstarHarnessOpencodeV2Slot("@mstar-harness/opencode-v2")).toBe(true);
    expect(isMstarHarnessOpencodeV2Slot("@mstar-harness/opencode-v2@latest")).toBe(true);
    expect(isMstarHarnessOpencodeV2Slot("@mstar-harness/opencode-v2@0.0.0-synthetic")).toBe(true);
    expect(isMstarHarnessOpencodeV2Slot(" @mstar-harness/opencode-v2@latest ")).toBe(true);
  });

  test("matches the {package} object form and rejects everything else", () => {
    expect(isMstarHarnessOpencodeV2Slot({ package: "@mstar-harness/opencode-v2@latest", options: {} })).toBe(true);
    expect(isMstarHarnessOpencodeV2Slot({ package: "@mstar-harness/opencode-v2" })).toBe(true);
    expect(isMstarHarnessOpencodeV2Slot({ package: "@some/pkg" })).toBe(false);
    expect(isMstarHarnessOpencodeV2Slot({ options: {} })).toBe(false);
    expect(isMstarHarnessOpencodeV2Slot("@mstar-harness/opencode@latest")).toBe(false);
    expect(isMstarHarnessOpencodeV2Slot("unrelated")).toBe(false);
    expect(isMstarHarnessOpencodeV2Slot(42)).toBe(false);
    expect(isMstarHarnessOpencodeV2Slot(null)).toBe(false);
  });
});

describe("hasOpencodeV2Markers", () => {
  test("the plural plugins key is the V2 marker", () => {
    expect(hasOpencodeV2Markers(V2_CONFIG)).toBe(true);
    expect(hasOpencodeV2Markers({ plugins: ["unrelated"] })).toBe(true);
    expect(hasOpencodeV2Markers(V1_CONFIG)).toBe(false);
    expect(hasOpencodeV2Markers({})).toBe(false);
  });
});

describe("validateOpencodeConfigV2", () => {
  test("accepts a config holding the owned V2 slot in string or object form", () => {
    expect(validateOpencodeConfigV2(V2_CONFIG)).toEqual([]);
    expect(validateOpencodeConfigV2({ plugins: [{ package: "@mstar-harness/opencode-v2", options: { a: 1 } }] })).toEqual([]);
  });

  test("refuses a missing plugins key and a plugins list without an owned slot", () => {
    expect(validateOpencodeConfigV2({})).toEqual([
      "Missing @mstar-harness/opencode-v2 plugin entry in `plugins` (string or {package} form).",
    ]);
    expect(validateOpencodeConfigV2({ plugins: ["unrelated", { package: "@some/pkg" }] })).toEqual([
      "Missing @mstar-harness/opencode-v2 plugin entry in `plugins` (string or {package} form).",
    ]);
  });

  test("never requires a $schema value", () => {
    const errors = validateOpencodeConfigV2({ plugins: ["@mstar-harness/opencode-v2@latest"], $schema: "https://example.invalid/kept.json" });
    expect(errors).toEqual([]);
  });
});

describe("getOpencodeDoctorWarningsV2", () => {
  test("warns on the plural agents key when roles lack model assignments", () => {
    const warnings = getOpencodeDoctorWarningsV2({ plugins: ["@mstar-harness/opencode-v2@latest"] }, ALL_ROLES);
    expect(warnings).toEqual([
      "2 role(s) have no explicit agents.<role>.model — OpenCode default model will be used (recommended for fastest setup).",
    ]);
  });

  test("stays silent when every role carries a model", () => {
    expect(getOpencodeDoctorWarningsV2(V2_CONFIG, ALL_ROLES)).toEqual([]);
  });

  test("warns that agents.project-manager.model is retired without auto-mapping it", () => {
    const warnings = getOpencodeDoctorWarningsV2(
      {
        plugins: ["@mstar-harness/opencode-v2@latest"],
        agents: {
          "project-manager": { model: "old-model" },
          orchestrator: { model: "new-model" },
          "fullstack-dev": { model: "model-b" },
        },
      },
      ALL_ROLES,
    );
    expect(warnings).toEqual([
      "agents.project-manager.model is retired; rename it to agents.orchestrator.model (or remove it).",
    ]);
    expect(getOpencodeDoctorWarningsV2(
      {
        plugins: ["@mstar-harness/opencode-v2@latest"],
        agents: { "project-manager": { model: "  " }, orchestrator: { model: "model-a" }, "fullstack-dev": { model: "model-b" } },
      },
      ALL_ROLES,
    ).join("\n")).not.toContain("retired");
  });

  test("warns on non-.model subkeys under agents.project-manager and on retired agents.drt with recovery guidance", () => {
    const warnings = getOpencodeDoctorWarningsV2(
      {
        plugins: ["@mstar-harness/opencode-v2@latest"],
        agents: {
          "project-manager": { temperature: 0.2, prompt: "custom" },
          drt: { model: "old-drt-model" },
          orchestrator: { model: "model-a" },
          "fullstack-dev": { model: "model-b" },
        },
      },
      ALL_ROLES,
    );
    expect(warnings.some((warning) => warning.includes("agents.project-manager") && warning.includes("temperature") && warning.includes("agents.orchestrator"))).toBe(true);
    expect(warnings.some((warning) => warning.includes("agents.drt") && warning.includes("skill entry") && warning.includes("/skill:drt"))).toBe(true);
  });

  test("warns on agents.project-manager with both model and extra subkeys", () => {
    const warnings = getOpencodeDoctorWarningsV2(
      {
        plugins: ["@mstar-harness/opencode-v2@latest"],
        agents: {
          "project-manager": { model: "old-model", temperature: 0.1 },
          orchestrator: { model: "model-a" },
          "fullstack-dev": { model: "model-b" },
        },
      },
      ALL_ROLES,
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("agents.project-manager.model");
    expect(warnings[0]).toContain("temperature");
    expect(warnings[0]).toContain("agents.orchestrator.model");
  });

  test("warns on retired default_agent values and stays silent for orchestrator, build, or absent", () => {
    const baseAgents = {
      orchestrator: { model: "model-a" },
      "fullstack-dev": { model: "model-b" },
    };
    for (const retired of ["project-manager", "drt", " project-manager "]) {
      const warnings = getOpencodeDoctorWarningsV2(
        { plugins: ["@mstar-harness/opencode-v2@latest"], agents: baseAgents, default_agent: retired },
        ALL_ROLES,
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain(`default_agent "${retired.trim()}" is retired`);
      expect(warnings[0]).toContain('"orchestrator"');
      expect(warnings[0]).toContain('"build"');
    }
    for (const allowed of ["orchestrator", "build", undefined]) {
      const config: Record<string, unknown> = { plugins: ["@mstar-harness/opencode-v2@latest"], agents: baseAgents };
      if (allowed !== undefined) config.default_agent = allowed;
      expect(getOpencodeDoctorWarningsV2(config, ALL_ROLES)).toEqual([]);
    }
  });
});

describe("diagnoseOpencodeV2Host", () => {
  test("validates a V2 config and returns no warnings when roles carry models", () => {
    const root = tempRoot(V2_CONFIG);
    const result = diagnoseOpencodeV2Host(root, ALL_ROLES);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  test("real doctor path warns about the retired agents.project-manager.model key", () => {
    const retiredRoot = tempRoot({
      plugins: ["@mstar-harness/opencode-v2@latest"],
      agents: { "project-manager": { model: "old-model" } },
    });
    roots.push(retiredRoot);
    const retiredResult = diagnoseOpencodeV2Host(retiredRoot, []);
    expect(retiredResult.errors).toEqual([]);
    expect(retiredResult.warnings).toEqual([
      "agents.project-manager.model is retired; rename it to agents.orchestrator.model (or remove it).",
    ]);

    const cleanRoot = tempRoot(V2_CONFIG);
    roots.push(cleanRoot);
    const cleanResult = diagnoseOpencodeV2Host(cleanRoot, []);
    expect(cleanResult.errors).toEqual([]);
    expect(cleanResult.warnings).toEqual([]);
  });

  test("refuses a V1 config as missing the V2 plugin slot", () => {
    const root = tempRoot(V1_CONFIG);
    const result = diagnoseOpencodeV2Host(root, ALL_ROLES);
    expect(result.errors).toEqual([
      "Missing @mstar-harness/opencode-v2 plugin entry in `plugins` (string or {package} form).",
    ]);
  });

  test("a missing config file reports the read error once", () => {
    const root = tempRoot(null);
    const result = diagnoseOpencodeV2Host(root, ALL_ROLES);
    expect(result.errors).toEqual([`Missing config file: ${join(root, "opencode.json")}`]);
  });
});

describe("OpenCode MCP doctor health", () => {
  test("a resolved V2 doctor requires the nested mcp.servers shape", () => {
    const root = mkdtempSync(join(tmpdir(), "opencode-v2-mcp-gen-"));
    roots.push(root);
    writeMcpConfig(root, {
      mcp: { "morning-star": { type: "local", command: ["npx", "@mstar-harness/cli", "mcp"] } },
    });
    const flat = diagnoseMcpTarget("opencode", root, MCP_RUNTIME, { requireNestedV2Shape: true });
    expect(flat.status).toBe("mismatch");
    expect(flat.errors.join("\n")).toContain("legacy flat");
    expect(flat.errors.join("\n")).toContain("mstar init --target opencode --scope global");
    expect(flat.errors.join("\n")).not.toContain("opencode-generation");

    const nestedRoot = mkdtempSync(join(tmpdir(), "opencode-v2-mcp-gen-nested-"));
    roots.push(nestedRoot);
    writeMcpConfig(nestedRoot, {
      mcp: { servers: { "morning-star": { type: "local", command: ["npx", "@mstar-harness/cli", "mcp"] } } },
    });
    const nested = diagnoseMcpTarget("opencode", nestedRoot, MCP_RUNTIME, { requireNestedV2Shape: true });
    expect(nested.status).toBe("aligned");
    expect(nested.errors).toEqual([]);
  });

  test("healthy V2 MCP config keeps the doctor envelope on its exit-0 path", async () => {
    const projectRoot = mkdtempSync(join(tmpdir(), "opencode-v2-doctor-project-"));
    const homeRoot = mkdtempSync(join(tmpdir(), "opencode-v2-doctor-home-"));
    roots.push(projectRoot, homeRoot);
    writeFileSync(join(projectRoot, "opencode.json"), JSON.stringify(V2_CONFIG));
    writeMcpConfig(homeRoot, { mcp: V2_CONFIG.mcp });

    const home = spyOn(os, "homedir").mockReturnValue(homeRoot);
    try {
      const doctor = getLocalCommandDefinitions().find(({ id }) => id === "doctor");
      expect(doctor).toBeDefined();
      if (!doctor) return;
      const doctorsContext: InvocationContext = {
        cwd: projectRoot, controlRoot: null,
        versions: { engine: null, cli: "test", plugin: null, host: null, platform: null },
        signal: new AbortController().signal,
        effects: {
          readInput: async () => "",
          spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
          startDashboard: async () => { throw new Error("unused"); },
          startView: async () => { throw new Error("unused"); },
          openBrowser: async () => {},
        },
      };
      const result = await doctor.execute({ target: "opencode", scope: "project" }, doctorsContext);
      expect(result).toMatchObject({ status: "ok" });
      expect(result.data.mcpHealth.status).toBe("aligned");
    } finally {
      home.mockRestore();
    }
  });
});

describe("doctor OpenCode options", () => {
  test("publishes no --opencode-generation option and refuses it as an unknown input", async () => {
    const doctor = getLocalCommandDefinitions().find(({ id }) => id === "doctor");
    expect(doctor?.cli.options.map(({ key }) => key)).not.toContain("generation");
    const context: InvocationContext = {
      cwd: process.cwd(), controlRoot: null,
      versions: { engine: null, cli: "test", plugin: null, host: null, platform: null },
      signal: new AbortController().signal,
      effects: {
        readInput: async () => "",
        spawn: async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" }),
        startDashboard: async () => { throw new Error("unused"); },
        startView: async () => { throw new Error("unused"); },
        openBrowser: async () => {},
      },
    };
    const refused = await executeCommand("doctor", { target: "opencode", scope: "project", generation: "v2" }, context);
    expect(refused).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
  });
});
