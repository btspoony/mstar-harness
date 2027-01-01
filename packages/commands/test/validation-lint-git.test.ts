import { describe, expect, spyOn, test } from "bun:test";
import { execFileSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join } from "node:path";
import type { CommandEffects, CommandEnvelope } from "../src/types.js";
import {
  ACCEPTANCE_REPORT,
  ADR,
  captureAnnotations,
  invocation,
  lintDefinition,
  lintFiles,
  lintFilesWithCode,
  PLAN_BAD,
  PLAN_DIR,
  PLAN_OK,
  realSpawn,
  runLintInRepo,
  SPEC,
  SPECS_README,
  withRepo,
  withTree,
} from "./validation-lint.test-support.js";

function lintMarkers(result: CommandEnvelope): string[] {
  if (result.status !== "ok") return [];
  const data: unknown = result.data;
  if (typeof data !== "object" || data === null || !("results" in data) || !Array.isArray(data.results)) return [];
  const first: unknown = data.results[0];
  if (typeof first !== "object" || first === null || !("markers" in first) || !Array.isArray(first.markers)) return [];
  return first.markers.filter((marker): marker is string => typeof marker === "string");
}

describe("lint --type code pointers and Git probes", () => {
  test("a changed line with a forged path pointer is refused", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n" }, async (dir) => {
      const file = join(dir, "scan.ts");
      writeFileSync(file, "const a = 1;\n// see docs/absent-pointer.md\n");
      const advisory = await lintDefinition().execute({ target: file }, invocation(dir));
      expect(advisory).toMatchObject({ status: "ok", exitCode: 0 });
      const result = await lintDefinition().execute({ target: file, diffBase: "HEAD" }, invocation(dir, realSpawn));
      expect(result).toMatchObject({
        status: "refused",
        code: "lint.comment.pointer-unresolved",
        details: { results: [{ violations: [expect.objectContaining({ code: "lint.comment.pointer-unresolved", message: expect.stringContaining("does not resolve") })] }] },
      });
    });
  });

  test("a pointer keeps its own line while the ratchet reads the block span", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n/*\n * prose\n * see docs/absent-pointer.md\n */\nconst b = 2;\n" }, async (dir) => {
      const file = join(dir, "scan.ts");
      writeFileSync(file, "const a = 1;\n/*\n * prose\n * see docs/absent-pointer.md\n * more prose\n */\nconst b = 2;\n");
      const result = await lintDefinition().execute({ target: file, diffBase: "HEAD" }, invocation(dir, realSpawn));
      expect(result).toMatchObject({
        status: "refused",
        code: "lint.comment.pointer-unresolved",
        details: { results: [{ violations: [expect.objectContaining({ message: expect.stringContaining("at line 4") })] }] },
      });
    });
  });

  test("the ratchet reads the unit span when a line above the pointer changes", async () => {
    await withRepo({ "scan.ts": "/*\n * prose one\n * prose two\n * see docs/absent-pointer.md\n * prose three\n */\nconst b = 2;\n" }, async (dir) => {
      const file = join(dir, "scan.ts");
      writeFileSync(file, "/*\n * changed prose\n * prose two\n * see docs/absent-pointer.md\n * prose three\n */\nconst b = 2;\n");
      const result = await lintDefinition().execute({ target: file, diffBase: "HEAD" }, invocation(dir, realSpawn));
      expect(result).toMatchObject({
        status: "refused",
        code: "lint.comment.pointer-unresolved",
        details: { results: [{ violations: [expect.objectContaining({ message: expect.stringContaining("at line 4") })] }] },
      });
    });
  });

  test("an ignored build output is not a pointer anchor", async () => {
    await withRepo({ ".gitignore": "packages/gen/\n", "scan.ts": "const a = 1;\n" }, async (dir) => {
      mkdirSync(join(dir, "packages", "gen"), { recursive: true });
      writeFileSync(join(dir, "packages", "gen", "out.ts"), "export const x = 1;\n");
      const file = join(dir, "scan.ts");
      writeFileSync(file, "const a = 1;\n// see packages/gen/out.ts\n");
      const result = await lintDefinition().execute({ target: file, diffBase: "HEAD" }, invocation(dir, realSpawn));
      expect(result.code).toBe("lint.comment.pointer-unresolved");
    });
  });

  test("a pointer that resolves at HEAD passes", async () => {
    await withRepo({
      "skills/mstar-coding-behavior/references/comments.md": "# Comments\n",
      "docs/adr/implemented/testing/0007-lock.md": "Status: implemented\n",
      "scan.ts": "const a = 1;\n",
    }, async (dir) => {
      const file = join(dir, "scan.ts");
      writeFileSync(file, [
        "const a = 1;",
        "// see skills/mstar-coding-behavior/references/comments.md",
        "// see docs/adr/implemented/testing/0007-lock.md",
        "// see https://example.com/wire-format",
        "",
      ].join("\n"));
      const result = await lintDefinition().execute({ target: file, diffBase: "HEAD" }, invocation(dir, realSpawn));
      expect(result.status).toBe("ok");
    });
  });

  test("pointers resolve from the checkout root when lint runs in a subdirectory", async () => {
    await withRepo({
      "skills/mstar-coding-behavior/references/comments.md": "# Comments\n",
      "pkg/scan.ts": "const a = 1;\n",
    }, async (dir) => {
      const file = join(dir, "pkg", "scan.ts");
      writeFileSync(file, "const a = 1;\n// see skills/mstar-coding-behavior/references/comments.md\n");
      const result = await lintDefinition().execute({ target: file, diffBase: "HEAD" }, invocation(join(dir, "pkg"), realSpawn));
      expect(result.status).toBe("ok");
    });
  });

  test("the unresolved-pointer count is a second stderr line only when non-zero", async () => {
    await withTree({ "scan.ts": "// see docs/absent-pointer.md\nconst a = 1;\n" }, async (dir) => {
      const file = join(dir, "scan.ts");
      const lines: string[] = [];
      const base = invocation(dir);
      const result = await lintDefinition().execute(
        { target: file },
        { ...base, effects: { ...base.effects, writeStderr: (line) => lines.push(line) } },
      );
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lines).toEqual(["unclassified comments: 0", "unresolved comment pointers: 1"]);
      const resolved: string[] = [];
      writeFileSync(file, "// see https://example.com/wire-format\nconst a = 1;\n");
      await lintDefinition().execute(
        { target: file },
        { ...base, effects: { ...base.effects, writeStderr: (line) => resolved.push(line) } },
      );
      expect(resolved).toEqual(["unclassified comments: 0"]);
    });
  });

  test("a non-code lint never probes Git", async () => {
    await withTree({ "SKILL.md": "---\nname: valid-skill\ndescription: A fixture skill for validating documents.\n---\nA valid skill.\n" }, async (dir) => {
      let calls = 0;
      const unavailable: CommandEffects["spawn"] = async () => {
        calls += 1;
        throw Object.assign(new Error("executable not found in $PATH: git"), { code: "process.not-found", exitCode: 127 });
      };
      const result = await lintDefinition().execute({ target: join(dir, "SKILL.md") }, invocation(dir, unavailable));
      expect(result.status).toBe("ok");
      expect(calls).toBe(0);
    });
  });

  test("a baseline-carrying repo lints a non-code document with zero Git probes", async () => {
    await withTree({
      "docs/specs/architecture/store.md": `${SPEC}\nHeld at \`nsh-core = "0.8"\`.\n`,
      "scripts/version-pin-baseline.json": `${JSON.stringify([{ file: "docs/specs/architecture/store.md", line: 23, claim: 'nsh-core = "0.8"', category: "exact-pin" }], null, 2)}\n`,
    }, async (dir) => {
      let calls = 0;
      const unavailable: CommandEffects["spawn"] = async () => {
        calls += 1;
        throw Object.assign(new Error("executable not found in $PATH: git"), { code: "process.not-found", exitCode: 127 });
      };
      const result = await lintDefinition().execute(
        { target: join(dir, "docs", "specs", "architecture", "store.md"), type: "specs", profile: "mstar" },
        invocation(dir, unavailable),
      );
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(result)).toContain("version-pin-migration");
      expect(calls).toBe(0);
    });
  });

  test("a code lint falls back to the invocation directory when Git cannot start", async () => {
    await withTree({
      "docs/adr/README.md": "# ADR index\n",
      "pkg/scan.ts": "const a = 1;\n// see docs/adr/README.md\n// see docs/absent-pointer.md\n",
    }, async (dir) => {
      let calls = 0;
      const unavailable: CommandEffects["spawn"] = async () => {
        calls += 1;
        throw Object.assign(new Error("executable not found in $PATH: git"), { code: "process.not-found", exitCode: 127 });
      };
      const base = invocation(dir, unavailable);
      const lines: string[] = [];
      const result = await lintDefinition().execute(
        { target: join(dir, "pkg", "scan.ts") },
        { ...base, effects: { ...base.effects, writeStderr: (line) => lines.push(line) } },
      );
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(calls).toBe(1);
      expect(lines).toEqual(["unclassified comments: 0", "unresolved comment pointers: 1"]);
      expect(lintMarkers(result)).toEqual(["unresolved comment pointer @3: docs/absent-pointer.md"]);
    });
  });
});

