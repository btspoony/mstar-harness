import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = path.resolve(import.meta.dir, "../../..");
const designSystemDir = path.join(repoRoot, "design-system");
const tokensPath = path.join(designSystemDir, "tokens.css");
const snapshotScript = path.join(designSystemDir, "snapshot.ts");
const buildScript = path.join(repoRoot, "packages/cli/web-view/build.ts");
const generatedPath = path.join(repoRoot, "packages/commands/src/view/assets.generated.ts");

function run(args: string[], cwd: string) {
  const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe" });
  const decode = (chunk: Uint8Array | null | undefined) =>
    chunk ? new TextDecoder().decode(chunk) : "";
  return {
    exitCode: result.exitCode,
    stdout: decode(result.stdout),
    stderr: decode(result.stderr),
  };
}

function cssBlock(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(source);
  return match?.[1] ?? "";
}

function tokenDeclarations(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of body.matchAll(/(--ms-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    out.set(match[1]!, match[2]!.trim());
  }
  return out;
}

const COLOR_VALUE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

describe("design-system source", () => {
  test("ships the prototype baseline, token sheet, and snapshot script", () => {
    for (const name of [
      "tokens.css",
      "prototype.html",
      "snapshot.json",
      "snapshot.ts",
      "prototype-baseline.ts",
      "README.md",
    ]) {
      expect(existsSync(path.join(designSystemDir, name))).toBe(true);
    }
  });

  test("tokens.css declares light and dark --ms-* token sets", () => {
    const css = readFileSync(tokensPath, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const light = tokenDeclarations(cssBlock(css, ":root"));
    const dark = tokenDeclarations(cssBlock(css, '[data-ms-theme="dark"]'));
    expect(light.size).toBeGreaterThan(0);
    expect(dark.size).toBeGreaterThan(0);
    const lightColors = [...light].filter(([, value]) => COLOR_VALUE.test(value));
    expect(lightColors.length).toBeGreaterThan(0);
    expect([...dark.keys()].sort()).toEqual(lightColors.map(([name]) => name).sort());
    for (const [name, lightValue] of lightColors) {
      const darkValue = dark.get(name);
      expect(COLOR_VALUE.test(darkValue ?? "")).toBe(true);
      expect(darkValue).not.toBe(lightValue);
    }
  });

  test("snapshot check passes against the committed prototype", () => {
    const result = run(["bun", "run", snapshotScript, "--check"], repoRoot);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("prototype snapshot is current");
  });

  test("the view build reads design-system/tokens.css", () => {
    const source = readFileSync(buildScript, "utf8");
    const match = /const tokensPath = path\.resolve\(webViewDir, "([^"]+)"\);/.exec(source);
    expect(match).not.toBeNull();
    expect(path.resolve(path.dirname(buildScript), match![1]!)).toBe(tokensPath);
  });

  test("the view build emits a pure-ASCII offline module with the design tokens", async () => {
    const previous = existsSync(generatedPath) ? readFileSync(generatedPath, "utf8") : null;
    try {
      const result = run(["bun", "run", buildScript], repoRoot);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("view build: wrote");

      const source = readFileSync(generatedPath, "utf8");
      expect(source).toMatch(/^[\x00-\x7f]*$/);
      expect(source).not.toMatch(/https?:\/\/|\/\/cdn\.|fonts\.googleapis/i);

      // see packages/cli/web-view/build.ts — static import cannot see the just-generated module; cache-bust like build.ts does.
      const generated = (await import(`${pathToFileURL(generatedPath).href}?t=${Date.now()}`)) as {
        viewCss: string;
      };
      expect(generated.viewCss).toMatch(/--ms-[a-z0-9-]+\s*:/);
      expect(generated.viewCss).toContain('[data-ms-theme="dark"]');
      expect(generated.viewCss.startsWith(readFileSync(tokensPath, "utf8").trimEnd())).toBe(true);
      expect(generated.viewCss.indexOf("--ms-font-mono")).toBeLessThan(
        generated.viewCss.indexOf("--ms-success-soft"),
      );
    } finally {
      if (previous === null) rmSync(generatedPath, { force: true });
      else writeFileSync(generatedPath, previous, "utf8");
    }
  });
});
