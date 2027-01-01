// see skills/mstar-coding-behavior/references/comments.md
// see packages/engine/src/domains/lint/version-pin.ts
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli, withTempDir } from "./harness";
import { cliEnvelope, lintResults, lintViolationCodes } from "./support/cli-assertions";
import { planFrontMatter } from "./support/plan-frontmatter.mjs";

// see packages/cli/test/lint-cli.test.ts — commits a baseline before mutating working-tree files for --diff-base checks.
function commitBase(dir: string, files: Record<string, string>): void {
  const git = (args: string[]): void => {
    execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  };
  const identity = ["-c", "user.email=lint-cli-test@example.com", "-c", "user.name=Lint CLI Test", "-c", "commit.gpgsign=false"];
  git(["init", "-q"]);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  git([...identity, "add", "-A"]);
  git([...identity, "commit", "-q", "-m", "base"]);
}

function commitOriginBase(dir: string, files: Record<string, string>): void {
  commitBase(dir, files);
  execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], { cwd: dir, stdio: "ignore" });
}

const codesOf = (result: ReturnType<typeof runCli>, suffix: string): string[] =>
  lintResults(result).find(({ file }) => file.endsWith(suffix))?.violations.map(({ code }) => code) ?? [];

describe("mstar lint — content-type lints", () => {
  test("plan quality, clean/renewed plans, and dir-walk aggregation", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "20260808-bad-plan.md"), "# Plan\n\n## Goal\nShip TBD module.\n");
      writeFileSync(join(dir, "20260808-good-plan.md"), planFrontMatter("20260808-good-plan", "# Plan\n\n## Goal\nShip the module.\n"));
      writeFileSync(
        join(dir, "20260808-renewed-plan.md"),
        planFrontMatter("20260808-renewed-plan", "# Plan\n\n## Goal\nShip the module.\n", {
          goal_contract_revision: "r2",
          goal_contract_confirmed_revision: "r2",
        }),
      );
      const bad = runCli(["lint", dir, "--profile", "mstar"]);
      expect(bad.exitCode).toBe(1);
      expect(codesOf(bad, "20260808-bad-plan.md")).toContain("lint.plan-quality.placeholder");
      expect(codesOf(bad, "20260808-good-plan.md")).toEqual([]);
      expect(codesOf(bad, "20260808-renewed-plan.md")).toEqual([]);

      const good = runCli(["lint", join(dir, "20260808-good-plan.md"), "--profile", "mstar"]);
      expect(good.exitCode).toBe(0);
      expect(lintResults(good)[0]?.violations).toEqual([]);
    });
  }, { timeout: 30_000 });

  test("invalid and unconfirmed prototype overrides reach the CLI gate verbatim", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const emptyRevision = planFrontMatter("20260808-empty-prototype-plan", "# Plan\n\n## Goal\nShip the module.\n", {
        verification_surface: "visual", verification_confirmation: "owner-confirmed",
        prototype_revision: "", prototype_confirmation: "owner-confirmed",
      });
      const invalidConfirmation = planFrontMatter("20260808-invalid-prototype-plan", "# Plan\n\n## Goal\nShip the module.\n", {
        verification_surface: "behavioral", verification_confirmation: "owner-confirmed",
        prototype_revision: "p2", prototype_confirmation: "draft",
      });
      const emptyConfirmation = planFrontMatter("20260808-empty-confirmation-plan", "# Plan\n\n## Goal\nShip the module.\n", {
        verification_surface: "visual", verification_confirmation: "owner-confirmed",
        prototype_revision: "p2", prototype_confirmation: "",
      });
      const unconfirmedNa = planFrontMatter("20260808-unconfirmed-prototype-plan", "# Plan\n\n## Goal\nShip the module.\n", {
        verification_surface: "none", prototype_revision: "p2",
      });
      expect(emptyRevision).toMatch(/^prototype_revision: *$/m);
      expect(invalidConfirmation).toContain("prototype_confirmation: draft");
      expect(emptyConfirmation).toMatch(/^prototype_confirmation: *$/m);
      expect(unconfirmedNa).not.toContain("prototype_confirmation");
      expect(unconfirmedNa).toContain("## Goal Contract");
      expect(unconfirmedNa).toContain("| AC-1 | r1 | G1 | contract-integration | N/A |");

      writeFileSync(join(dir, "20260808-empty-prototype-plan.md"), emptyRevision);
      writeFileSync(join(dir, "20260808-invalid-prototype-plan.md"), invalidConfirmation);
      writeFileSync(join(dir, "20260808-empty-confirmation-plan.md"), emptyConfirmation);
      writeFileSync(join(dir, "20260808-unconfirmed-prototype-plan.md"), unconfirmedNa);
      const result = runCli(["lint", dir, "--profile", "mstar"]);
      expect(result.exitCode).toBe(1);
      expect(codesOf(result, "20260808-empty-prototype-plan.md")).toContain("lint.plan.frontmatter.invalid");
      expect(codesOf(result, "20260808-invalid-prototype-plan.md")).toContain("lint.plan.frontmatter.invalid");
      expect(codesOf(result, "20260808-empty-confirmation-plan.md")).toContain("lint.plan.frontmatter.missing");
      expect(codesOf(result, "20260808-unconfirmed-prototype-plan.md")).toEqual(
        expect.arrayContaining(["lint.plan.frontmatter.missing", "lint.plan.prototype.confirmation"]),
      );
    });
  });

  test("SKILL.md validates cleanly and refuses missing/invalid shapes", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const skill = join(dir, "SKILL.md");
      writeFileSync(skill, "---\nname: My-Skill\n---\n\n# Body\n");
      const badSkill = runCli(["lint", skill, "--profile", "mstar"]);
      expect(badSkill.exitCode).toBe(1);
      expect(lintViolationCodes(badSkill)).toEqual(
        expect.arrayContaining(["lint.frontmatter.name.format", "lint.frontmatter.description.missing"]),
      );

      writeFileSync(skill, "---\nname: sample-skill\ndescription: Validates harness fixtures during CLI smoke tests.\n---\n\n# Body\n");
      writeFileSync(join(dir, "20260808-good-plan.md"), planFrontMatter("20260808-good-plan", "# Plan\n\n## Goal\nShip it.\n"));
      const cleanDir = runCli(["lint", dir]);
      expect(cleanDir.exitCode).toBe(0);
      expect(lintResults(cleanDir).every(({ violations }) => violations.length === 0)).toBe(true);
    });
  }, { timeout: 30_000 });

  test.each([
    ["prose without evidence", "Did the work. Output looked fine.\n", 0, []],
    ["bare Tests: N/A", "Tests: N/A\nDid the work.\n", 1, ["lint.sdd-evidence.bare-tests-na"]],
    [
      "scoped-check valid",
      "Verification mode: scoped-check\nChanged files: skills/example/SKILL.md\nTests: N/A\nReason: Policy scope and trigger changed; exact changed lines checked.\nCheck command: rg -n 'scope' skills/example/SKILL.md\nCheck result: exit 0; changed scope line found.\n",
      0,
      [],
    ],
    [
      "scoped-check TBD reason",
      "Verification mode: scoped-check\nChanged files: skills/example/SKILL.md\nTests: N/A\nReason: TBD\nCheck command: rg -n 'scope' skills/example/SKILL.md\nCheck result: exit 0; changed scope line found.\n",
      1,
      ["lint.sdd-evidence.reason"],
    ],
    [
      "full TDD triple",
      "## Evidence\n\nCovering test file(s): test/foo.test.ts\nCommand run: bun test test/foo.test.ts\n12 pass / 0 fail\n",
      0,
      [],
    ],
  ] as ReadonlyArray<[string, string, number, string[]]>)("task report %s -> exit %d", (_label, body, exitCode, codes) => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const file = join(dir, "task-1-report.md");
      writeFileSync(file, body);
      const result = runCli(["lint", file, "--profile", "mstar"]);
      expect(result.exitCode).toBe(exitCode);
      expect(lintViolationCodes(result)).toEqual(codes);
    });
  });

  test("code markers: temporary/simplify/shortcut exit codes, violation codes, and markers output", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const cases: ReadonlyArray<[string, string, number, string[], string[], string?]> = [
        ["temp-bad.ts", "// temporary: hack\nconst x = 1;\n", 1, ["lint.temporary.no-removal-path"], ["temporary marker @1"]],
        ["temp-ok.ts", "// temporary: shim — removal tracked in status.json\nconst x = 1;\n", 0, [], ["temporary marker @1", "removal: status.json"]],
        ["simp-ok.ts", "// simplify: naive scan; upgrade: index the map\nconst y = 2;\n", 0, [], ["simplify marker @1"]],
        ["simp-bad.ts", "// simplify: naive scan\nconst a = 1;\n", 1, ["lint.simplify.no-upgrade-path"], []],
        ["short-bad.ts", "// shortcut: one queue\nconst a = 1;\n", 1, ["lint.simplify.no-upgrade-path"], [], "shortcut marker at line 1"],
        ["short-ok.ts", "// shortcut: one queue; upgrade: split per route\nconst a = 1;\n", 0, [], ["shortcut marker @1"]],
        ["todo.ts", "const a = 1;\n// TODO: later\nconst b = 2;\n// const x = 1;\nconst c = 3;\n", 0, [], ["untracked TODO @2", "commented-out code @4"]],
      ];
      for (const [name, content, exitCode, expectedCodes, expectedMarkers, messageNeedle] of cases) {
        const file = join(dir, name);
        writeFileSync(file, content);
        const result = runCli(["lint", file]);
        expect(result.exitCode, name).toBe(exitCode);
        expect(lintViolationCodes(result), name).toEqual(expectedCodes);
        const markers = lintResults(result)[0]?.markers.join("\n") ?? "";
        for (const m of expectedMarkers) expect(markers, name).toContain(m);
        if (expectedMarkers.length === 0) expect(lintResults(result)[0]?.markers, name).toEqual([]);
        if (messageNeedle) expect(lintResults(result)[0]?.violations[0]?.message).toContain(messageNeedle);
      }
    });
  }, { timeout: 30_000 });

  test("unclassified comment, @generated, URL, and doc-block export exemption", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const scan = join(dir, "scan.ts");
      writeFileSync(
        scan,
        "// returns the value\nconst x = f();\n// @generated by the bundler\nconst y = f();\n// https://example.com/wire-format\nconst z = f();\n",
      );
      const r1 = runCli(["lint", scan]);
      expect(r1.exitCode).toBe(0);
      expect(lintViolationCodes(r1)).toEqual([]);
      const m1 = lintResults(r1)[0]?.markers.join("\n") ?? "";
      expect(m1).toContain("unclassified comment @1: // returns the value");
      expect(m1).not.toContain("@3");
      expect(m1).not.toContain("@5");
      expect(r1.stderr.trim().split("\n")).toEqual(["unclassified comments: 1"]);

      const doc = join(dir, "doc.ts");
      writeFileSync(doc, "/** Public API doc. */\nexport const a = 1;\n/** Local doc. */\nconst b = 2;\n");
      const r2 = runCli(["lint", doc]);
      expect(r2.exitCode).toBe(0);
      const m2 = lintResults(r2)[0]?.markers.join("\n") ?? "";
      expect(m2).toContain("unclassified comment @3: /** Local doc. */");
      expect(m2).not.toContain("@1");
      expect(r2.stderr.trim()).toBe("unclassified comments: 1");
    });
  }, { timeout: 30_000 });

  test("--diff-base ratchet scopes to changed lines, blocks, ++ content, and clean/untouched/missing refs", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const blocks = (second: string): string =>
        `/*\n * kept prose\n */\nconst a = 1;\n/*\n * ${second}\n */\nconst b = 2;\n`;
      commitBase(dir, {
        "added.ts": "// returns the value\nconst a = 1;\n",
        "untouched.ts": "// returns the value\nconst a = 1;\n",
        "block.ts": blocks("second prose"),
        "plus.ts": "const a = 1;\nconst keep = 0;\n",
        "clean.ts": "// returns the value\nconst a = 1;\n",
        "scan.py": "def f(n, d):\n    return n / d\n",
        "run.sh": "set -e\n",
      });
      writeFileSync(join(dir, "added.ts"), "// returns the value\nconst a = 1;\n// returns it again\nconst b = 2;\n");
      writeFileSync(join(dir, "block.ts"), blocks("second prose, edited"));
      writeFileSync(join(dir, "plus.ts"), "const a = 1;\nconst s = `\n++ ${a}\n`;\nconst keep = 0;\n// returns it again\n");
      writeFileSync(join(dir, "clean.ts"), "// returns the value\nconst a = 2;\n");
      writeFileSync(join(dir, "scan.py"), "def f(n, d):\n    return n // d\n");
      writeFileSync(join(dir, "run.sh"), "set -e\n# prints the value\n");

      const added = runCli(["lint", join(dir, "added.ts"), "--diff-base", "HEAD"], { cwd: dir });
      expect(added.exitCode).toBe(1);
      expect(lintViolationCodes(added)).toEqual(["lint.comment.unclassified"]);
      expect(lintResults(added)[0]?.markers.join("\n")).toBe("unclassified comment @3: // returns it again");
      expect(added.stderr.trim()).toBe("unclassified comments: 1");

      for (const name of ["untouched.ts", "clean.ts", "scan.py"]) {
        const res = runCli(["lint", join(dir, name), "--diff-base", "HEAD"], { cwd: dir });
        expect(res.exitCode, name).toBe(0);
        expect(lintResults(res)[0]?.markers, name).toEqual([]);
        expect(res.stderr.trim(), name).toBe("unclassified comments: 0");
      }

      const block = runCli(["lint", join(dir, "block.ts"), "--diff-base", "HEAD"], { cwd: dir });
      expect(block.exitCode).toBe(1);
      expect(lintViolationCodes(block)).toEqual(["lint.comment.unclassified"]);
      expect(lintResults(block)[0]?.markers).toEqual(["unclassified comment @5: /*"]);
      expect(block.stderr.trim()).toBe("unclassified comments: 1");

      const plus = runCli(["lint", join(dir, "plus.ts"), "--diff-base", "HEAD"], { cwd: dir });
      expect(plus.exitCode).toBe(1);
      expect(lintResults(plus)[0]?.markers).toEqual(["unclassified comment @6: // returns it again"]);

      const sh = runCli(["lint", join(dir, "run.sh"), "--diff-base", "HEAD"], { cwd: dir });
      expect(sh.exitCode).toBe(1);
      expect(lintViolationCodes(sh)).toEqual(["lint.comment.unclassified"]);

      const badRef = runCli(["lint", join(dir, "added.ts"), "--diff-base", "no-such-ref"], { cwd: dir });
      expect(badRef.exitCode).toBe(2);
      expect(badRef.stdout).toContain("no-such-ref");
    });
  }, { timeout: 30_000 });

  test("--diff-base decodes spaces, quotes, backslashes, tabs, and honors diff.noprefix=true", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const names = ["scan one.ts", 'scan "quoted" one.ts', "back\\slash.ts", "tab\there.ts"];
      commitBase(dir, {
        ...Object.fromEntries(names.map((name) => [name, "const a = 1;\n"])),
        "untouched.ts": "// returns the value\nconst a = 1;\n",
      });
      for (const name of names) writeFileSync(join(dir, name), "const a = 1;\n// returns it again\n");
      for (const name of names) {
        const res = runCli(["lint", join(dir, name), "--diff-base", "HEAD"], { cwd: dir });
        expect(res.exitCode, name).toBe(1);
        expect(lintViolationCodes(res), name).toEqual(["lint.comment.unclassified"]);
      }

      execFileSync("git", ["config", "diff.noprefix", "true"], { cwd: dir, stdio: "ignore" });
      const quoted = runCli(["lint", join(dir, 'scan "quoted" one.ts'), "--diff-base", "HEAD"], { cwd: dir });
      expect(quoted.exitCode).toBe(1);
      expect(lintViolationCodes(quoted)).toEqual(["lint.comment.unclassified"]);
      const untouched = runCli(["lint", join(dir, "untouched.ts"), "--diff-base", "HEAD"], { cwd: dir });
      expect(untouched.exitCode).toBe(0);
      expect(untouched.stderr.trim()).toBe("unclassified comments: 0");
    });
  }, { timeout: 30_000 });

  test("dir with no lintable files, missing target, unclassifiable file, and nonexistent target", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "notes.txt"), "plain prose\n");
      const empty = runCli(["lint", dir]);
      expect(empty.exitCode).toBe(0);
      expect(lintResults(empty)).toEqual([]);

      const missing = runCli(["lint"]);
      expect(missing.exitCode).toBe(2);
      expect(cliEnvelope(missing, "usage", "usage").message).toContain("--type adr | specs | knowledge");

      const unsupported = runCli(["lint", join(dir, "notes.txt")]);
      expect(unsupported.exitCode).toBe(2);
      expect(cliEnvelope(unsupported, "usage", "usage").message).toContain("unsupported file type");

      const absent = runCli(["lint", join(dir, "nope.ts")]);
      expect(absent.exitCode).toBe(1);
      expect(cliEnvelope(absent, "refused").message).toContain("lint target not found");
    });
  }, { timeout: 30_000 });

  test("--type markdown enforces version pins, honors exempt marker, and separates baseline migrations from new pins", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      // see packages/engine/src/domains/lint/markdown-links.ts — markdown type selects git-tracked files.
      commitBase(dir, { "guide.md": "# Guide\n\n## Floors\n\nNeeds Node >=24.18.0.\n" });
      const refused = runCli(["lint", dir, "--type", "markdown"], { cwd: dir });
      expect(refused.exitCode).toBe(1);
      expect(lintViolationCodes(refused)).toContain("lint.markdown.version-pin");

      writeFileSync(join(dir, "guide.md"), "# Evidence\n\n<!-- version-pin-exempt: observed-environment -->\n\nHost ran codex-cli 0.172.0.\n");
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const exempt = runCli(["lint", dir, "--type", "markdown"], { cwd: dir });
      expect(exempt.exitCode).toBe(0);
      expect(lintViolationCodes(exempt)).toEqual([]);
      expect(lintResults(exempt)[0]?.markers.join("\n")).toContain("version-pin-exempt: observed-environment");

      mkdirSync(join(dir, "scripts"), { recursive: true });
      writeFileSync(join(dir, "guide.md"), "# Guide\n\n## Floors\n\nNeeds Node >=24.18.0.\n");
      writeFileSync(
        join(dir, "scripts/version-pin-baseline.json"),
        `${JSON.stringify([{ file: "guide.md", line: 5, claim: "Node >=24.18.0", category: "toolchain-floor" }], null, 2)}\n`,
      );
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const migrated = runCli(["lint", dir, "--type", "markdown"], { cwd: dir });
      expect(migrated.exitCode).toBe(0);
      expect(lintViolationCodes(migrated)).toEqual([]);
      expect(lintResults(migrated)[0]?.markers.join("\n")).toContain("version-pin-migration");

      writeFileSync(join(dir, "guide.md"), "# Guide\n\n## Floors\n\nNeeds Node >=24.18.0 or bun@1.9.0.\n");
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const newPin = runCli(["lint", dir, "--type", "markdown"], { cwd: dir });
      expect(newPin.exitCode).toBe(1);
      expect(lintViolationCodes(newPin)).toEqual(["lint.markdown.version-pin"]);
      expect(lintResults(newPin)[0]?.markers.join("\n")).toContain("version-pin-migration");
    });
  }, { timeout: 30_000 });
});

