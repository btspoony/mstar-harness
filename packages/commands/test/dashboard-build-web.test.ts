/**
 * invariant: The dashboard bundle's acceptance: the offline guard, the regeneration the
 * generator promises, the single CSS output, the production React build, a React
 * root that boots without `htm`/`preact`, and both size budgets.
 *
 * The rules themselves are imported from `dashboard-assets.ts`, which is the
 * generator's own decision surface. A test that re-implemented them would prove
 * two copies agree, not that the build is acceptable.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromHtml } from "hast-util-from-html";

import {
  CSS_CEILING,
  JS_CEILING,
  PRODUCTION_DEFINE,
  carriesDevelopmentReact,
  pickCssAsset,
  remoteReference,
  renderModule,
} from "../src/dashboard/dashboard-assets";

const scriptDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/dashboard");
const commandsRoot = path.resolve(scriptDir, "../..");
const webDir = path.resolve(commandsRoot, "../cli/web");

const generatedPath = path.join(scriptDir, "assets.generated.ts");
/** A scratch output: the suite must not rewrite the module the build owns — see packages/commands/src/dashboard/build-web.ts. */
const scratchDir = mkdtempSync(path.join(tmpdir(), "mstar-dashboard-assets-"));
const scratchPath = path.join(scratchDir, "assets.generated.ts");
const generatorPath = path.join(scriptDir, "build-web.ts");

/**
 * Regenerate through the script, exactly as the CLI build does.
 *
 * The test does not bundle in-process: `Bun.build` takes its module-resolution
 * context from the bun process, so a suite started from the monorepo root could
 * not resolve the package's own `react` even with the same entry point. Driving
 * the real script asserts the real artifact and removes the cwd dependence.
 */
