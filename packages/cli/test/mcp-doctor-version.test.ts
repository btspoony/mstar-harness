import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions, type CommandEnvelope } from "@mstar-harness/commands";
import { createMcpEffects } from "../src/mcp/effects.js";
import { createContextResolver } from "../src/mcp/stdio.js";

function noteOf(envelope: CommandEnvelope): string {
  const body: unknown = envelope.status === "ok" ? envelope.data : envelope.details;
  if (body === null || typeof body !== "object" || !("pluginVersionNote" in body)) {
    throw new Error("doctor envelope has no pluginVersionNote");
  }
  const note = (body as { pluginVersionNote?: unknown }).pluginVersionNote;
  if (typeof note !== "string") throw new Error("pluginVersionNote is not a string");
  return note;
}

function manifestVersion(url: URL): string {
  const manifest = JSON.parse(readFileSync(url, "utf8")) as { version?: unknown };
  if (typeof manifest.version !== "string" || manifest.version === "") throw new Error(`manifest has no version: ${url.pathname}`);
  return manifest.version;
}

describe("MCP doctor CLI version", () => {
  test("compares an installed plugin with the CLI manifest version", async () => {
    const cliVersion = manifestVersion(new URL("../package.json", import.meta.url));
    const engineVersion = manifestVersion(new URL("../../engine/package.json", import.meta.url));
    const installedPlugin = "0.0.1";
    const home = mkdtempSync(path.join(os.tmpdir(), "mstar-mcp-doctor-"));
    const pluginDir = path.join(home, "plugins", "managed", "morning-star-harness", ".kimi-plugin");
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(path.join(pluginDir, "plugin.json"), JSON.stringify({ name: "morning-star-harness", version: installedPlugin }));
    const priorHome = process.env.KIMI_CODE_HOME;
    process.env.KIMI_CODE_HOME = home;
    try {
      const definition = getCommandDefinitions().find((entry) => entry.id === "doctor");
      if (definition === undefined) throw new Error("missing command: doctor");
      const effects = createMcpEffects([]);
      const context = await createContextResolver()(
        definition,
        undefined,
        new AbortController().signal,
        [],
        effects,
      );
      expect(context.versions.cli).toBe(cliVersion);
      expect(context.versions.engine).toBe(engineVersion);
      expect(context.versions.platform).toBe(`${process.platform}/${process.arch}`);
      const detected = effects.detectPluginVersion?.({ target: "kimi", scope: "global" });
      expect(detected).toBe(installedPlugin);
      const envelope = await definition.execute({ target: "kimi", scope: "global" }, context);
      const note = noteOf(envelope);
      expect(note).toContain(cliVersion);
      expect(note).toContain(installedPlugin);
      expect(note).not.toContain("unknown");
    } finally {
      if (priorHome === undefined) delete process.env.KIMI_CODE_HOME;
      else process.env.KIMI_CODE_HOME = priorHome;
      rmSync(home, { recursive: true, force: true });
    }
  });
});
