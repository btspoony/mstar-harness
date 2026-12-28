import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectInstalledPackage } from "./opencode-v2-smoke.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function installedFixture(options: { id?: string; effect?: boolean; nestedReference?: boolean; fullSkill?: boolean; bootstrap?: boolean; mcpConfig?: boolean } = {}): string {
  const root = mkdtempSync(join(tmpdir(), "opencode-v2-smoke-fixture-"));
  roots.push(root);
  const assets = {
    "AGENTS.md": "# Harness rules\n",
    "harness-agents/orchestrator.md": "---\nname: orchestrator\n---\n",
    "harness-commands/amazing-audit.md": "---\nname: amazing-audit\n---\n",
    "harness-skills/mstar-verification/SKILL.md": "---\nname: mstar-verification\n---\n",
    "harness-skills-full/mstar-roles/SKILL.md": "---\nname: mstar-roles\n---\n",
  };
  if (options.bootstrap === false) delete (assets as Partial<typeof assets>)["AGENTS.md"];
  if (options.nestedReference !== false) {
    Object.assign(assets, { "harness-skills/mstar-verification/references/shared/evidence-contract.md": "nested reference\n" });
  }
  if (options.fullSkill === false) delete (assets as Partial<typeof assets>)["harness-skills-full/mstar-roles/SKILL.md"];
  if (options.mcpConfig === true) Object.assign(assets, { "mcp.json": '{"mcpServers":{}}\n' });
  for (const [path, contents] of Object.entries(assets)) {
    const target = join(root, path);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, contents);
  }
  writeFileSync(join(root, "package.json"), JSON.stringify({
    name: "@mstar-harness/opencode-v2",
    version: "0.0.0-test",
    type: "module",
    main: "./dist/mstar.js",
    engines: { node: ">=24.18.0", bun: ">=1.4.0" },
  }));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist/mstar.js"), `export default { id: ${JSON.stringify(options.id ?? "morning-star-harness")}, ${options.effect === false ? "" : "effect: () => {}"} };\n`);
  return root;
}

describe("OpenCode V2 installed package smoke", () => {
  test("imports the installed entry with Node and finds package-local assets and engines", async () => {
    const result = await inspectInstalledPackage(installedFixture());
    expect(result).toMatchObject({
      runtime: "node",
      id: "morning-star-harness",
      lifecycle: "effect",
      assets: {
        agent: true,
        command: true,
        skill: true,
        nestedReference: true,
        fullSkill: true,
        bootstrap: true,
      },
      engines: { node: ">=24.18.0", bun: ">=1.4.0" },
    });
    expect(result.nodeVersion).toMatch(/^v\d+\./);
  });

  test("rejects an installed entry with the wrong plugin identity", async () => {
    await expect(inspectInstalledPackage(installedFixture({ id: "wrong-plugin" }))).rejects.toThrow(/plugin id/);
  });

  test("rejects an installed entry without the Effect lifecycle", async () => {
    await expect(inspectInstalledPackage(installedFixture({ effect: false }))).rejects.toThrow(/Effect lifecycle/);
  });

  test("rejects a packed skill tree missing a nested reference", async () => {
    await expect(inspectInstalledPackage(installedFixture({ nestedReference: false }))).rejects.toThrow(/nested reference/);
  });

  test("rejects a packed install missing the full-only skill asset", async () => {
    await expect(inspectInstalledPackage(installedFixture({ fullSkill: false }))).rejects.toThrow(/full skill asset/);
  });

  test("rejects a packed install missing the AGENTS.md bootstrap asset", async () => {
    await expect(inspectInstalledPackage(installedFixture({ bootstrap: false }))).rejects.toThrow(/bootstrap asset/);
  });

  test("rejects a packed install that ships a default mcp.json", async () => {
    await expect(inspectInstalledPackage(installedFixture({ mcpConfig: true }))).rejects.toThrow(/mcp\.json/);
  });
});