describe("mstar lint --type provenance", () => {
  test("flags dated plan ids and harness paths with line numbers while passing synthetic/placeholder forms", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      const badFile = join(dir, "task-1-report.md");
      writeFileSync(badFile, "## Evidence\n\nremoval tracked in plan 20991231-sample-plan\ndeeplink .mstar/plans/20991231-sample-plan/tasks.md\n");
      const bad = runCli(["lint", "--type", "provenance", badFile, "--profile", "mstar"]);
      expect(bad.exitCode).toBe(1);
      const vs = lintResults(bad)[0]?.violations ?? [];
      expect(vs.map(({ code }) => code)).toEqual(expect.arrayContaining(["lint.provenance.plan-id", "lint.provenance.harness-path"]));
      const joined = vs.map(({ message }) => message).join("\n");
      expect(joined).toContain("line 3");
      expect(joined).toContain("line 4");
      expect(joined).toContain("20991231-sample-plan");

      const okFile = join(dir, "notes.md");
      writeFileSync(
        okFile,
        "removal tracked in plan 20991231-example-plan\nplaceholder shapes: task-N-plan, <plan-id>, {plan-id}\nversion token 20260908-v3.9.0 stays out\nlayout lines: .mstar/plans/, .mstar/status.json\n",
      );
      const ok = runCli(["lint", "--type", "provenance", okFile, "--profile", "mstar"]);
      expect(ok.exitCode).toBe(0);
      expect(lintResults(ok)[0]?.violations).toEqual([]);
    });
  }, { timeout: 30_000 });

  test("dir walk collects ordinary .md files, skips .txt, and usage validates --type and target", () => {
    withTempDir("mstar-slice4-cli-", (dir) => {
      writeFileSync(join(dir, "20991231-real-plan.md"), "# Plan\n\n## Goal\nTracked in 20991231-sample-plan.\n");
      writeFileSync(join(dir, "20991231-clean-plan.md"), "# Plan\n\n## Goal\nPlaceholder <plan-id> only.\n");
      writeFileSync(join(dir, "README.md"), "removal tracked in plan 20991231-sample-plan\n");
      writeFileSync(join(dir, "notes.md"), "clean prose\n");
      writeFileSync(join(dir, "notes.txt"), "tracked in plan 20991231-sample-plan\n");

      const walk = runCli(["lint", "--type", "provenance", dir, "--profile", "mstar"]);
      expect(walk.exitCode).toBe(1);
      expect(codesOf(walk, "20991231-real-plan.md")).toContain("lint.provenance.plan-id");
      expect(codesOf(walk, "20991231-clean-plan.md")).toEqual([]);
      expect(codesOf(walk, "README.md")).toContain("lint.provenance.plan-id");
      expect(codesOf(walk, "notes.md")).toEqual([]);
      expect(lintResults(walk).some(({ file }) => file.endsWith("notes.txt"))).toBe(false);

      const unknown = runCli(["lint", "--type", "nope", join(dir, "notes.md")]);
      expect(unknown.exitCode).toBe(2);
      expect(cliEnvelope(unknown, "usage", "usage").message).toContain("provenance");

      const noTarget = runCli(["lint", "--type", "provenance", "--profile", "mstar"]);
      expect(noTarget.exitCode).toBe(2);
      expect(cliEnvelope(noTarget, "usage", "usage").message).toContain("needs a target");
    });
  }, { timeout: 30_000 });
});

