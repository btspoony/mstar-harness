import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scaffoldHarness } from "@mstar-harness/engine/application";
import { executeCommand } from "../src/definitions.js";
import type { InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mstar-design-md-loop-"));
  tempDirs.push(dir);
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  return dir;
}

function commitAll(repo: string, message: string): string {
  execFileSync("git", ["add", "-A"], { cwd: repo, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", message], { cwd: repo, stdio: "ignore" });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
}

function makeContext(cwd: string, stderrLines: string[] = []): InvocationContext {
  return {
    cwd,
    launchDirectory: false,
    sessionId: "test-session",
    sessionIdSource: "explicit",
    signal: new AbortController().signal,
    effects: {
      writeStderr(line: string) {
        stderrLines.push(line);
      },
      async spawn({ argv, cwd: spawnCwd, env }) {
        try {
          const out = execFileSync(argv[0]!, argv.slice(1), {
            cwd: spawnCwd,
            env: { ...process.env, ...env },
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          });
          return { exitCode: 0, stdout: out, stderr: "" };
        } catch (error) {
          const err = error as { status?: number; stdout?: string | Buffer; stderr?: string | Buffer };
          return {
            exitCode: typeof err.status === "number" ? err.status : 1,
            stdout: typeof err.stdout === "string" ? err.stdout : err.stdout?.toString("utf8") ?? "",
            stderr: typeof err.stderr === "string" ? err.stderr : err.stderr?.toString("utf8") ?? "",
          };
        }
      },
    },
  };
}

function writeFile(repo: string, rel: string, content: string): string {
  const full = path.join(repo, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
  return full;
}

function validDesignMd(extra = ""): string {
  return `---
version: 0.1.0
name: "Sample Design"
description: "Sample light theme; dark theme at DESIGN.dark.md."
colors:
  background-100: "#ffffff"
  gray-1000: "#171717"
  gray-900: "#595959"
  surface-page: "#ffffff"
  surface-card: "#f5f5f5"
  chart-1: "#0066cc"
typography:
  copy-14:
    fontFamily: Geist Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0
spacing:
  base: 4px
  1: 4px
  2: 8px
rounded:
  sm: 6px
  md: 12px
components:
  button-primary:
    backgroundColor: "{colors.gray-1000}"
    textColor: "{colors.background-100}"
geometry:
  bodyTypography: "{typography.copy-14}"
  controlHeights:
    sm: "26px"
    md: "30px"
  rowHeights:
    head: "34px"
  tabHeight: "32px"
surfacePatterns:
  settingsContainer: "GroupCard + ListRow"
${extra}---

# Sample Design
`;
}

function validDarkDesignMd(): string {
  return validDesignMd().replace(
    `colors:
  background-100: "#ffffff"
  gray-1000: "#171717"
  gray-900: "#595959"
  surface-page: "#ffffff"
  surface-card: "#f5f5f5"
  chart-1: "#0066cc"`,
    `colors:
  background-100: "#111111"
  gray-1000: "#f5f5f5"
  gray-900: "#b0b0b0"
  surface-page: "#111111"
  surface-card: "#1a1a1a"
  chart-1: "#58a6ff"`,
  );
}

function validFixture(overrides?: { controlHSm?: string; chart1Dark?: string; extraDarkToken?: Record<string, string> }): string {
  return JSON.stringify(
    {
      themes: {
        light: {
          primitive: {
            "background-100": "#ffffff",
            "gray-1000": "#171717",
            "gray-900": "#595959",
            "spacing-1": "4px",
            "spacing-2": "8px",
            "radius-control": "6px",
            "radius-container": "12px",
            "typo-copy-14-family": "Geist Sans",
            "typo-copy-14-size": "14px",
            "typo-copy-14-weight": "400",
            "typo-copy-14-line": "1.5",
            "typo-copy-14-tracking": "0",
            "control-h-sm": overrides?.controlHSm ?? "26px",
            "control-h-md": "30px",
            "row-h-head": "34px",
            "tab-h": "32px",
            "font-sans": "Geist Sans",
          },
          semantic: {
            "surface-page": "#ffffff",
            "surface-card": "#f5f5f5",
            "chart-1": "#0066cc",
          },
          component: {
            "btn-bg": "#171717",
          },
        },
        dark: {
          primitive: {
            "background-100": "#111111",
            "gray-1000": "#1a1a1a",
            "gray-900": "#b0b0b0",
            "spacing-1": "4px",
            "spacing-2": "8px",
            "radius-control": "6px",
            "radius-container": "12px",
            "typo-copy-14-family": "Geist Sans",
            "typo-copy-14-size": "14px",
            "typo-copy-14-weight": "400",
            "typo-copy-14-line": "1.5",
            "typo-copy-14-tracking": "0",
            "control-h-sm": overrides?.controlHSm ?? "26px",
            "control-h-md": "30px",
            "row-h-head": "34px",
            "tab-h": "32px",
            "font-sans": "Geist Sans",
            ...(overrides?.extraDarkToken ?? {}),
          },
          semantic: {
            "surface-page": "#111111",
            "surface-card": "#1a1a1a",
            "chart-1": overrides?.chart1Dark ?? "#58a6ff",
          },
          component: {
            "btn-bg": "#f5f5f5",
          },
        },
      },
    },
    null,
    2,
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("V7-C1a conditional design-system skill seed & init-skill", () => {
  test("scaffoldHarness seeds design-system skill only for repos with DESIGN.md or design-system/", async () => {
    const backend = makeTempRepo();
    writeFile(backend, "src/index.ts", "export const ok = true;\n");
    await scaffoldHarness(backend);
    expect(fs.existsSync(path.join(backend, ".agents/skills/design-system/SKILL.md"))).toBe(false);
    expect(fs.existsSync(path.join(backend, ".agents/skills/corpus-discovery/SKILL.md"))).toBe(true);

    const withDoc = makeTempRepo();
    writeFile(withDoc, "DESIGN.md", validDesignMd());
    await scaffoldHarness(withDoc);
    const seededPath = path.join(withDoc, ".agents/skills/design-system/SKILL.md");
    expect(fs.existsSync(seededPath)).toBe(true);
    const content = fs.readFileSync(seededPath, "utf8");
    const lineCount = content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
    expect(lineCount).toBeLessThanOrEqual(60);
    expect(Buffer.byteLength(content, "utf8")).toBeLessThan(2500);
    expect(content).toContain('kind: "design-system"');
    expect(content).toContain("sync_commit:");
    expect(content).toContain("covered_paths:");

    const withDir = makeTempRepo();
    fs.mkdirSync(path.join(withDir, "design-system"), { recursive: true });
    await scaffoldHarness(withDir);
    expect(fs.existsSync(path.join(withDir, ".agents/skills/design-system/SKILL.md"))).toBe(true);
  });

  test("design-md init-skill seeds, respects --force, refuses symlinks, and refreshes only AGENTS.md marker interior", async () => {
    const repo = makeTempRepo();
    const claudeContent = "# CLAUDE.md\n\nDo not touch.\n";
    writeFile(repo, "CLAUDE.md", claudeContent);
    writeFile(
      repo,
      "AGENTS.md",
      "# Header\n\n<!-- mstar:repo-skills:start -->\n- stale\n<!-- mstar:repo-skills:end -->\n\n# Footer\n",
    );
    writeFile(repo, ".agents/skills/verify-app/SKILL.md", '---\nname: verify-app\ndescription: "Local verification checklist."\n---\n');
    const externalDir = makeTempRepo();
    writeFile(externalDir, "SKILL.md", '---\nname: escaped\ndescription: "Should never appear."\n---\n');
    fs.symlinkSync(externalDir, path.join(repo, ".agents/skills/escaped-link"));
    const head = commitAll(repo, "init repo");

    const ctx = makeContext(repo);
    const invalidInput = await executeCommand("design-md.init-skill", { projectDir: "" }, ctx);
    expect(invalidInput.code).toBe("command.invalid-input");
    const first = await executeCommand("design-md.init-skill", { projectDir: repo }, ctx);
    expect(first.status).toBe("ok");
    if (first.status !== "ok") return;
    expect(first.data).toMatchObject({ created: true, overwritten: false, skipped: false, syncCommit: head, agentsIndexUpdated: true });

    const agentsAfter = fs.readFileSync(path.join(repo, "AGENTS.md"), "utf8");
    expect(agentsAfter.startsWith("# Header\n\n<!-- mstar:repo-skills:start -->")).toBe(true);
    expect(agentsAfter.endsWith("<!-- mstar:repo-skills:end -->\n\n# Footer\n")).toBe(true);
    expect(agentsAfter).toContain("design-system");
    expect(agentsAfter).toContain("verify-app");
    expect(agentsAfter).not.toContain("escaped-link");
    expect(agentsAfter).not.toContain("mstar-prepare");
    expect(fs.readFileSync(path.join(repo, "CLAUDE.md"), "utf8")).toBe(claudeContent);

    const skillPath = path.join(repo, ".agents/skills/design-system/SKILL.md");
    fs.writeFileSync(skillPath, "custom edit\n", "utf8");
    const second = await executeCommand("design-md.init-skill", { projectDir: repo }, ctx);
    expect(second.status).toBe("ok");
    if (second.status === "ok") expect(second.data).toMatchObject({ skipped: true, overwritten: false });
    expect(fs.readFileSync(skillPath, "utf8")).toBe("custom edit\n");

    const forced = await executeCommand("design-md.init-skill", { projectDir: repo, force: true }, ctx);
    expect(forced.status).toBe("ok");
    if (forced.status === "ok") expect(forced.data).toMatchObject({ overwritten: true, skipped: false });
    expect(fs.readFileSync(skillPath, "utf8")).toContain('kind: "design-system"');

    const noMarkerRepo = makeTempRepo();
    const rawAgents = "# Plain AGENTS\n\nNo marker block here.\n";
    writeFile(noMarkerRepo, "AGENTS.md", rawAgents);
    const noMarkerRes = await executeCommand("design-md.init-skill", { projectDir: noMarkerRepo }, makeContext(noMarkerRepo));
    expect(noMarkerRes.status).toBe("ok");
    if (noMarkerRes.status === "ok") expect(noMarkerRes.data).toMatchObject({ agentsIndexUpdated: false, agentsIndexReason: "markers-missing" });
    expect(fs.readFileSync(path.join(noMarkerRepo, "AGENTS.md"), "utf8")).toBe(rawAgents);

    const symlinkRepo = makeTempRepo();
    const outside = makeTempRepo();
    fs.mkdirSync(path.join(symlinkRepo, ".agents/skills"), { recursive: true });
    fs.symlinkSync(outside, path.join(symlinkRepo, ".agents/skills/design-system"));
    const refused = await executeCommand("design-md.init-skill", { projectDir: symlinkRepo }, makeContext(symlinkRepo));
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("design-md.init-skill.symlink-refused");
  });
});

describe("V7-C1a mstar lint --type design-md 4 hard checks", () => {
  test("passes a clean Tier 2 repo with fixture sync, CSS vars, AA contrast, single-source, and .mstarc design_system_check", async () => {
    const repo = makeTempRepo();
    writeFile(
      repo,
      ".mstarc",
      "[config]\ndesign_system_check=bun scripts/check-ds.ts\n",
    );
    writeFile(
      repo,
      "DESIGN.md",
      validDesignMd(
        `primitiveGlobs:\n  - "src/primitives/**/*.{ts,tsx,css}"\ndesignSystem:\n  fixture: "src/ds/fixture.json"\n  consumerRoots:\n    - "src/app"\n  generatedStylesheet: "src/app/tokens.css"\n`,
      ),
    );
    writeFile(
      repo,
      "DESIGN.dark.md",
      validDesignMd().replace(
        `colors:
  background-100: "#ffffff"
  gray-1000: "#171717"
  gray-900: "#595959"
  surface-page: "#ffffff"
  surface-card: "#f5f5f5"
  chart-1: "#0066cc"`,
        `colors:
  background-100: "#111111"
  gray-1000: "#f5f5f5"
  gray-900: "#b0b0b0"
  surface-page: "#111111"
  surface-card: "#1a1a1a"
  chart-1: "#58a6ff"`,
      ),
    );
    writeFile(
      repo,
      "src/ds/fixture.json",
      validFixture().replace('"gray-1000": "#1a1a1a"', '"gray-1000": "#f5f5f5"'),
    );
    writeFile(repo, "src/app/tokens.css", ":root { --surface-page: #ffffff; --legacy-gen: #000; }\n");
    writeFile(repo, "src/app/view.css", ".panel { background: var(--surface-page); }\n");
    writeFile(repo, "src/app/View.tsx", 'export const View = () => <div className="bg-(--surface-card)" />;\n');
    writeFile(repo, "src/app/Card.vue", '<template><div class="card" /></template><style>.card { color: var(--gray-1000); }</style>\n');
    writeFile(repo, "src/app/Badge.svelte", '<style>.badge { background: var(--chart-1); }</style><span>ok</span>\n');
    writeFile(repo, "src/primitives/Button.tsx", 'export const Button = () => <button className="h-[var(--control-h-md)]" />;\n');
    writeFile(repo, "src/primitives/button.css", ".btn { height: var(--control-h-md); }\n");
    const base = commitAll(repo, "clean tier 2");

    const stderr: string[] = [];
    const res = await executeCommand("lint", { target: repo, type: "design-md", diffBase: base }, makeContext(repo, stderr));
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    const data = res.data as Record<string, unknown>;
    expect(data.configuredCheck).toBe("bun scripts/check-ds.ts");
    expect(stderr.some((line) => line.includes("design-md.fixture.unexpressed"))).toBe(true);
    expect((data.fixtureSync as { ok: boolean }).ok).toBe(true);
    expect((data.cssVars as { ok: boolean; checkedFiles: number }).checkedFiles).toBe(4);
    expect((data.contrast as { ok: boolean }).ok).toBe(true);
    expect((data.singleSource as { ok: boolean }).ok).toBe(true);
  });

  test("catches fixture drift, stale doc key, per-theme dangling CSS var, self-cycle, AA contrast, primitive hardcode, diff-base consumer override, and expired allowlist", async () => {
    const repo = makeTempRepo();
    writeFile(
      repo,
      "DESIGN.md",
      validDesignMd(
        `primitiveGlobs:\n  - "src/primitives/**/*.{ts,tsx,css}"\ndesignSystem:\n  fixture: "src/ds/fixture.json"\n  consumerRoots:\n    - "src/app"\n`,
      ),
    );
    writeFile(repo, "DESIGN.dark.md", validDarkDesignMd());
    writeFile(repo, "src/ds/fixture.json", validFixture());
    writeFile(repo, "src/app/LegacyPage.tsx", 'export const Legacy = () => <div className="h-7.5 text-[13px]" />;\n');
    writeFile(repo, "src/primitives/Input.tsx", 'export const Input = () => <input className="h-9 rounded-sm" />;\n');
    const base = commitAll(repo, "base with untouched legacy consumer");

    writeFile(
      repo,
      "src/ds/fixture.json",
      validFixture({ controlHSm: "28px", chart1Dark: "#1b1f24", extraDarkToken: { "dark-only": "#223344" } }),
    );
    writeFile(repo, "src/app/broken.css", ".x { color: var(--dark-only); }\n");
    writeFile(repo, "src/app/cycle.ts", 'const css = "--loop: url(https://example.com/a) var(--loop);";\nexport default css;\n');
    writeFile(repo, "src/app/NewPage.tsx", 'export const NewPage = () => <div className="h-7.5" />;\n');
    writeFile(
      repo,
      ".design-system-allowlist.json",
      JSON.stringify([
        {
          rule: "primitive-hardcode",
          file: "src/primitives/Input.tsx",
          key: "h-9",
          expires: "2020-01-01",
          approvedBy: "owner",
        },
      ]),
    );
    commitAll(repo, "introduce drift");

    const res = await executeCommand("lint", { target: repo, type: "design-md", diffBase: base }, makeContext(repo));
    expect(res.status).toBe("refused");
    if (res.status !== "refused") return;
    const rows = (res.details?.results as { violations: { code: string; message: string }[] }[]) ?? [];
    const violations = rows.flatMap((r) => r.violations);
    const codes = new Set(violations.map((v) => v.code));

    expect(codes.has("design-md.fixture.drift")).toBe(true);
    expect(codes.has("design-md.css.dangling-var")).toBe(true);
    expect(codes.has("design-md.css.self-cycle")).toBe(true);
    expect(codes.has("design-md.contrast.nontext-aa")).toBe(true);
    expect(codes.has("design-md.single-source.primitive-hardcode")).toBe(true);
    expect(codes.has("design-md.single-source.consumer-override")).toBe(true);
    expect(codes.has("design-md.single-source.allowlist-expired")).toBe(true);

    const consumerMessages = violations
      .filter((v) => v.code === "design-md.single-source.consumer-override")
      .map((v) => v.message);
    expect(consumerMessages.some((m) => m.includes("NewPage.tsx"))).toBe(true);
    expect(consumerMessages.some((m) => m.includes("LegacyPage.tsx"))).toBe(false);

    const danglingMsg = violations.find((v) => v.code === "design-md.css.dangling-var")?.message ?? "";
    expect(danglingMsg).toContain('theme "light"');
  });

  test("ignores commented var(--*) in TSX/template-literal CSS, catches quoted object-literal self-cycle, strips design_system_check quotes, and checks untracked consumer files under --diff-base HEAD", async () => {
    const repo = makeTempRepo();
    writeFile(repo, ".mstarc", '[config]\ndesign_system_check = "pnpm ds:check"\n');
    writeFile(
      repo,
      "DESIGN.md",
      validDesignMd(
        `designSystem:\n  consumerRoots:\n    - "src/app"\n`,
      ),
    );
    writeFile(repo, "DESIGN.dark.md", validDarkDesignMd());
    writeFile(
      repo,
      "src/app/Commented.tsx",
      [
        "// var(--ignored-line)",
        "/* var(--ignored-block) */",
        'export const escaped = (s: string) => s.replace(/>/g, "&gt;"); // var(--retired)',
        "export const Commented = () => (",
        "  <div>",
        "    {/* var(--ignored-jsx) */}",
        '    <button className="h-[var(--control-h-md)]" />',
        '    <div data-x="1" /> // var(--ignored-after-self-close)',
        "    <div></div>; // var(--retired-after-close-tag)",
        "    <style>{`/* --c: var(--c); */ .ok { color: var(--gray-1000); height: var(--control-h-md); }`}</style>",
        "  </div>",
        ");",
        "",
      ].join("\n"),
    );
    commitAll(repo, "clean commented tsx");

    const cleanRes = await executeCommand("lint", { target: repo, type: "design-md", diffBase: "HEAD" }, makeContext(repo));
    expect(cleanRes.status).toBe("ok");
    if (cleanRes.status === "ok") {
      expect((cleanRes.data as Record<string, unknown>).configuredCheck).toBe("pnpm ds:check");
    }

    writeFile(
      repo,
      "src/app/ObjCycle.tsx",
      'const quote = /"/;\nexport const style = { "--loop": "url(https://example.com) var(--loop)" };\nexport const photo = { width: 640, height: 480 };\n',
    );
    writeFile(
      repo,
      "src/app/UntrackedOverride.tsx",
      'const buttonStyle = { height: 34 };\nconst compact = true;\nconst parts = { button: compact ? { height: 36 } : { height: 38 }, photo: { height: 520 }, label: { content: "height: 2rem" } };\nexport const Page = () => <div className="h-7.5" style={{ height: 30 }}><button style={buttonStyle} /><span style={parts.button} /><em style={parts.height} /></div>;\n',
    );
    writeFile(repo, "src/app/inline.css", ".x {\nheight: 1.5rem;\n}\n");
    fs.symlinkSync(".", path.join(repo, "src/app/again"));
    const badRes = await executeCommand("lint", { target: repo, type: "design-md", diffBase: "HEAD" }, makeContext(repo));
    expect(badRes.status).toBe("refused");
    if (badRes.status !== "refused") return;
    const rows = (badRes.details?.results as { violations: { code: string; message: string }[] }[]) ?? [];
    const violations = rows.flatMap((r) => r.violations);
    const codes = new Set(violations.map((v) => v.code));
    expect(codes.has("design-md.css.self-cycle")).toBe(true);
    expect(codes.has("design-md.single-source.consumer-override")).toBe(true);
    const cssOverrideMsg = violations.find((v) => v.message.includes("inline.css"))?.message ?? "";
    expect(cssOverrideMsg).toContain("inline.css:2");
    expect(violations.some((v) => v.message.includes("height: 30"))).toBe(true);
    expect(violations.some((v) => v.message.includes("height: 34"))).toBe(true);
    expect(violations.some((v) => v.message.includes("height: 36"))).toBe(true);
    expect(violations.some((v) => v.message.includes("height: 38"))).toBe(true);
    expect(violations.some((v) => v.message.includes("height: 480"))).toBe(false);
    expect(violations.some((v) => v.message.includes("height: 520"))).toBe(false);
    expect(violations.some((v) => v.message.includes("height: 2rem"))).toBe(false);

    const typoRepo = makeTempRepo();
    writeFile(typoRepo, "DESIGN.md", validDesignMd(`designSystem:\n  consumerRoots:\n    - "src/missing-dir"\n`));
    const typoRes = await executeCommand("lint", { target: typoRepo, type: "design-md" }, makeContext(typoRepo));
    expect(typoRes.status).toBe("refused");
    if (typoRes.status === "refused") {
      const typoCodes = new Set(((typoRes.details?.results as { violations: { code: string }[] }[]) ?? []).flatMap((r) => r.violations).map((v) => v.code));
      expect(typoCodes.has("design-md.css.consumer-root-missing")).toBe(true);
    }
  });

  test("resolves generatedStylesheet tokens and still rejects undeclared consumer variables", async () => {
    const repo = makeTempRepo();
    writeFile(
      repo,
      "DESIGN.md",
      validDesignMd(`designSystem:\n  consumerRoots:\n    - "src/app"\n  generatedStylesheet: "src/app/tokens.css"\n`),
    );
    writeFile(
      repo,
      "src/app/tokens.css",
      `:root {\n  --ms-bg-surface: #ffffff;\n  --ms-space-2: 8px;\n  /* --ms-commented: 1px; */\n}\n[data-ms-theme="dark"] {\n  --ms-bg-surface: #14171b;\n  --ms-dark-only: #123456;\n}\n`,
    );
    writeFile(repo, "src/app/view.css", ".panel { background: var(--ms-bg-surface); gap: var(--ms-space-2); }\n");
    writeFile(repo, "src/app/View.tsx", 'export const View = () => <div style={{ gap: "var(--ms-space-2)" }} />;\n');

    const clean = await executeCommand("lint", { target: repo, type: "design-md" }, makeContext(repo));
    expect(clean.status).toBe("ok");
    if (clean.status !== "ok") return;
    const data = clean.data as Record<string, unknown>;
    expect((data.cssVars as { ok: boolean }).ok).toBe(true);
    expect((data.cssVars as { checkedFiles: number }).checkedFiles).toBe(2);

    writeFile(repo, "src/app/bad.css", ".bad { color: var(--ms-nonexistent); }\n");
    const bad = await executeCommand("lint", { target: repo, type: "design-md" }, makeContext(repo));
    expect(bad.status).toBe("refused");
    if (bad.status !== "refused") return;
    const violations = ((bad.details?.results as { violations: { code: string; message: string }[] }[]) ?? []).flatMap((r) => r.violations);
    const dangling = violations.find((v) => v.code === "design-md.css.dangling-var");
    expect(dangling?.message).toContain("--ms-nonexistent");
  });

  test("refuses a missing generatedStylesheet even without consumer roots and does not cascade dangling-var violations", async () => {
    const repo = makeTempRepo();
    writeFile(repo, "DESIGN.md", validDesignMd(`designSystem:\n  generatedStylesheet: "design-system/missing.css"\n`));

    const res = await executeCommand("lint", { target: repo, type: "design-md" }, makeContext(repo));
    expect(res.status).toBe("refused");
    if (res.status !== "refused") return;
    const violations = ((res.details?.results as { violations: { code: string; fix?: string }[] }[]) ?? []).flatMap((r) => r.violations);
    const missing = violations.find((v) => v.code === "design-md.css.generated-stylesheet-missing");
    expect(missing).toBeDefined();
    expect(missing?.fix).toBeTruthy();

    const consumerRepo = makeTempRepo();
    writeFile(
      consumerRepo,
      "DESIGN.md",
      validDesignMd(`designSystem:\n  consumerRoots:\n    - "src/app"\n  generatedStylesheet: "design-system/missing.css"\n`),
    );
    writeFile(consumerRepo, "src/app/view.css", ".panel { color: var(--ms-bg-surface); }\n");
    const consumerRes = await executeCommand("lint", { target: consumerRepo, type: "design-md" }, makeContext(consumerRepo));
    expect(consumerRes.status).toBe("refused");
    if (consumerRes.status !== "refused") return;
    const consumerViolations = ((consumerRes.details?.results as { violations: { code: string }[] }[]) ?? []).flatMap((r) => r.violations);
    expect(consumerViolations.some((v) => v.code === "design-md.css.generated-stylesheet-missing")).toBe(true);
    expect(consumerViolations.some((v) => v.code === "design-md.css.dangling-var")).toBe(false);
  });

  test("runs the cssVars check for a present generatedStylesheet with no consumer roots", async () => {
    const repo = makeTempRepo();
    writeFile(
      repo,
      "DESIGN.md",
      validDesignMd(`designSystem:\n  generatedStylesheet: "design-system/tokens.css"\n`),
    );
    writeFile(repo, "design-system/tokens.css", ":root { --ms-bg-surface: #ffffff; }\n");

    const res = await executeCommand("lint", { target: repo, type: "design-md" }, makeContext(repo));
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    const cssVars = (res.data as Record<string, unknown>).cssVars as { ok: boolean; checkedFiles: number };
    expect(cssVars.ok).toBe(true);
    expect(cssVars.checkedFiles).toBe(0);
  });

  test("refuses symlink-escaped and root-escaped generatedStylesheet paths", async () => {
    const repo = makeTempRepo();
    const outside = makeTempRepo();
    writeFile(outside, "tokens.css", ":root { --ms-outside: #ffffff; }\n");
    writeFile(
      repo,
      "DESIGN.md",
      validDesignMd(`designSystem:\n  consumerRoots:\n    - "src/app"\n  generatedStylesheet: "src/app/tokens.css"\n`),
    );
    writeFile(repo, "src/app/view.css", ".panel { color: var(--ms-bg-surface); }\n");
    fs.mkdirSync(path.join(repo, "src/app"), { recursive: true });
    fs.symlinkSync(path.join(outside, "tokens.css"), path.join(repo, "src/app/tokens.css"));

    const linked = await executeCommand("lint", { target: repo, type: "design-md" }, makeContext(repo));
    expect(linked.status).toBe("refused");
    if (linked.status === "refused") {
      const violations = ((linked.details?.results as { violations: { code: string; message: string; fix?: string }[] }[]) ?? []).flatMap((r) => r.violations);
      const unreadable = violations.find((v) => v.code === "design-md.css.generated-stylesheet-unreadable");
      expect(unreadable?.message).toContain("symlink");
      expect(unreadable?.fix).toBeTruthy();
      expect(violations.some((v) => v.code === "design-md.css.dangling-var")).toBe(false);
    }

    const escapeRepo = makeTempRepo();
    writeFile(
      escapeRepo,
      "DESIGN.md",
      validDesignMd(`designSystem:\n  consumerRoots:\n    - "src/app"\n  generatedStylesheet: "../outside.css"\n`),
    );
    writeFile(escapeRepo, "src/app/view.css", ".panel { color: var(--ms-bg-surface); }\n");
    const escaped = await executeCommand("lint", { target: escapeRepo, type: "design-md" }, makeContext(escapeRepo));
    expect(escaped.status).toBe("refused");
    if (escaped.status === "refused") {
      const violations = ((escaped.details?.results as { violations: { code: string; message: string }[] }[]) ?? []).flatMap((r) => r.violations);
      expect(violations.some((v) => v.code === "design-md.css.generated-stylesheet-unreadable" && v.message.includes("escapes"))).toBe(true);
      expect(violations.some((v) => v.code === "design-md.css.dangling-var")).toBe(false);
    }
  });
});

function semanticDesignMd(): string {
  return `---
version: 1.0.0
name: "Semantic Design"
description: "Semantic role tokens with a single-file dark theme."
colors:
  bg-canvas: "#f6f7f8"
  bg-surface: "#ffffff"
  text-primary: "#191c20"
  text-secondary: "#565d67"
  text-muted: "#6d727b"
  accent: "#2f6fed"
  success: "#17784a"
  warning: "#96590a"
  danger: "#b3261e"
typography:
  page-title:
    fontFamily: Geist Sans
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: 0
  screen-title:
    fontFamily: Geist Sans
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0
  emphasis:
    fontFamily: Geist Sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0
  body:
    fontFamily: Geist Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0
spacing:
  base: 4px
  1: 4px
  2: 8px
  3: 12px
  4: 16px
  6: 24px
rounded:
  sm: 4px
designSystem:
  generatedStylesheet: "design-system/tokens.css"
---

# Semantic Design
`;
}

const SEMANTIC_TOKENS_CSS = `[data-ms-theme="dark"] {
  --ms-bg-canvas: #0c0e11;
  --ms-bg-surface: #14171b;
  --ms-text-primary: #e7eaee;
  --ms-text-secondary: #a4acb7;
  --ms-text-muted: #7c8491;
  --ms-accent: #7aa2ff;
  --ms-success: #4cbd85;
  --ms-warning: #dda65c;
  --ms-danger: #f08078;
}
`;

describe("mstar lint --type design-md default target", () => {
  test("defaults to repo-root DESIGN.md and reports semantic completeness and dark contrast", async () => {
    const repo = makeTempRepo();
    writeFile(repo, "DESIGN.md", semanticDesignMd());
    writeFile(repo, "design-system/tokens.css", SEMANTIC_TOKENS_CSS);
    const res = await executeCommand("lint", { type: "design-md", profile: "mstar" }, makeContext(repo));
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    const data = res.data as { completeness: { level: string }; contrast: { measurements: { theme: string }[] } };
    expect(data.completeness.level).not.toBe("BELOW_MVP");
    expect(data.contrast.measurements.length).toBeGreaterThan(0);
    expect(data.contrast.measurements.some((m) => m.theme === "dark")).toBe(true);
  });

  test("refuses with lint.corpus.absent and recovery when repo-root DESIGN.md is absent", async () => {
    const repo = makeTempRepo();
    writeFile(repo, "README.md", "# Empty\n");
    const res = await executeCommand("lint", { type: "design-md", profile: "mstar" }, makeContext(repo));
    expect(res.status).toBe("refused");
    if (res.status !== "refused") return;
    expect(res.code).toBe("lint.corpus.absent");
    expect(String(res.details?.recovery ?? "")).toContain("DESIGN.md");
    expect(String(res.details?.recovery ?? "")).toContain("mstar lint --type design-md");
    expect(fs.existsSync(path.join(repo, "DESIGN.md"))).toBe(false);
  });
});

describe("mstar lint --type design-md single-source consumerMode", () => {
  const primitiveGlobsOnly = `primitiveGlobs:\n  - "src/primitives/**/*.{ts,tsx}"\n`;
  const withConsumerRoots = `${primitiveGlobsOnly}designSystem:\n  consumerRoots:\n    - "src/app"\n`;

  test("reports skipped-no-consumer-roots and names designSystem.consumerRoots when consumerRoots is absent even with --diff-base", async () => {
    const repo = makeTempRepo();
    writeFile(repo, "DESIGN.md", validDesignMd(primitiveGlobsOnly));
    writeFile(repo, "src/primitives/Button.tsx", "export const Button = () => <button />;\n");
    writeFile(repo, "src/app/Page.tsx", "export const Page = () => <div />;\n");
    commitAll(repo, "base");
    writeFile(repo, "src/app/Page.tsx", 'export const Page = () => <div className="h-[13px]" />;\n');
    commitAll(repo, "touch consumer file");

    const stderr: string[] = [];
    const res = await executeCommand("lint", { target: repo, type: "design-md", diffBase: "HEAD~1" }, makeContext(repo, stderr));
    expect(res.status).toBe("ok");
    expect(res.exitCode).toBe(0);
    if (res.status !== "ok") return;
    const singleSource = (res.data as Record<string, unknown>).singleSource as {
      consumerMode: string;
      checkedConsumerFiles: number;
    };
    expect(singleSource.consumerMode).toBe("skipped-no-consumer-roots");
    expect(singleSource.checkedConsumerFiles).toBe(0);
    expect(stderr.join("\n")).toContain("designSystem.consumerRoots");
    expect(stderr.join("\n")).not.toContain("--diff-base");
  });

  test("reports skipped-no-consumer-roots without the --diff-base hint when consumerRoots is absent and --diff-base is not passed", async () => {
    const repo = makeTempRepo();
    writeFile(repo, "DESIGN.md", validDesignMd(primitiveGlobsOnly));
    writeFile(repo, "src/primitives/Button.tsx", "export const Button = () => <button />;\n");
    writeFile(repo, "src/app/Page.tsx", "export const Page = () => <div />;\n");
    commitAll(repo, "primitive only repo");

    const stderr: string[] = [];
    const res = await executeCommand("lint", { target: repo, type: "design-md" }, makeContext(repo, stderr));
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    const singleSource = (res.data as Record<string, unknown>).singleSource as {
      consumerMode: string;
      checkedConsumerFiles: number;
    };
    expect(singleSource.consumerMode).toBe("skipped-no-consumer-roots");
    expect(singleSource.checkedConsumerFiles).toBe(0);
    expect(stderr.join("\n")).not.toContain("--diff-base");
  });

  test("keeps skipped-no-diff-base and the --diff-base hint when consumerRoots exists without --diff-base", async () => {
    const repo = makeTempRepo();
    writeFile(repo, "DESIGN.md", validDesignMd(withConsumerRoots));
    writeFile(repo, "src/primitives/Button.tsx", "export const Button = () => <button />;\n");
    writeFile(repo, "src/app/Page.tsx", 'export const Page = () => <div className="flex" />;\n');
    commitAll(repo, "consumer roots without diff base");

    const stderr: string[] = [];
    const res = await executeCommand("lint", { target: repo, type: "design-md" }, makeContext(repo, stderr));
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    const singleSource = (res.data as Record<string, unknown>).singleSource as {
      consumerMode: string;
      checkedConsumerFiles: number;
    };
    expect(singleSource.consumerMode).toBe("skipped-no-diff-base");
    expect(singleSource.checkedConsumerFiles).toBe(0);
    expect(stderr.some((line) => line.includes("design-md.single-source.consumer-ratchet") && line.includes("--diff-base"))).toBe(true);
  });

  test("reports diff-base and detects a consumer override when consumerRoots exists with --diff-base HEAD~1", async () => {
    const repo = makeTempRepo();
    writeFile(repo, "DESIGN.md", validDesignMd(withConsumerRoots));
    writeFile(repo, "src/primitives/Button.tsx", "export const Button = () => <button />;\n");
    writeFile(repo, "src/app/Page.tsx", 'export const Page = () => <div className="flex" />;\n');
    commitAll(repo, "clean consumer baseline");
    writeFile(repo, "src/app/Page.tsx", 'export const Page = () => <div className="h-[13px]" />;\n');
    commitAll(repo, "consumer override");

    const res = await executeCommand("lint", { target: repo, type: "design-md", diffBase: "HEAD~1" }, makeContext(repo));
    expect(res.status).toBe("refused");
    expect(res.exitCode).not.toBe(0);
    if (res.status !== "refused") return;
    const singleSource = res.details?.singleSource as {
      consumerMode: string;
      checkedConsumerFiles: number;
      findings: Array<{ rule: string; file: string; key: string }>;
    };
    expect(singleSource.consumerMode).toBe("diff-base");
    expect(singleSource.checkedConsumerFiles).toBe(1);
    expect(singleSource.findings).toEqual([expect.objectContaining({
      rule: "consumer-override",
      file: "src/app/Page.tsx",
      key: "h-[13px]",
    })]);
    const rows = (res.details?.results as { violations: { code: string }[] }[]) ?? [];
    expect(rows.flatMap((r) => r.violations).some((v) => v.code === "design-md.single-source.consumer-override")).toBe(true);
  });
});
