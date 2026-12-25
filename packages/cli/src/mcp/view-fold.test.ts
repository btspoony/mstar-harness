import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as commands from "@mstar-harness/commands";
import * as commandsLazy from "@mstar-harness/commands/lazy";
import {
  RUNTIME_TOOL_PROFILE,
  commandFamiliesFor,
  commandFamilyLoaders,
  getCommandSchemas,
  isSeatDefinition,
  selectToolProfile,
  toolProfileOf,
  type CommandDefinition,
} from "@mstar-harness/commands/lazy";
import { FAMILY_PURPOSE, definitionForCall, familyToolName, foldFamilyTools, publishedTriple } from "./fold.js";
import { seatDefinitions } from "./server.js";
import { createMcpEffects } from "./effects.js";
import { CommanderError } from "commander";
import { cliDefinitionsFor, mapParserError } from "../command-adapter.js";

async function viewDefinitions(): Promise<readonly CommandDefinition[]> {
  const loaders: object = commandFamilyLoaders;
  const loader: unknown = Reflect.get(loaders, "view");
  expect(typeof loader).toBe("function");
  if (typeof loader !== "function") throw new Error("view family loader missing");
  return Reflect.apply(loader, undefined, []) as Promise<readonly CommandDefinition[]>;
}

describe("view family lazy routing", () => {
  test("commandFamiliesFor resolves only the view token to the view family", () => {
    expect(commandFamiliesFor("view")).toEqual(["view"]);
    expect(commandFamiliesFor("serve")).toEqual([]);
    expect(commandFamiliesFor("decisions")).toEqual([]);
  });

  test("commandFamilyLoaders.view resolves view serve, view decisions, and view list", async () => {
    const definitions = await viewDefinitions();
    expect(definitions.map((entry) => entry.id)).toEqual(["view.serve", "view.decisions", "view.list"]);
    expect(definitions.map((entry) => entry.cli.path)).toEqual([["view", "serve"], ["view", "decisions"], ["view", "list"]]);
  });

  test("loading the view family does not eagerly load the view server, generated assets, or qrcode", () => {
    const commandsSrc = resolve(import.meta.dir, "../../../commands/src");
    const familyPath = join(commandsSrc, "families/view.ts");
    const scratch = mkdtempSync(join(tmpdir(), "mstar-view-lazy-"));
    try {
      const tracePath = join(scratch, "trace.txt");
      writeFileSync(tracePath, "", "utf8");
      const preload = join(scratch, "preload.ts");
      writeFileSync(preload, [
        'import { appendFileSync, readFileSync } from "node:fs";',
        "Bun.plugin({",
        '  name: "mstar-view-load-trace",',
        "  setup(build) {",
        '    build.onLoad({ filter: /view\\/(server|assets\\.generated)\\.ts$/ }, (args) => {',
        "      appendFileSync(process.env.MSTAR_TRACE!, `${args.path}\\n`);",
        '      return { contents: readFileSync(args.path, "utf8"), loader: "ts" };',
        "    });",
        "  },",
        "});",
      ].join("\n"), "utf8");
      const script = join(scratch, "entry.ts");
      writeFileSync(script, [
        `const family = await import(${JSON.stringify(familyPath)});`,
        "const definitions = family.getViewCommandDefinitions();",
        'if (!Array.isArray(definitions) || definitions.length !== 3) throw new Error("view family did not publish all three definitions");',
        'const qrcodeLoaded = () => Object.keys(require.cache).some((key) => key.includes("/qrcode/"));',
        "const before = qrcodeLoaded();",
        'const qr = await family.renderTerminalQr("http://127.0.0.1:4123/?token=synthetic");',
        'console.log(JSON.stringify({ before, after: qrcodeLoaded(), qrLength: qr.length }));',
      ].join("\n"), "utf8");
      const proc = Bun.spawnSync([process.execPath, "--preload", preload, script], {
        env: { ...process.env, MSTAR_TRACE: tracePath },
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(proc.exitCode, proc.stderr.toString()).toBe(0);
      const result = JSON.parse(proc.stdout.toString().trim()) as { before: boolean; after: boolean; qrLength: number };
      expect(result.before).toBe(false);
      expect(result.after).toBe(true);
      expect(result.qrLength).toBeGreaterThan(0);
      const trace = readFileSync(tracePath, "utf8").split("\n").filter((line) => line.length > 0);
      expect(trace.map((path) => path.replace(commandsSrc, ""))).toEqual([]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe("view family publication and reachability", () => {
  test("all view ids join the runtime tool profile", async () => {
    expect(RUNTIME_TOOL_PROFILE).toContain("view.serve");
    expect(RUNTIME_TOOL_PROFILE).toContain("view.decisions");
    expect(RUNTIME_TOOL_PROFILE).toContain("view.list");
    expect(toolProfileOf("view.serve")).toBe("runtime");
    expect(toolProfileOf("view.decisions")).toBe("runtime");
    expect(toolProfileOf("view.list")).toBe("runtime");
    const definitions = await viewDefinitions();
    const selection = selectToolProfile(definitions, "runtime");
    expect(selection.published.map((entry) => entry.id)).toEqual(["view.serve", "view.decisions", "view.list"]);
    expect(selection.hidden).toEqual([]);
  });

  test("view decisions and list stay leaf-reachable and read-only while view serve keeps the service effect", async () => {
    const definitions = await viewDefinitions();
    const decisions = definitions.find((entry) => entry.id === "view.decisions");
    const list = definitions.find((entry) => entry.id === "view.list");
    const serve = definitions.find((entry) => entry.id === "view.serve");
    expect(decisions).toBeDefined();
    expect(list).toBeDefined();
    expect(serve).toBeDefined();
    expect(decisions!.effects).toEqual(["read"]);
    expect(list!.effects).toEqual(["read"]);
    expect(serve!.effects).toEqual(["service"]);
    expect(isSeatDefinition(decisions!)).toBe(false);
    expect(isSeatDefinition(list!)).toBe(false);
    expect(commands.isCoordinatorSeatCommand("view.decisions")).toBe(false);
    expect(commands.isCoordinatorSeatCommand("view.list")).toBe(false);
    const leaf = seatDefinitions(definitions, "leaf");
    for (const id of ["view.serve", "view.decisions", "view.list"]) {
      const original = definitions.find((entry) => entry.id === id)!;
      expect(leaf.find((entry) => entry.id === id)?.execute).toBe(original.execute as never);
    }
  });

  test("FAMILY_PURPOSE.view folds the family to mstar_view with serve, decisions, and list actions", async () => {
    expect(typeof FAMILY_PURPOSE.view).toBe("string");
    expect(FAMILY_PURPOSE.view!.length).toBeGreaterThan(0);
    const definitions = await viewDefinitions();
    const folded = foldFamilyTools(definitions.map((definition) => ({
      definition,
      input: getCommandSchemas([definition])[0]!.input as Readonly<Record<string, unknown>>,
    })));
    expect(folded).toHaveLength(1);
    const family = folded[0]!;
    expect(family.family).toBe("view");
    expect(family.toolName).toBe("mstar_view");
    expect(family.toolName).toBe(familyToolName("view"));
    expect(family.actions).toEqual(["serve", "decisions", "list"]);
    expect(definitionForCall(family, "serve")?.id).toBe("view.serve");
    expect(definitionForCall(family, "decisions")?.id).toBe("view.decisions");
    expect(definitionForCall(family, "list")?.id).toBe("view.list");
    expect(publishedTriple(family).toolName).toBe("mstar_view");
    expect(family.description.startsWith(FAMILY_PURPOSE.view!)).toBe(true);
    const properties: unknown = Reflect.get(family.descriptorView, "properties");
    const action = properties !== null && typeof properties === "object" ? Reflect.get(properties, "action") : undefined;
    const actionEnum = action !== null && typeof action === "object" ? Reflect.get(action, "enum") : undefined;
    expect(actionEnum).toEqual(["serve", "decisions", "list"]);
  });
});

describe("CLI adapter view routing", () => {
  test("loads only the view family for view serve, view decisions, and view list", async () => {
    const cases: ReadonlyArray<readonly [readonly string[], string]> = [
      [["node", "mstar", "view", "serve", "--bind", "127.0.0.1"], "view.serve"],
      [["node", "mstar", "view", "decisions", "--pending"], "view.decisions"],
      [["node", "mstar", "view", "list", "--pending"], "view.list"],
    ];
    for (const [argv, id] of cases) {
      const loaded = await cliDefinitionsFor(argv);
      expect(loaded.map((definition) => definition.id)).toEqual(["view.serve", "view.decisions", "view.list"]);
      const envelope = mapParserError(
        new CommanderError(2, "commander.unknownOption", "error: unknown option '--bogus'"),
        argv,
        loaded,
      );
      expect(envelope?.command).toBe(id);
    }
  });
});

describe("view effects and terminal QR", () => {
  test("createMcpEffects exposes startView", () => {
    const effects: object = createMcpEffects([]);
    expect(typeof Reflect.get(effects, "startView")).toBe("function");
  });

  test("createMcpEffects.startView forwards the request and registers a closable connection-scoped handle", () => {
    const cliPackage = resolve(import.meta.dir, "../..");
    const lazyDist = join(cliPackage, "../commands/dist/lazy.js");
    const scratch = mkdtempSync(join(tmpdir(), "mstar-view-effects-"));
    try {
      const child = join(scratch, "effects-child.ts");
      writeFileSync(child, `
        import { expect, mock, test } from "bun:test";
        // The mocked package boundary can only be observed from a fresh runner.
        const actual = await import(${JSON.stringify(lazyDist)});
        const requests: unknown[] = [];
        const closed: string[] = [];
        mock.module("@mstar-harness/commands/lazy", () => ({
          ...actual,
          startView: async (request: unknown) => {
            requests.push(request);
            return {
              url: "http://127.0.0.1:4567/?token=synthetic",
              port: 4567,
              async close() { closed.push("closed"); },
            };
          },
        }));
        const { createMcpEffects } = await import(${JSON.stringify(join(import.meta.dir, "effects.ts"))});
        test("startView publishes a closable handle", async () => {
          const services: Array<{ close(): Promise<void> }> = [];
          const effects = createMcpEffects(services);
          const handle = await effects.startView({
            harnessDir: "/tmp/synthetic/.mstar",
            port: 0,
            bind: "127.0.0.1",
            lang: "auto",
          });
          expect(handle).toMatchObject({ url: "http://127.0.0.1:4567/?token=synthetic", port: 4567 });
          expect(requests).toEqual([{ harnessDir: "/tmp/synthetic/.mstar", port: 0, bind: "127.0.0.1", lang: "auto" }]);
          expect(services).toHaveLength(1);
          await Promise.all(services.map((service) => service.close()));
          expect(closed).toEqual(["closed"]);
        });
      `, "utf8");
      const result = Bun.spawnSync([process.execPath, "test", child], {
        cwd: cliPackage,
        stdout: "pipe",
        stderr: "pipe",
      });
      const output = `${new TextDecoder().decode(result.stdout)}${new TextDecoder().decode(result.stderr)}`;
      expect(output).toContain("1 pass");
      expect(result.exitCode).toBe(0);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  test("renderTerminalQr returns a non-empty terminal QR string", async () => {
    const commandsEntry: object = commands;
    const lazyEntry: object = commandsLazy;
    const render: unknown = Reflect.get(commandsEntry, "renderTerminalQr") ?? Reflect.get(lazyEntry, "renderTerminalQr");
    expect(typeof render).toBe("function");
    if (typeof render !== "function") return;
    const qr = await Reflect.apply(render, undefined, ["http://127.0.0.1:4123/?token=synthetic"]);
    expect(typeof qr).toBe("string");
    const text = qr as string;
    expect(text.trim().length).toBeGreaterThan(0);
    expect(text.split("\n").length).toBeGreaterThan(3);
  });
});
