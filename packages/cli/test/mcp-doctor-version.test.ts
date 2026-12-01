import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions, type CommandEnvelope } from "@mstar-harness/commands";
import { createMcpEffects } from "../src/mcp/effects.js";
import { createContextResolver } from "../src/mcp/stdio.js";
import { reportSurfaceVersions } from "../src/utils.js";

function noteOf(envelope: CommandEnvelope): string {
  const body: unknown = envelope.status === "ok" ? envelope.data : envelope.details;
  if (body === null || typeof body !== "object" || !("pluginVersionNote" in body)) {
    throw new Error("doctor envelope has no pluginVersionNote");
  }
  const note = (body as { pluginVersionNote?: unknown }).pluginVersionNote;
  if (typeof note !== "string") throw new Error("pluginVersionNote is not a string");
  return note;
}

describe("MCP doctor CLI version", () => {
  test("reports the CLI manifest version the shell reports", async () => {
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: unknown };
    if (typeof manifest.version !== "string" || manifest.version === "") throw new Error("CLI manifest has no version");
    const workspace = mkdtempSync(path.join(os.tmpdir(), "mstar-mcp-doctor-"));
    try {
      const definition = getCommandDefinitions().find((entry) => entry.id === "doctor");
      if (definition === undefined) throw new Error("missing command: doctor");
      const installed = "0.0.1";
      const effects = { ...createMcpEffects([]), detectPluginVersion: () => installed };
      const context = await createContextResolver({ workspace })(
        definition,
        undefined,
        new AbortController().signal,
        [],
        effects,
      );
      expect(context.versions).toBe(reportSurfaceVersions);
      expect(context.versions.cli).toBe(manifest.version);
      const envelope = await definition.execute({ target: "omp", scope: "project" }, context);
      const note = noteOf(envelope);
      expect(note).toContain(manifest.version);
      expect(note).toContain(installed);
      expect(note).not.toContain("unknown");
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