describe("mstar lint - declaration doc-comment exemptions", () => {
  test("exempts Rust ///, //!, /*! ... */, and attribute-followed /** ... */ while blocking function-body docs", () => {
    withTempDir("mstar-doc-exempt-rust-", (dir) => {
      mkdirSync(join(dir, "src"), { recursive: true });
      commitOriginBase(dir, {
        "src/lib.rs": "/// Old doc.\npub fn greet() -> u8 { 1 }\n",
        "src/docs.rs": "pub struct Demo;\n",
        "src/local.rs": "pub fn local() -> u8 {\n  const VALUE: u8 = 1;\n  VALUE\n}\n",
      });
      writeFileSync(join(dir, "src/lib.rs"), "/// Returns a one for the greeting.\npub fn greet() -> u8 { 1 }\n");
      writeFileSync(
        join(dir, "src/docs.rs"),
        "//! Module-level inner line doc.\n/*! Module-level inner block doc. */\n/** Documented demo struct. */\n#[derive(Debug)]\npub struct Demo;\n",
      );
      writeFileSync(join(dir, "src/local.rs"), "pub fn local() -> u8 {\n  /** Local function doc. */\n  const VALUE: u8 = 1;\n  VALUE\n}\n");

      const lib = runCli(["lint", join(dir, "src/lib.rs"), "--diff-base", "origin/main"], { cwd: dir });
      expect(lib.exitCode).toBe(0);
      expect(lintViolationCodes(lib)).toEqual([]);

      const docs = runCli(["lint", join(dir, "src/docs.rs"), "--diff-base", "origin/main"], { cwd: dir });
      expect(docs.exitCode).toBe(0);
      expect(lintViolationCodes(docs)).toEqual([]);

      const local = runCli(["lint", join(dir, "src/local.rs"), "--diff-base", "origin/main"], { cwd: dir });
      expect(local.exitCode).toBe(1);
      expect(lintViolationCodes(local)).toEqual(["lint.comment.unclassified"]);
    });
  }, { timeout: 30_000 });

  test("exempts TypeScript decorated exports and exported type members while blocking local and /// comments", () => {
    withTempDir("mstar-doc-exempt-ts-", (dir) => {
      commitOriginBase(dir, {
        "decorated.ts": "export const widget = 1;\n",
        "members.ts": "export interface DemoShape {\n  value: string;\n}\nexport type DemoAlias = {\n  flag: boolean;\n};\nexport class DemoClass {\n  method(): void {}\n}\n",
        "local.ts": "const b = 2;\n",
        "local-body.ts": "export function build(): number {\n  return 1;\n}\n",
        "triple-slash.ts": "const a = 1;\n",
      });
      writeFileSync(join(dir, "decorated.ts"), "/** Exported widget doc. */\n@sealed()\nexport const widget = 1;\n");
      writeFileSync(
        join(dir, "members.ts"),
        "export interface DemoShape {\n  /** Member doc. */\n  value: string;\n}\nexport type DemoAlias = {\n  /** Alias member doc. */\n  flag: boolean;\n};\nexport class DemoClass {\n  /** Method doc. */\n  method(): void {}\n}\n",
      );
      writeFileSync(join(dir, "local.ts"), "/** Local doc. */\nconst b = 2;\n");
      writeFileSync(join(dir, "local-body.ts"), "export function build(): number {\n  /** Local function body doc. */\n  return 1;\n}\n");
      writeFileSync(join(dir, "triple-slash.ts"), "/// Triple slash is not a TypeScript doc block.\nconst a = 1;\n");

      for (const name of ["decorated.ts", "members.ts"]) {
        const res = runCli(["lint", join(dir, name), "--diff-base", "origin/main"], { cwd: dir });
        expect(res.exitCode, name).toBe(0);
        expect(lintViolationCodes(res), name).toEqual([]);
      }
      for (const name of ["local.ts", "local-body.ts", "triple-slash.ts"]) {
        const res = runCli(["lint", join(dir, name), "--diff-base", "origin/main"], { cwd: dir });
        expect(res.exitCode, name).toBe(1);
        expect(lintViolationCodes(res), name).toEqual(["lint.comment.unclassified"]);
      }
    });
  }, { timeout: 30_000 });

  test("exempts Java, Kotlin, and Swift annotated public declarations and Swift /// while blocking local docs", () => {
    withTempDir("mstar-doc-exempt-jvm-swift-", (dir) => {
      commitOriginBase(dir, {
        "Widget.java": "public class Widget {}\n",
        "Widget.kt": "open class Widget\n",
        "Widget.swift": "public struct Widget {}\n",
        "Local.java": "public class Local {\n  public void run() {\n    int x = 1;\n  }\n}\n",
      });
      writeFileSync(join(dir, "Widget.java"), "/** Public widget doc. */\n@Deprecated\npublic class Widget {}\n");
      writeFileSync(join(dir, "Widget.kt"), "/** Open widget doc. */\n@Deprecated\nopen class Widget\n");
      writeFileSync(join(dir, "Widget.swift"), "/** Public widget doc. */\n@available(macOS 12, *)\npublic struct Widget {}\n\n/// Swift triple-slash doc.\npublic func widget() {}\n");
      writeFileSync(join(dir, "Local.java"), "public class Local {\n  public void run() {\n    /** Local function body doc. */\n    int x = 1;\n  }\n}\n");

      for (const name of ["Widget.java", "Widget.kt", "Widget.swift"]) {
        const res = runCli(["lint", join(dir, name), "--diff-base", "origin/main"], { cwd: dir });
        expect(res.exitCode, name).toBe(0);
        expect(lintViolationCodes(res), name).toEqual([]);
      }
      const local = runCli(["lint", join(dir, "Local.java"), "--diff-base", "origin/main"], { cwd: dir });
      expect(local.exitCode).toBe(1);
      expect(lintViolationCodes(local)).toEqual(["lint.comment.unclassified"]);
    });
  }, { timeout: 30_000 });
});