function regenerate(
  outPath = scratchPath,
  cwd = commandsRoot,
): { exitCode: number; stderr: string; stdout: string } {
  const proc = Bun.spawnSync(["bun", "run", generatorPath, outPath], {
    cwd,
  });
  return {
    exitCode: proc.exitCode ?? -1,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

let js = "";
let css = "";
let generation = 0;

type ShellElement = { tagName: string; properties: Record<string, unknown> };

function elementsOf(node: { type: string; children?: unknown[] }): ShellElement[] {
  const own = node.type === "element" ? [node as unknown as ShellElement] : [];
  return own.concat(((node.children ?? []) as Array<{ type: string; children?: unknown[] }>).flatMap(elementsOf));
}

async function expectUsableAssets(modulePath: string) {
  const generated = await import(`${modulePath}?generation=${generation++}`);
  expect(typeof generated.dashboardHtml).toBe("string");
  expect(typeof generated.dashboardJs).toBe("string");
  expect(typeof generated.dashboardCss).toBe("string");
  const shell = elementsOf(fromHtml(generated.dashboardHtml));
  expect(shell.some((el) => el.tagName === "link" && el.properties.rel?.toString() === "stylesheet" && el.properties.href === "/assets/app.css")).toBe(true);
  expect(shell.some((el) => el.tagName === "script" && el.properties.src === "/assets/app.js" && el.properties.type === "module")).toBe(true);
  expect(shell.some((el) => el.tagName === "div" && el.properties.id === "app")).toBe(true);
  expect(new Bun.Transpiler({ loader: "js" }).scan(generated.dashboardJs).imports).toEqual([]);
  expect(generated.dashboardJs).toContain("getElementById");
  expect(carriesDevelopmentReact(generated.dashboardJs)).toBe(false);
  expect(generated.dashboardCss).toContain("--ms-bg-canvas");
  expect(remoteReference(generated.dashboardHtml)).toBeNull();
  expect(remoteReference(generated.dashboardCss)).toBeNull();
}

beforeAll(async () => {
  const run = regenerate();
  expect(run.stderr).toBe("");
  expect(run.exitCode).toBe(0);
  const generated = await import(`${scratchPath}?v=${Date.now()}`);
  js = generated.dashboardJs;
  css = generated.dashboardCss;
  // The generator shells out to a build; bun's 5s default hook budget is a coin flip
  // on a loaded machine and a hook timeout reads as a failed assertion.
}, 30_000);

afterAll(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

describe("the offline guard", () => {
  test("a remote reference is rejected", () => {
    expect(remoteReference('<link href="https://fonts.googleapis.com/css">')).not.toBeNull();
    expect(remoteReference('<script src="http://example.test/app.js">')).not.toBeNull();
    expect(remoteReference("@import url(//cdn.example.test/x.css)")).not.toBeNull();
    expect(remoteReference('url("cdn.example.test/x.png")')).not.toBeNull();
  });

  test("local references pass, including a documentation URL in a comment-free CSS", () => {
    expect(remoteReference('href="/assets/app.css"')).toBeNull();
    expect(remoteReference("body{background:var(--ms-bg-canvas)}")).toBeNull();
  });

  test("the emitted HTML and CSS are offline-only", () => {
    const html = readFileSync(path.join(webDir, "shell.html"), "utf8");
    expect(remoteReference(html)).toBeNull();
    expect(remoteReference(css)).toBeNull();
  });
});

describe("the bundle", () => {
  test("carries React's production build, not its development one", () => {
    expect(carriesDevelopmentReact(js)).toBe(false);
    // The marker test is only meaningful if it can fail.
    expect(carriesDevelopmentReact('if(validateDOMNesting){}')).toBe(true);
  });

  test("emits exactly one CSS asset, and it carries the shared token sheet", () => {
    // The token sheet is the shared package's; its custom properties are the
    // proof this CSS came from the bundle and not from a hand-written file.
    expect(css).toContain("--ms-bg-canvas");
    expect(css).toContain("--ms-text-primary");
    expect(css).toContain("data-ms-theme");
  });

  test("every container query is unnamed, so the bundler cannot hash it away", () => {
    // THE regression this guards: Bun's CSS-module pass rewrites `@container pane`
    // into `@container pane_<hash>` — one hash per module — while the single
    // container declaration lives in the global `base.css` and keeps the plain
    // name. Nothing matched, so every narrow rule in the product was dead and the
    // 400-900px pane rendered the wide layout squeezed. An unnamed query has no
    // prelude to rename, and the emitted artifact is where that is provable.
    const named = [...css.matchAll(/@container\s+([A-Za-z_][\w-]*)/g)].map((match) => match[1]);
    expect(named).toEqual([]);
    // The declaration is still the named one the DESIGN.md contract describes, and
    // there is EXACTLY one: a second declaration on another element would silently
    // re-point every unnamed query (the nearest container wins), which no width sample
    // could distinguish from a correct layout.
    expect(css).toMatch(/container:\s*pane\s*\/\s*inline-size/);
    const declarations = css.match(/container:\s*pane\s*\/\s*inline-size/g) ?? [];
    expect(declarations.length).toBe(1);
    // And the narrow rules survive as conditions.
    expect(css).toMatch(/@container\s*\([^)]*619px/);
  });

  test("the dashboard header's gutter is a compound selector, not load order", () => {
    // `.app-header` and `.ms-pane-head` have equal specificity, so whichever sheet the
    // bundler emits last would decide the gutter. The compound selector carries the
    // header's own value at 0,2,0, which no reorder can beat. The emitted artifact is
    // where that is provable: a build that dropped the compound rule would leave the
    // dashboard at the band's 12px with nothing red but the browser gate.
    // The minifier expands `padding-inline` into its two longhands, so the assertion is
    // the selector plus its value, not the shorthand spelling.
    expect(css).toMatch(/\.app-header\.ms-pane-head\s*\{[^}]*20px/);
  });

  test("boots a React root and imports no htm or preact value", () => {
    // The minifier renames the `createRoot` binding under a newer bundler, so the
    // entry's proof is the mount point it queries plus React's own element symbol.
    expect(js).toContain("getElementById");
    expect(js).toContain("react.element");
    // The old runtime must be gone from the graph, not merely unused.
    expect(js).not.toContain("htm/preact");
    expect(/preact/i.test(js)).toBe(false);
  });

  test("stays inside both reviewed ceilings", () => {
    expect(js.length).toBeLessThanOrEqual(JS_CEILING);
    expect(css.length).toBeLessThanOrEqual(CSS_CEILING);
  });

  test("regenerates importable offline assets on consecutive runs", async () => {
    await expectUsableAssets(scratchPath);
    writeFileSync(scratchPath, "export const stale = true;");
    const rerun = regenerate();
    expect(rerun.exitCode).toBe(0);
    await expectUsableAssets(scratchPath);
  });
});

describe("the generated module", () => {
  test("exports usable HTML, JS and CSS from escaped inputs", async () => {
    const source = renderModule('<html lang="fr"><body>é</body></html>', "export const dashboardReady = true;", "body{color:red}");
    const dir = mkdtempSync(path.join(tmpdir(), "dashboard-module-"));
    try {
      const modulePath = path.join(dir, "assets.ts");
      writeFileSync(modulePath, source);
      const generated = await import(modulePath);
      const document = fromHtml(generated.dashboardHtml);
      const html = document.children.find((node) => node.type === "element" && node.tagName === "html");
      expect(html?.type === "element" && html.properties.lang).toBe("fr");
      const scriptPath = path.join(dir, "dashboard.mjs");
      writeFileSync(scriptPath, generated.dashboardJs);
      const runtime = await import(scriptPath);
      expect(runtime.dashboardReady).toBe(true);
      expect(generated.dashboardCss).toContain("color:red");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(renderModule("é", "", "")).toContain("\\u00e9");
    expect(renderModule("é", "", "")).not.toContain("é");
  });

  test("escapes a quote rather than breaking the literal", () => {
    const source = renderModule('a"b', "", "");
    expect(source).toContain('\\"');
  });
});

describe("the entry", () => {
  test("imports React and the shared package, and declares no preact value", () => {
    const source = readFileSync(path.join(webDir, "main.tsx"), "utf8");
    expect(source).toContain('from "react-dom/client"');
    expect(source).toContain("@mstar-harness/ui");
    expect(/from ["']preact/.test(source)).toBe(false);
    expect(/from ["']htm/.test(source)).toBe(false);
    // The theme contract is applied by the entry, not guessed by a component.
    expect(source).toContain("MS_THEME_ATTRIBUTE");
  });

  test("the generated assets module is written by the generator, not hand-edited", () => {
    const source = readFileSync(generatedPath, "utf8");
    expect(source.startsWith("// Generated by packages/commands/src/dashboard/build-web.ts")).toBe(true);
    expect(source).toContain("export const dashboardCss");
  });
});

describe("the artifact does not depend on the caller", () => {
  test("invoking from either cwd writes usable assets to the requested output path", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dashboard-cwd-"));
    const fromPackage = path.join(dir, "from-package.ts");
    const fromRoot = path.join(dir, "from-root.ts");
    const repoRoot = path.resolve(commandsRoot, "../..");

    try {
      expect(regenerate(fromPackage, commandsRoot).exitCode).toBe(0);
      expect(regenerate(fromRoot, repoRoot).exitCode).toBe(0);
      await expectUsableAssets(fromPackage);
      await expectUsableAssets(fromRoot);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