describe("lint --type markdown", () => {
  const MARKDOWN_LINK_TREE = {
    "docs/guide.md": "# Guide\n\n## Target\n\nText.\n",
    "docs/index.md": "[dead](absent.md)\n[anchor](guide.md#nope)\n[good](guide.md#target)\n",
  };

  test("a dead link and a missing anchor each carry their code and line", async () => {
    await withRepo(MARKDOWN_LINK_TREE, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(result.status).toBe("refused");
      const details = result.details as { results: { file: string; violations: { code: string; line?: number }[] }[] };
      expect(details.results.map(({ file }) => file)).toEqual([join(dir, "docs", "guide.md"), join(dir, "docs", "index.md")]);
      expect(details.results[0]!.violations).toEqual([]);
      expect(details.results[1]!.violations.map(({ code, line }) => ({ code, line }))).toEqual([
        { code: "lint.markdown.link-missing-target", line: 1 },
        { code: "lint.markdown.anchor-missing", line: 2 },
      ]);
    });
  });

  test("a link that leaves the checkout is link-escapes-root", async () => {
    const outside = mkdtempSync(join(tmpdir(), "lint-markdown-outside-"));
    try {
      writeFileSync(join(outside, "far.md"), "# Far\n");
      await withRepo({ "docs/index.md": "[far](link.md)\n" }, async (dir) => {
        symlinkSync(join(outside, "far.md"), join(dir, "docs", "link.md"));
        execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
        const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
        expect(result.status).toBe("refused");
        expect(JSON.stringify(result.details)).toContain("lint.markdown.link-escapes-root");
      });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("a clean tree is ok with no violations", async () => {
    await withRepo({ "docs/index.md": "[good](guide.md#target)\n", "docs/guide.md": "# Guide\n\n## Target\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
    });
  });

  test("a governed doc copying a version refuses with its line", async () => {
    await withRepo({ "docs/guide.md": "# Guide\n\n## Floors\n\nNeeds Node >=24.18.0.\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(result.status).toBe("refused");
      const details = result.details as { results: { violations: { code: string; line?: number }[] }[] };
      expect(details.results[0]!.violations).toEqual([
        expect.objectContaining({ code: "lint.markdown.version-pin", line: 5 }),
      ]);
    });
  });

  test("an observed-environment doc reports the exemption and a changelog is out of scope", async () => {
    const exempt = "# Evidence\n\n<!-- version-pin-exempt: observed-environment -->\n\nHost ran codex-cli 0.172.0.\n";
    await withRepo({ "docs/evidence.md": exempt }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      if (result.status !== "ok") throw new Error(`expected an ok envelope, got ${result.status}`);
      const data = result.data as { results: { markers: string[] }[] };
      expect(data.results[0]!.markers).toEqual([expect.stringContaining("version-pin-exempt: observed-environment")]);
    });
    await withRepo({ "docs/CHANGELOG.md": "# Changelog\n\n## 5.0.0\n\nReleased 5.0.0.\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
    });
  });

  test("archived ADR history is exempt from a subdirectory target and a renamed adr_dir", async () => {
    const archived = (core: string): string => `${ADR.replace("## Problem", "Archived: 2026-02-01 \u2014 replaced\n\n## Problem")}\nHeld at \`${core}\`.\n`;
    await withRepo({ "docs/adr/archived/architecture/2026-01-01-old.md": archived('nsh-core = "0.8"') }, async (dir) => {
      const fromSubdir = await runLintInRepo(join(dir, "docs"), { target: ".", type: "markdown" });
      expect(fromSubdir).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(fromSubdir)).toContain("version-pin-exempt: archived-adr");
    });
    await withRepo({
      ".mstarc": "[config]\nadr_dir=governance/decisions\n",
      "governance/decisions/archived/architecture/2026-01-01-old.md": archived('nsh-core = "0.8"'),
    }, async (dir) => {
      const renamed = await runLintInRepo(dir, { target: ".", type: "markdown" });
      expect(renamed).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(renamed)).toContain("version-pin-exempt: archived-adr");
      const live = join(dir, "governance/decisions/implemented/architecture");
      mkdirSync(live, { recursive: true });
      writeFileSync(join(live, "2026-01-02-live.md"), `${ADR}\nHeld at \`live-core = "2.3"\`.\n`);
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const refused = await runLintInRepo(dir, { target: ".", type: "markdown" });
      expect(refused.status).toBe("refused");
      expect(JSON.stringify(refused)).toContain("lint.markdown.version-pin");
    });
  });

  test("the markdown arm fails a stale row for a source it reads and ignores an unread one", async () => {
    await withRepo({
      "docs/guide.md": "# Guide\n\nNeeds no version here.\n",
      "scripts/version-pin-baseline.json": `${JSON.stringify([
        { file: "docs/guide.md", line: 5, claim: "Node >=24.18.0", category: "toolchain-floor" },
        { file: "docs/elsewhere.md", line: 3, claim: "4.x", category: "cohort" },
      ], null, 2)}\n`,
    }, async (dir) => {
      const stale = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(stale.status).toBe("refused");
      expect(lintFilesWithCode(stale, "lint.version-pin-baseline-stale"))
        .toEqual([join(dir, "docs", "guide.md")]);
      const unrelated = await runLintInRepo(dir, { target: "scripts", type: "markdown" });
      expect(unrelated).toMatchObject({ status: "ok", exitCode: 0 });
    });
  });

  test("a ratchet-suppressed named document prints no notice", async () => {
    const spec = `${SPEC}\nHeld at \`nsh-core = "0.8"\`.\n`;
    await withRepo({
      "docs/specs/README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n",
      "docs/specs/architecture/store.md": spec,
      "other/readme.md": "# untouched\n",
      "scripts/version-pin-baseline.json": `${JSON.stringify([
        { file: "docs/specs/architecture/store.md", line: 23, claim: 'nsh-core = "0.8"', category: "exact-pin" },
      ], null, 2)}\n`,
    }, async (dir) => {
      writeFileSync(join(dir, "other/readme.md"), "# untouched\n\nedited\n");
      const result = await runLintInRepo(dir, { target: "docs/specs/architecture/store.md", type: "specs", diffBase: "HEAD" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(result)).not.toContain("version-pin-migration");
    });
  });

  test("wrapping is off by default and reported only under --wrap", async () => {
    const wrapped = "# Guide\n\nA paragraph that runs\nacross two physical lines.\n";
    await withRepo({ "docs/guide.md": wrapped }, async (dir) => {
      const off = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(off).toMatchObject({ status: "ok", exitCode: 0 });
      const on = await runLintInRepo(dir, { target: "docs", type: "markdown", wrap: true });
      expect(on.status).toBe("refused");
      const details = on.details as { results: { violations: { code: string; line?: number; message: string }[] }[] };
      expect(details.results[0]!.violations).toEqual([
        expect.objectContaining({ code: "lint.markdown.paragraph-wrapped", line: 3 }),
      ]);
      expect(details.results[0]!.violations[0]!.message).toContain("3-4");
    });
  });

  test("a tracked non-Markdown target resolves, and a fragment on it is unsupported", async () => {
    await withRepo({
      "docs/index.md": "[logo](assets/logo.svg) [shot](assets/shot.png) [src](../src/a.ts) [frag](assets/shot.png#id)\n",
      "docs/assets/logo.svg": "<svg></svg>\n",
      "docs/assets/shot.png": "not really a png\n",
      "src/a.ts": "const a = 1;\n",
    }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      const details = result.details as { results: { file: string; violations: { code: string; line?: number }[] }[] };
      expect(details.results[0]!.violations.map(({ code }) => code)).toEqual(["lint.markdown.anchor-unsupported-fragment"]);
    });
  });

  test("a newly tracked symlink is judged under --diff-base by its Git path", async () => {
    const outside = mkdtempSync(join(tmpdir(), "lint-markdown-alias-"));
    try {
      writeFileSync(join(outside, "far.md"), "# Far\n");
      await withRepo({ "docs/index.md": "[alias](alias.md)\n" }, async (dir) => {
        symlinkSync(join(outside, "far.md"), join(dir, "docs", "alias.md"));
        execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
        const strict = await runLintInRepo(dir, { target: "docs", type: "markdown" });
        expect(JSON.stringify(strict.details)).toContain("lint.markdown.link-escapes-root");
        const ratcheted = await runLintInRepo(dir, { target: "docs", type: "markdown", diffBase: "HEAD" });
        expect(JSON.stringify(ratcheted.details)).toContain("lint.markdown.link-escapes-root");
      });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("--wrap keeps a deleted tracked source's link-unreadable and does not crash", async () => {
    await withRepo({ "docs/guide.md": "# Guide\n\nA paragraph that runs\nacross two lines.\n" }, async (dir) => {
      rmSync(join(dir, "docs", "guide.md"));
      const without = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(JSON.stringify(without.details)).toContain("lint.markdown.link-unreadable");
      const wrapped = await runLintInRepo(dir, { target: "docs", type: "markdown", wrap: true });
      expect(JSON.stringify(wrapped.details)).toContain("lint.markdown.link-unreadable");
      expect(wrapped.status).toBe("refused");
    });
  });

  test("--wrap never judges a source the link scan rejected", async () => {
    const outside = mkdtempSync(join(tmpdir(), "lint-markdown-wrap-"));
    try {
      writeFileSync(
        join(outside, "external.md"),
        "# External\n\nA paragraph that runs\nacross two lines.\n\nAnother paragraph that also runs\nacross two lines.\n",
      );
      await withRepo({ "docs/index.md": "[alias](alias.md)\n" }, async (dir) => {
        symlinkSync(join(outside, "external.md"), join(dir, "docs", "alias.md"));
        execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
        const result = await runLintInRepo(dir, { target: "docs", type: "markdown", wrap: true });
        expect(result.status).toBe("refused");
        expect(JSON.stringify(result.details)).not.toContain("lint.markdown.paragraph-wrapped");
        const details = result.details as { results: { file: string; violations: { code: string }[] }[] };
        expect(details.results.find(({ file }) => file.endsWith("/docs/alias.md"))?.violations.map(({ code }) => code))
          .toEqual(["lint.markdown.link-escapes-root"]);
      });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("an in-checkout `..notes/` directory is accepted", async () => {
    await withRepo({ "..notes/index.md": "# Notes\n\nA paragraph that runs\nacross lines.\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "..notes", type: "markdown", wrap: true });
      expect(result.status).toBe("refused");
      const details = result.details as { results: { violations: { code: string }[] }[] };
      expect(details.results[0]!.violations.map(({ code }) => code)).toEqual(["lint.markdown.paragraph-wrapped"]);
    });
  });

  test("a specs tree at the checkout root keeps a changed document under `..notes`", async () => {
    await withRepo({
      "README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [bad](..notes/bad.md) | bad |\n",
      "..notes/bad.md": SPEC,
    }, async (dir) => {
      writeFileSync(join(dir, "..notes", "bad.md"), `${SPEC}\n## Consequences\n\nSee .mstar/plans/x.md.\n`);
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: ".", type: "specs", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.specs.local-path");
    });
  });

  test("a directory reached through an in-checkout symlink resolves without a false refusal", async () => {
    await withRepo({ "real/index.md": "[gone](absent.md)\n", "other/keep.md": "# Keep\n" }, async (dir) => {
      symlinkSync(join(dir, "real"), join(dir, "alias"), "dir");
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: "alias", type: "markdown" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.markdown.link-missing-target");
      expect(JSON.stringify(result.details)).not.toContain("other/keep.md");
    });
  });

  test("a directory outside the checkout is refused, never reported ok", async () => {
    const outside = mkdtempSync(join(tmpdir(), "lint-markdown-target-"));
    try {
      writeFileSync(join(outside, "note.md"), "# Note\n");
      await withRepo({ "docs/index.md": "# Docs\n" }, async (dir) => {
        const result = await runLintInRepo(dir, { target: outside, type: "markdown" });
        if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
        expect(result.message).toContain("is outside the checkout at");
      });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("the definition description names both new types", () => {
    expect(lintDefinition().description).toContain("knowledge");
    expect(lintDefinition().description).toContain("markdown");
    expect(lintDefinition().description).toContain("--wrap");
  });

  test("--wrap reports paragraph wrapping alongside link and version-pin findings", async () => {
    await withRepo({
      "docs/guide.md": "# Guide\n\nNeeds Node >=24.18.0.\nA paragraph that runs\nacross two physical lines.\n",
      "docs/index.md": "[dead](absent.md)\n",
    }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown", wrap: true });
      expect(result.status).toBe("refused");
      expect(lintFilesWithCode(result, "lint.markdown.paragraph-wrapped")).toEqual([join(dir, "docs", "guide.md")]);
      expect(lintFilesWithCode(result, "lint.markdown.version-pin")).toEqual([join(dir, "docs", "guide.md")]);
      expect(lintFilesWithCode(result, "lint.markdown.link-missing-target")).toEqual([join(dir, "docs", "index.md")]);
    });
  });

  test("a link-only run reports links and version pins with retention off", async () => {
    await withRepo({
      "docs/guide.md": "# Guide\n\nNeeds Node >=24.18.0.\n",
      "docs/index.md": "[dead](absent.md)\n",
    }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(result.status).toBe("refused");
      expect(lintFilesWithCode(result, "lint.markdown.link-missing-target")).toEqual([join(dir, "docs", "index.md")]);
      expect(lintFilesWithCode(result, "lint.markdown.version-pin")).toEqual([join(dir, "docs", "guide.md")]);
    });
  });

  test("--wrap opens each selected Markdown source exactly once", async () => {
    await withRepo({
      "docs/guide.md": "# Guide\n\nA paragraph that runs\nacross two physical lines.\n",
    }, async (dir) => {
      const sourcePath = join(dir, "docs", "guide.md");
      const spy = spyOn(nodeFs, "readFileSync");
      try {
        const result = await runLintInRepo(dir, { target: "docs", type: "markdown", wrap: true });
        expect(result.status).toBe("refused");
        expect(lintFilesWithCode(result, "lint.markdown.paragraph-wrapped")).toEqual([sourcePath]);
        const opens = spy.mock.calls.filter(([target]) => typeof target === "string" && target.endsWith(join("docs", "guide.md")));
        expect(opens.length).toBe(1);
      } finally {
        spy.mockRestore();
      }
    });
  });
});

describe("lint --diff-base ratchets every type", () => {
  test("a new document file is judged once Git knows it", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const added = join(dir, PLAN_DIR, "20260101-new.md");
      mkdirSync(dirname(added), { recursive: true });
      writeFileSync(added, PLAN_BAD);
      execFileSync("git", ["add", PLAN_DIR], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: join(dir, PLAN_DIR), type: "plan", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(lintFiles(result)).toEqual([added]);
    });
  });

  test("a modified document file is judged and an untouched one reports no row", async () => {
    await withRepo({ [`${PLAN_DIR}/20260102-touched.md`]: PLAN_OK, [`${PLAN_DIR}/20260103-kept.md`]: PLAN_BAD }, async (dir) => {
      writeFileSync(join(dir, PLAN_DIR, "20260102-touched.md"), `${PLAN_OK}\nExtra prose, now with TBD.\n`);
      const result = await runLintInRepo(dir, { target: join(dir, PLAN_DIR), type: "plan", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(lintFiles(result)).toEqual([join(dir, PLAN_DIR, "20260102-touched.md")]);
    });
  });

  test("a document file whose only hunk is a deletion is still a touched file", async () => {
    const base = "# Plan\n\n## Goal\nShip TBD module.\n\nA trailing prose line.\n";
    await withRepo({ [`${PLAN_DIR}/20260104-shrink.md`]: base }, async (dir) => {
      writeFileSync(join(dir, PLAN_DIR, "20260104-shrink.md"), base.replace("\nA trailing prose line.\n", ""));
      const result = await runLintInRepo(dir, { target: join(dir, PLAN_DIR, "20260104-shrink.md"), type: "plan", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(lintFiles(result)).toEqual([join(dir, PLAN_DIR, "20260104-shrink.md")]);
    });
  });

  test("a deleted document file reports nothing", async () => {
    await withRepo({ [`${PLAN_DIR}/20260105-gone.md`]: PLAN_BAD, [`${PLAN_DIR}/20260106-kept.md`]: PLAN_OK }, async (dir) => {
      rmSync(join(dir, PLAN_DIR, "20260105-gone.md"));
      const result = await runLintInRepo(dir, { target: join(dir, PLAN_DIR), type: "plan", diffBase: "HEAD" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([]);
    });
  });

  test("an explicitly named untouched document keeps its row, so clean never reads as not selected", async () => {
    await withRepo({ [`${PLAN_DIR}/20261126-demo.md`]: ACCEPTANCE_REPORT }, async (dir) => {
      const named = join(dir, PLAN_DIR, "20261126-demo.md");
      const result = await runLintInRepo(dir, { target: named, type: "acceptance", diffBase: "HEAD" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([named]);
    });
  });

  test("a deletion-only code change adds no line, so the comment above stays advisory", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n// unexplained\nconst b = 2;\n" }, async (dir) => {
      writeFileSync(join(dir, "scan.ts"), "const a = 1;\n// unexplained\n");
      const result = await runLintInRepo(dir, { target: join(dir, "scan.ts"), type: "code", diffBase: "HEAD" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
    });
  });

  test("an adr tree reports only the records the diff touches", async () => {
    await withRepo({
      "docs/adr/implemented/architecture/2026-01-01-kept.md": ADR,
      "docs/adr/archived/architecture/2026-01-02-old.md": ADR,
    }, async (dir) => {
      expect(await runLintInRepo(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD" })).toMatchObject({ status: "ok", exitCode: 0 });
      writeFileSync(join(dir, "docs/adr/archived/architecture/2026-01-02-old.md"), `${ADR}\nMore prose.\n`);
      const touched = await runLintInRepo(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD" });
      expect(touched.status).toBe("refused");
      expect(JSON.stringify(touched.details)).toContain("lint.adr.archive-line-missing");
    });
  });

  test("a specs tree judges each document: an untouched bad spec reports nothing", async () => {
    await withRepo({
      "docs/specs/README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [bad](architecture/bad.md) | bad |\n| [kept](architecture/kept.md) | kept |\n",
      "docs/specs/architecture/bad.md": "# Bad\n",
      "docs/specs/architecture/kept.md": SPEC,
    }, async (dir) => {
      writeFileSync(join(dir, "docs/specs/architecture/kept.md"), `${SPEC}\nA trailing prose line.\n`);
      const result = await runLintInRepo(dir, { target: join(dir, "docs/specs"), type: "specs", diffBase: "HEAD" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "specs")]);
      expect(JSON.stringify(result)).not.toContain("bad.md");
    });
  });

  test("a touched spec still reports the tree-level missing index", async () => {
    await withRepo({
      "docs/specs/architecture/store.md": SPEC,
      "docs/specs/architecture/other.md": SPEC,
    }, async (dir) => {
      writeFileSync(join(dir, "docs/specs/architecture/store.md"), `${SPEC}\nA trailing prose line.\n`);
      const result = await runLintInRepo(dir, { target: join(dir, "docs/specs"), type: "specs", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.specs.index-missing");
    });
  });

  test("a named document keeps its row and still runs the type's checks", async () => {
    await withRepo({ "docs/specs/architecture/store.md": SPEC }, async (dir) => {
      const named = join(dir, "docs/specs/architecture/store.md");
      const clean = await runLintInRepo(dir, { target: named, type: "specs", diffBase: "HEAD" });
      expect(clean).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(clean)).toEqual([named]);
      writeFileSync(named, "# Store\n");
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const judged = await runLintInRepo(dir, { target: named, type: "specs", diffBase: "HEAD~0" });
      expect(judged.status).toBe("refused");
      expect(JSON.stringify(judged.details)).toContain("lint.specs.section-missing");
    });
  });

  test("a named specs tree runs whole once one of its files is touched", async () => {
    await withRepo({ "docs/specs/README.md": SPECS_README, "docs/specs/architecture/store.md": SPEC }, async (dir) => {
      expect(await runLintInRepo(dir, { target: join(dir, "docs/specs"), type: "specs", diffBase: "HEAD" })).toMatchObject({ status: "ok", exitCode: 0 });
      writeFileSync(join(dir, "docs/specs/architecture/store.md"), `${SPEC}\n## Consequences\n\nText.\n`);
      expect((await runLintInRepo(dir, { target: join(dir, "docs/specs"), type: "specs", diffBase: "HEAD" })).status).toBe("refused");
    });
  });

  test("without --diff-base an untouched document still reports", async () => {
    await withRepo({ [`${PLAN_DIR}/20260107-plain.md`]: PLAN_BAD }, async (dir) => {
      const result = await runLintInRepo(dir, { target: join(dir, PLAN_DIR), type: "plan" });
      expect(result.status).toBe("refused");
      expect(lintFiles(result)).toHaveLength(1);
    });
  });
});

describe("lint --diff-base never writes the checkout", () => {
  test("the Git index is byte-identical across a ratchet run", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n", "plans/20260101-x.md": "# Plan\n\n## Goal\nShip TBD.\n" }, async (dir) => {
      const index = join(dir, ".git", "index");
      execFileSync("touch", ["-t", "202001010000", join(dir, "scan.ts")], { cwd: dir, stdio: "ignore" });
      const before = readFileSync(index);
      const beforeStat = statSync(index).mtimeMs;
      await runLintInRepo(dir, { target: join(dir, "scan.ts"), type: "code", diffBase: "HEAD" });
      expect(readFileSync(index).equals(before)).toBe(true);
      expect(statSync(index).mtimeMs).toBe(beforeStat);
    });
  });

  test("a renamed record is judged at its new path", async () => {
    await withRepo({ "docs/adr/implemented/architecture/2026-01-01-moved.md": ADR }, async (dir) => {
      const from = join(dir, "docs/adr/implemented/architecture/2026-01-01-moved.md");
      const to = join(dir, "docs/adr/archived/architecture/2026-01-01-moved.md");
      mkdirSync(dirname(to), { recursive: true });
      execFileSync("git", ["mv", from, to], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.adr.archive-line-missing");
    });
  });

  test("a record under an illegal class reports the directory-level failure", async () => {
    await withRepo({ "docs/adr/implemented/architecture/2026-01-02-base.md": ADR }, async (dir) => {
      const added = join(dir, "docs/adr/implemented/nonsense/2026-01-03-new.md");
      mkdirSync(dirname(added), { recursive: true });
      writeFileSync(added, ADR);
      execFileSync("git", ["add", "docs/adr"], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.adr.class-unknown");
      const { stderr } = await captureAnnotations(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD", annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.every((line) => line.includes("file=docs/adr/implemented/nonsense/2026-01-03-new.md"))).toBe(true);
    });
  });
});

describe("lint keeps the unsupported-type refusal under --diff-base", () => {
  test("an unclassifiable file is a usage refusal, not a clean ratchet run", async () => {
    await withRepo({ "README.txt": "plain prose\n" }, async (dir) => {
      const advisory = await runLintInRepo(dir, { target: join(dir, "README.txt") });
      expect(advisory).toMatchObject({ status: "usage", exitCode: 2 });
      const ratcheted = await runLintInRepo(dir, { target: join(dir, "README.txt"), diffBase: "HEAD" });
      if (ratcheted.status !== "usage") throw new Error(`expected a usage envelope, got ${ratcheted.status}`);
      expect(ratcheted.exitCode).toBe(2);
      expect(ratcheted.message).toContain("unsupported file type");
    });
  });
});

describe("lint --diff-base reads a rename without inventing lines", () => {
  test("a pure rename of a code file does not report its existing comments", async () => {
    await withRepo({ "pkg/scan.ts": "const a = 1;\n// unexplained existing comment\nconst b = 2;\n" }, async (dir) => {
      mkdirSync(join(dir, "moved"), { recursive: true });
      execFileSync("git", ["mv", "pkg/scan.ts", "moved/scan.ts"], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: join(dir, "moved", "scan.ts"), type: "code", diffBase: "HEAD" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(result).toMatchObject({ data: { results: [{ file: join(dir, "moved", "scan.ts"), violations: [] }] } });
    });
  });

  test("a rename that also modifies content still reports only the added line", async () => {
    await withRepo({ "pkg/scan.ts": "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\n" }, async (dir) => {
      mkdirSync(join(dir, "moved"), { recursive: true });
      execFileSync("git", ["mv", "pkg/scan.ts", "moved/scan.ts"], { cwd: dir, stdio: "ignore" });
      writeFileSync(join(dir, "moved/scan.ts"), "const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\n// unexplained new comment\n");
      const result = await runLintInRepo(dir, { target: join(dir, "moved", "scan.ts"), type: "code", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      const details = result.details as { results: { violations: { message: string }[] }[] };
      expect(details.results[0]!.violations.map(({ message }) => message)).toEqual([expect.stringContaining("line 6")]);
    });
  });
});

describe("lint --diff-base writes no Git state", () => {
  test("a caching textconv driver creates no notes ref", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n", ".gitattributes": "*.ts diff=tsf\n" }, async (dir) => {
      const git = (...args: string[]): string => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      git("config", "diff.tsf.textconv", "cat");
      git("config", "diff.tsf.cachetextconv", "true");
      writeFileSync(join(dir, "scan.ts"), "const a = 1;\n// unexplained\n");
      expect(git("for-each-ref", "refs/notes").trim()).toBe("");
      await runLintInRepo(dir, { target: join(dir, "scan.ts"), type: "code", diffBase: "HEAD" });
      expect(git("for-each-ref", "refs/notes").trim()).toBe("");
    });
  });
});

describe("lint --annotations", () => {
  test("one stderr command per violation, and the default envelope and count lines are unchanged", async () => {
    await withTree({ "scan.ts": "// shortcut: one queue\nconst a = 1;\n" }, async (dir) => {
      const without = await captureAnnotations(dir, { target: "scan.ts" });
      const withFlag = await captureAnnotations(dir, { target: "scan.ts", annotations: true });
      expect(JSON.stringify(withFlag.envelope)).toBe(JSON.stringify(without.envelope));
      expect(without.stderr).toEqual(["unclassified comments: 0"]);
      expect(withFlag.stderr).toEqual([
        "unclassified comments: 0",
        "::error file=scan.ts,line=1::lint.simplify.no-upgrade-path - shortcut marker at line 1 records no bound - state when to upgrade or where its removal is tracked (comments.md \u00a7 Markers)",
      ]);
    });
  });

  test("a violation with no line omits line= and never invents one", async () => {
    await withTree({ "bad/SKILL.md": "# Body\n" }, async (dir) => {
      const { envelope, stderr } = await captureAnnotations(dir, { target: "bad/SKILL.md", annotations: true });
      if (envelope.status !== "refused") throw new Error(`expected a refusal envelope, got ${envelope.status}`);
      expect(stderr).toEqual(["::error file=bad/SKILL.md::lint.frontmatter.missing - no YAML frontmatter block found \u2014 a skill file must open with a `---` fenced frontmatter (mstar-skill-authoring \u00a7 Frontmatter Contract)"]);
    });
  });

  test("%, comma and colon escaping follows the workflow-command grammar", async () => {
    await withRepo({ "docs/esc,a:b.md": "[x](missing%20target.md)\n" }, async (dir) => {
      const { stderr } = await captureAnnotations(dir, { target: "docs", type: "markdown", annotations: true });
      expect(stderr).toEqual([
        "::error file=docs/esc%2Ca%3Ab.md,line=1::lint.markdown.link-missing-target - link \"missing%2520target.md\" is missing-target at line 1",
      ]);
    });
  });

  test("comment ratchet violations carry their line under --diff-base", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n" }, async (dir) => {
      const git = (...args: string[]): void => {
        execFileSync("git", ["-c", "user.email=lint-test@example.com", "-c", "user.name=Lint Test", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
      };
      writeFileSync(join(dir, "scan.ts"), "// some remark\nconst b = 2;\n// see docs/absent.md\nconst c = 3;\n");
      git("add", "-A");
      git("commit", "-q", "-m", "change");
      const { stderr } = await captureAnnotations(dir, { target: "scan.ts", diffBase: "HEAD~1", annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors).toEqual([
        expect.stringContaining("file=scan.ts,line=1::lint.comment.unclassified"),
        expect.stringContaining("file=scan.ts,line=3::lint.comment.pointer-unresolved"),
      ]);
    });
  });

  test("a document tree annotates the OFFENDING document, never the corpus directory", async () => {
    await withRepo({
      "docs/specs/README.md": SPECS_README.replace("architecture/store.md", "architecture/store-v2.md"),
      "docs/specs/architecture/store-v2.md": SPEC,
      "docs/specs/architecture/other.md": "# Other\n",
    }, async (dir) => {
      const { envelope, stderr } = await captureAnnotations(dir, { target: "docs/specs", type: "specs", annotations: true });
      expect(envelope.status).toBe("refused");
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.every((line) => !line.startsWith("::error file=docs/specs,") && !line.startsWith("::error file=docs/specs:"))).toBe(true);
      expect(errors.some((line) => line.startsWith("::error file=docs/specs/architecture/store-v2.md:") || line.includes("file=docs/specs/architecture/store-v2.md,"))).toBe(true);
      expect(errors.some((line) => line.includes("docs/specs/architecture/other.md"))).toBe(true);
      const rows = (envelope.details as { results: { file: string }[] }).results;
      expect(rows.every((row) => row.file.startsWith(join(dir, "docs", "specs")))).toBe(true);
      for (const line of errors) {
        const file = /file=([^,:]+)/.exec(line)?.[1];
        expect(file).toBeDefined();
        expect(file!.startsWith("docs/specs/")).toBe(true);
        expect(statSync(join(dir, file!)).isFile()).toBe(true);
      }
    });
  });

  test("a tracked in-checkout symlink annotates as the document that was linted", async () => {
    await withRepo({
      "docs/real.md": "# Real\n\nA paragraph that runs\nacross two lines.\n",
      "docs/index.md": "[alias](alias.md)\n",
    }, async (dir) => {
      symlinkSync(join(dir, "docs", "real.md"), join(dir, "docs", "alias.md"));
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const { stderr, envelope } = await captureAnnotations(dir, { target: "docs", type: "markdown", wrap: true, annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some((line) => line.includes("file=docs/alias.md"))).toBe(true);
      expect(errors.every((line) => !line.includes(`file=${join(dir, "docs", "real.md")}`))).toBe(true);
      const data = envelope.status === "ok" ? envelope.data as { results: { file: string }[] } : envelope.details as { results: { file: string }[] };
      const spellings = data.results.map((row) => row.file.replace(/\\/g, "/"));
      expect(spellings.some((file) => file.endsWith("/docs/alias.md"))).toBe(true);
      expect(spellings.some((file) => file.endsWith("/docs/real.md"))).toBe(true);
    });
  });

  test("a row whose subject is not a file reports how many annotations were skipped", async () => {
    await withRepo({ "docs/adr/implemented/architecture/2026-01-01-base.md": ADR }, async (dir) => {
      mkdirSync(join(dir, "docs/adr/nonsense/architecture"), { recursive: true });
      writeFileSync(join(dir, "docs/adr/nonsense/architecture/2026-01-02-new.md"), ADR);
      const { stderr } = await captureAnnotations(dir, { target: join(dir, "docs/adr"), type: "adr", annotations: true });
      expect(stderr.some((line) => /annotations skipped: \d+ \(subject not a file\)/.test(line))).toBe(true);
    });
  });

  test("a checkout reached through a symlink still annotates a root-relative `file=`", async () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), "lint-symroot-")));
    try {
      const real = join(parent, "checkout");
      mkdirSync(join(real, PLAN_DIR), { recursive: true });
      writeFileSync(join(real, PLAN_DIR, "20260201-bad.md"), PLAN_BAD);
      const git = (...args: string[]): void => {
        execFileSync("git", ["-c", "user.email=lint-test@example.com", "-c", "user.name=Lint Test", "-c", "commit.gpgsign=false", ...args], { cwd: real, stdio: "ignore" });
      };
      git("init", "-q", "-b", "main");
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      const alias = join(parent, "via-link");
      symlinkSync(real, alias, "dir");
      const { stderr } = await captureAnnotations(alias, { target: PLAN_DIR, type: "plan", annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.every((line) => line.includes(`file=${PLAN_DIR}/20260201-bad.md`))).toBe(true);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  test("a clean corpus tree emits no annotation at all", async () => {
    await withRepo({
      "docs/specs/README.md": SPECS_README,
      "docs/specs/architecture/store.md": SPEC,
    }, async (dir) => {
      const { envelope, stderr } = await captureAnnotations(dir, { target: "docs/specs", type: "specs", annotations: true });
      expect(envelope).toMatchObject({ status: "ok", exitCode: 0 });
      const data = envelope.status === "ok" ? envelope.data as { results: { file: string; violations: unknown[]; markers: string[] }[] } : undefined;
      expect(data?.results).toEqual([{ file: join(dir, "docs", "specs"), violations: [], markers: [] }]);
      expect(stderr.filter((line) => line.startsWith("::error "))).toEqual([]);
    });
  });

  test("an in-checkout document under `..notes` keeps a root-relative `file=`", async () => {
    await withRepo({ "..notes/index.md": "[gone](absent.md)\n" }, async (dir) => {
      const { stderr } = await captureAnnotations(dir, { target: "..notes", type: "markdown", annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.every((line) => line.startsWith("::error file=..notes/index.md"))).toBe(true);
    });
  });
});
