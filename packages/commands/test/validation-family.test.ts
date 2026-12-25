/**
 * `lint` over the two document layers (`mstar-artifacts/references/
 * knowledge-and-designs.md`): `--type specs` / `--type adr`, a directory
 * target running the tree check, a file target running one document's check,
 * and the refusal envelope a violating fixture earns.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join } from "node:path";
import type { CommandEffects, CommandEnvelope, InvocationContext } from "../src/types.js";
import { getCommandDefinitions } from "../src/definitions.js";
import { getCommandSchemas } from "../src/families/schema.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

let savedSessionIdentity: string | undefined;

beforeEach(() => {
  savedSessionIdentity = process.env.MSTAR_SESSION_IDENTITY;
  delete process.env.MSTAR_SESSION_IDENTITY;
});

afterEach(() => {
  if (savedSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
  else process.env.MSTAR_SESSION_IDENTITY = savedSessionIdentity;
});

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("unused"); },
      async startDashboard() { throw new Error("unused"); },
      async startView() { throw new Error("unused"); },
      async openBrowser() { throw new Error("unused"); },
      writeStderr() {},
    },
  };
}

function lintDefinition() {
  const definition = getCommandDefinitions().find(({ id }) => id === "lint");
  if (definition === undefined) throw new Error("missing lint definition");
  return definition;
}

/** Every fixture in this file states this harness's methodology contract
 * (plan bar, ADR buckets, spec skeleton, acceptance/iteration schemas), so a
 * run names `--profile mstar`; a case asking the generic question overrides it.
 * see skills/mstar-use-cli/references/checks-and-lints.md § `mstar lint` rule profiles */
async function runLint(cwd: string, input: Record<string, unknown>) {
  const definition = lintDefinition();
  return definition.execute(definition.input.parse({ profile: "mstar", ...input }), invocation(cwd));
}

/** Write `files` (relative path -> text) under a fresh temp root. */
function withTree<T>(files: Record<string, string>, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "lint-command-"));
  const done = async (): Promise<T> => {
    try {
      for (const [rel, text] of Object.entries(files)) {
        const target = join(dir, rel);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, text);
      }
      return await run(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  return done();
}

const SPEC = `# Store authority

## Scope

The control-root store.

## Current state

One SQLite file.

## Invariants

Writes go through the domain verbs.

## Where it lives

\`packages/engine/src/store.ts\`

## Change obligations

Update in the same PR as a schema change.
`;

const ADR = `# ADR: Example

Status: implemented \u2014 because

## Problem

Text.

## Decision

Text.

## Alternatives considered

Text.

## Consequences

Text.
`;

const SPECS_README = `# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n`;

describe("lint --profile", () => {
  test("the definition publishes the option with its default", () => {
    const descriptor = getCommandSchemas([lintDefinition()])[0]!;
    expect(descriptor.cli.options).toContainEqual(expect.objectContaining({ key: "profile", defaultValue: "generic" }));
    expect(descriptor.defaults.profile).toBe("generic");
  });

  test("an unknown profile value refuses with exit 2, naming both values", async () => {
    const result = await runLint(tmpdir(), { target: "x", profile: "strict" });
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain('usage: lint --profile must be generic | mstar, got "strict"');
  });

  test("an explicit mstar-only type under generic refuses, naming --profile mstar", async () => {
    const result = await withTree({ "plans/20260101-x.md": "# Plan\n\n## Goal\nShip TBD.\n" }, (dir) => runLint(dir, { target: "plans", type: "plan", profile: "generic" }));
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("runs mstar rules only - pass --profile mstar");
    expect(result.message).toContain("generic has no rule for plan | strategy | report | finding | acceptance | iteration | provenance");
  });

  test("a generic refusal recovery names no profile", async () => {
    const result = await withTree(
      { "only.md": `${ADR}\n\`\`\`\nunclosed\n` },
      (dir) => runLint(dir, { target: "only.md", type: "adr", profile: "generic" }),
    );
    expect(result.status).toBe("refused");
    const recovery = String(result.details?.recovery ?? "");
    expect(recovery).toContain("mstar lint <target>");
    expect(recovery).not.toContain("--profile");
  });

  test("a generic walk skips an mstar-only inferred type and still judges code", async () => {
    const result = await withTree(
      {
        "plans/20260101-x.md": "# Plan\n\n## Goal\nShip TBD.\n",
        "STRATEGY.md": "# Strategy\n\nNo sections here.\n",
        "scan.ts": "// shortcut: one queue\nconst a = 1;\n",
      },
      (dir) => runLint(dir, { target: dir, profile: "generic" }),
    );
    expect(lintFiles(result).map((file) => file.replace(/\\/g, "/")).filter((file) => !file.includes("scan.ts"))).toEqual([]);
    expect(lintCodes(result)).toEqual(["lint.simplify.no-upgrade-path"]);
  });
});

describe("lint generic matrix", () => {
  test("skill: generic keeps the missing-frontmatter code and skips the name/description contract", async () => {
    const missing = await withTree({ "bad/SKILL.md": "# Body\n" }, (dir) => runLint(dir, { target: "bad/SKILL.md", profile: "generic" }));
    expect(JSON.stringify(missing.details)).toContain("lint.frontmatter.missing");
    const named = await withTree({ "bad/SKILL.md": "---\nname: My-Skill\n---\n\n# Body\n" }, (dir) => runLint(dir, { target: "bad/SKILL.md", profile: "generic" }));
    expect(named).toMatchObject({ status: "ok", exitCode: 0 });
  });

  test("adr tree: generic reports the fence and no bucket/class/status/section code", async () => {
    const tree = {
      "adr/nonsense/architecture/2026-01-01-x.md": ADR,
      "adr/implemented/nonsense/2026-01-02-y.md": ADR,
      "adr/archived/architecture/2026-01-03-z.md": ADR,
      "adr/implemented/architecture/2026-01-04-broken.md": `${ADR}\n\`\`\`\nunclosed\n`,
    };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "adr", type: "adr", profile: "generic" }));
    expect(lintCodes(generic)).toEqual(["lint.adr.fence-unclosed"]);

    const mstar = await withTree(tree, (dir) => runLint(dir, { target: "adr", type: "adr" }));
    expect(lintCodes(mstar)).toEqual(expect.arrayContaining(["lint.adr.bucket-unknown", "lint.adr.class-unknown", "lint.adr.archive-line-missing", "lint.adr.fence-unclosed"]));
  });

  test("adr file: generic checks the fence only, and a path outside {bucket}/{class}/ is not a usage error", async () => {
    const result = await withTree({ "notes/2026-01-04-loose.md": `${ADR}\n\`\`\`\nunclosed\n` }, (dir) => runLint(dir, { target: "notes/2026-01-04-loose.md", type: "adr", profile: "generic" }));
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.adr.fence-unclosed");
    expect(JSON.stringify(result.details)).not.toContain("lint.adr.name-shape");
    // see packages/engine/src/domains/lint/lint.ts `unclosedFenceFailure` — the message names
    // the checkout-relative document, never the caller's absolute path.
    const data = result.details as { results: { violations: { message: string }[] }[] };
    expect(data.results[0]!.violations[0]!.message).toMatch(/^notes\/2026-01-04-loose\.md:/);
  });

  test("specs doc: generic reports the fence and skips the skeleton, name shape and local path", async () => {
    const doc = `${SPEC}\n## Consequences\n\nText.\n\nSee .mstar/plans/x.md.\n`;
    const generic = await withTree({ "specs/architecture/store-v2.md": doc }, (dir) => runLint(dir, { target: "specs/architecture/store-v2.md", type: "specs", profile: "generic" }));
    expect(generic).toMatchObject({ status: "ok", exitCode: 0 });

    const mstar = await withTree({ "specs/architecture/store-v2.md": doc }, (dir) => runLint(dir, { target: "specs/architecture/store-v2.md", type: "specs" }));
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.name-shape");
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.section-banned");
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.local-path");
  });

  test("specs tree: generic keeps a dead index link and skips the layout, index and not-linked codes", async () => {
    const tree = { "specs/README.md": "| Page | Topic |\n|---|---|\n| [gone](architecture/gone.md) | gone |\n", "specs/store.md": SPEC };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "specs", type: "specs", profile: "generic" }));
    expect(lintCodes(generic)).toEqual(["lint.specs.link-missing"]);
    expect(JSON.stringify(generic.details)).toContain("does not resolve");

    const mstar = await withTree(tree, (dir) => runLint(dir, { target: "specs", type: "specs" }));
    expect(JSON.stringify(mstar.details)).toContain("lint.specs.location-invalid");
    expect(JSON.stringify(mstar.details)).toContain("not linked from README.md");
  });

  test("knowledge: generic keeps the missing-frontmatter code and skips every other schema code", async () => {
    const generic = await withTree(
      { "knowledge/a.md": "No frontmatter.\n", "knowledge/b.md": knowledgeDoc.replace("severity: low\n", "") },
      (dir) => runLint(dir, { target: "knowledge", type: "knowledge", profile: "generic" }),
    );
    expect(lintCodes(generic)).toEqual(["compound.schema.missing-frontmatter"]);
  });

  test("an explicit single file of an mstar-only type keeps its row and carries no generic violation", async () => {
    const result = await withTree(
      { "STRATEGY.md": "# Strategy\n\nNo sections here.\n" },
      (dir) => runLint(dir, { target: "STRATEGY.md", profile: "generic" }),
    );
    expect(result).toMatchObject({ status: "ok", exitCode: 0 });
    expect(lintFiles(result)).toHaveLength(1);
    expect(lintCodes(result)).toEqual([]);
  });

  test("a non-Markdown file under plans/ is code, so a walk and --type code agree", async () => {
    const tree = { "plans/scan.ts": "// shortcut: one queue\nconst a = 1;\n" };
    const walked = await withTree(tree, (dir) => runLint(dir, { target: dir, profile: "generic" }));
    const forced = await withTree(tree, (dir) => runLint(dir, { target: "plans", type: "code", profile: "generic" }));
    expect(lintCodes(walked)).toEqual(["lint.simplify.no-upgrade-path"]);
    expect(lintFiles(walked).map((file) => path.basename(file))).toEqual(lintFiles(forced).map((file) => path.basename(file)));
  });

  test("a template inside a bucket keeps the fence check under generic", async () => {
    const tree = { "adr/implemented/architecture/TEMPLATE.md": `${ADR}\n\`\`\`\nunclosed\n` };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "adr", type: "adr", profile: "generic" }));
    expect(lintCodes(generic)).toEqual(["lint.adr.fence-unclosed"]);
  });

  test("the refusal recovery keeps the profile and the type that selected the check", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    const recovery = result.status === "ok" ? "" : String(result.details?.recovery ?? "");
    expect(recovery).toContain("--type acceptance");
    expect(recovery).toContain("--profile mstar");
  });

  test("code: the comment rules are identical under both profiles", async () => {
    const tree = { "scan.ts": "// shortcut: one queue\n// returns the value\nconst a = 1;\n" };
    const generic = await withTree(tree, (dir) => runLint(dir, { target: "scan.ts", type: "code", profile: "generic" }));
    const mstar = await withTree(tree, (dir) => runLint(dir, { target: "scan.ts", type: "code" }));
    expect(lintCodes(generic)).toEqual(lintCodes(mstar));
    expect(lintCodes(generic)).toEqual(["lint.simplify.no-upgrade-path"]);
  });
});

describe("lint --type specs|adr — known types", () => {
  test("the usage string lists both document layers", async () => {
    const result = await runLint(tmpdir(), { target: "x", type: "nope" });
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.message).toContain("specs");
    expect(result.message).toContain("adr");
  });

  test("the definition description names both document layers", () => {
    expect(lintDefinition().description).toContain("specs");
    expect(lintDefinition().description).toContain("adr");
  });
});

describe("lint --type specs", () => {
  test("a directory target runs the tree check and passes on an indexed tree", async () => {
    const result = await withTree(
      { "specs/README.md": SPECS_README, "specs/architecture/store.md": SPEC },
      (dir) => runLint(dir, { target: "specs", type: "specs" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a file target checks one document and refuses a version suffix", async () => {
    const result = await withTree(
      { "specs/architecture/store-v2.md": SPEC },
      (dir) => runLint(dir, { target: "specs/architecture/store-v2.md", type: "specs" }),
    );
    expect(result.status).toBe("refused");
    expect(result.exitCode).toBe(1);
    expect(JSON.stringify(result.details)).toContain("lint.specs.name-shape");
  });

  // see packages/engine/src/domains/lint/version-pin.ts — a spec or ADR that copies
  // a version is refused with its line, and naming the manifest passes.
  test("a spec and an ADR copying a version refuse with their line", async () => {
    const spec = await withTree(
      { "specs/architecture/store.md": `${SPEC}\nRuntime needs Node >=24.18.0.\n` },
      (dir) => runLint(dir, { target: "specs/architecture/store.md", type: "specs" }),
    );
    expect(spec.status).toBe("refused");
    expect(JSON.stringify(spec.details)).toContain("lint.specs.version-pin");
    const pinned = await withTree(
      { "adr/implemented/architecture/2026-01-01-example.md": `${ADR}\nHeld at \`nsh-core = "0.8"\`.\n` },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(pinned.status).toBe("refused");
    expect(JSON.stringify(pinned.details)).toContain("lint.adr.version-pin");
  });

  test("a symbolic reference passes both document layers", async () => {
    const spec = await withTree(
      { "specs/architecture/store.md": `${SPEC}\nFloors live in \`package.json#engines\`.\n` },
      (dir) => runLint(dir, { target: "specs/architecture/store.md", type: "specs" }),
    );
    expect(spec).toMatchObject({ status: "ok", exitCode: 0 });
    const adr = await withTree(
      { "adr/implemented/architecture/2026-01-01-example.md": `${ADR}\nResolved by \`bun.lock\`.\n` },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(adr).toMatchObject({ status: "ok", exitCode: 0 });
  });

  test("the refusal carries the rerun recovery and per-file results", async () => {
    const result = await withTree(
      { "specs/architecture/store.md": "# Store\n" },
      (dir) => runLint(dir, { target: "specs", type: "specs" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("rerun mstar lint");
    // see packages/commands/src/families/validation.ts lintDocLayer — one row
    // per document for document findings, and one row for the corpus when the
    // only findings are tree-level (a missing index names no document).
    const data = result.details as { results: Array<{ file: string; violations: { code: string }[] }> };
    const codes = data.results.flatMap((row) => row.violations.map((violation) => violation.code));
    expect(codes).toContain("lint.specs.index-missing");
    expect(codes).toContain("lint.specs.section-missing");
  });
});

/**
 * Run any validation verb with an explicit control root (the resolver's harness anchor).
 * see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
 */
async function runVerb(id: string, cwd: string, input: Record<string, unknown>, controlRoot: string | null = null) {
  const definition = getCommandDefinitions().find((command) => command.id === id);
  if (definition === undefined) throw new Error(`missing ${id} definition`);
  return definition.execute(definition.input.parse(input), { ...invocation(cwd), controlRoot });
}

const EXECUTION_MODE_DOC = `---
execute_as: qc-specialist
delegation: forbidden
task_category: logic
execution_mode: sdd
---

## Task

Review the diff.
`;

const alignmentDoc = (planId: string): string => `---
plan_id: ${planId}
review_range: ac6bda660..HEAD
diff_basis: git
---

## Task

Review.
`;

describe("assignment files resolve through the ONE source resolver", () => {
  test("review seats reads the POINTED document's execution_mode (a pointer is not an empty mode)", async () => {
    const root = mkdtempSync(join(tmpdir(), "assign-source-"));
    try {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "assignments"), { recursive: true });
      const document = join(harness, "assignments", "exec.md");
      writeFileSync(document, EXECUTION_MODE_DOC);
      const input = join(root, "input.md");
      writeFileSync(input, `Assignment file: ${document}\n`);

      const envelope = await runVerb("review.seats", root, { assignmentFile: input, risks: [] }, harness);
      expect(envelope.status).toBe("ok");
      if (envelope.status !== "ok") return;
      expect((envelope.data as { mode: string }).mode).toBe("sdd");
      expect((envelope.data as { n: number }).n).toBe(1);

      // The pointer line itself declares no execution mode: reading the file
      // bytes without the resolver answers "" and refuses the verb.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      const bare = await runVerb("review.seats", root, { assignmentFile: input }, null);
      expect(bare.status).toBe("refused");
      expect(bare.code).toBe("dispatch.assignment.path");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("worktree qc-alignment aligns the POINTED documents", async () => {
    const root = mkdtempSync(join(tmpdir(), "assign-align-"));
    try {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "assignments"), { recursive: true });
      const writePointer = (name: string, text: string): string => {
        const document = join(harness, "assignments", `${name}.md`);
        writeFileSync(document, text);
        const input = join(root, `${name}-input.md`);
        writeFileSync(input, `Assignment file: ${document}\n`);
        return input;
      };
      const first = writePointer("qc1", alignmentDoc("20261125-demo"));
      const second = writePointer("qc2", alignmentDoc("20261125-demo"));

      const aligned = await runVerb("worktree.qc-alignment", root, { files: [first, second] }, harness);
      expect(aligned.status).toBe("ok");

      const divergent = writePointer("qc-div", alignmentDoc("20261125-other"));
      const mismatch = await runVerb("worktree.qc-alignment", root, { files: [first, divergent] }, harness);
      expect(mismatch.status).toBe("refused");
      expect(JSON.stringify(mismatch.details)).toContain("qc.alignment.mismatch");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("worktree qc-alignment names a duplicate key instead of three missing fields", async () => {
    const root = mkdtempSync(join(tmpdir(), "assign-align-dup-"));
    try {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "assignments"), { recursive: true });
      const document = join(harness, "assignments", "dup.md");
      writeFileSync(document, `---\nplan_id: 20261125-demo\nplan_id: 20261125-other\nreview_range: ac6bda660..HEAD\ndiff_basis: git\n---\n\n## Task\n\nReview.\n`);

      const duplicate = await runVerb("worktree.qc-alignment", root, { files: [document] }, harness);

      expect(duplicate.status).toBe("refused");
      // The repeated key blocks the read; reporting plan_id/review_range/
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      // diff_basis as missing would send the caller after the wrong defect.
      // The message names the RESOLVED source (pointer target included) and
      // its line, so the caller can open the defective document directly.
      expect(duplicate).toMatchObject({ code: "qc.alignment.field.duplicate" });
      if (duplicate.status === "refused") {
        expect(duplicate.message).toContain("duplicate");
        expect(duplicate.message).toContain(`${document}:3:`);
      }

      // A genuinely absent field still reports as missing.
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      const absent = join(harness, "assignments", "absent.md");
      writeFileSync(absent, `---\nplan_id: 20261125-demo\n---\n\n## Task\n\nReview.\n`);
      const missing = await runVerb("worktree.qc-alignment", root, { files: [absent] }, harness);
      expect(missing).toMatchObject({ code: "qc.alignment.field.missing" });
      // The missing-field row also names the file it belongs to.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      if (missing.status === "refused") expect(missing.message).toContain(`${absent}: missing`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("worktree qc-alignment reports a malformed front matter as itself, naming the source and line", async () => {
    const root = mkdtempSync(join(tmpdir(), "assign-align-bad-"));
    try {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "assignments"), { recursive: true });
      // A line outside the accepted subset is the document's real defect: the
      // three alignment keys are present, so reporting them missing would send
      // the caller after the wrong problem.
      // see docs/knowledge/conventions/plan-frontmatter-declarations.md
      const document = join(harness, "assignments", "bad.md");
      writeFileSync(document, `---\nplan_id: 20261125-demo\nreview_range: ac6bda660..HEAD\ndiff_basis: git\nbad line here\n---\n\n## Task\n\nReview.\n`);

      const malformed = await runVerb("worktree.qc-alignment", root, { files: [document] }, harness);
      expect(malformed).toMatchObject({ code: "qc.alignment.field.malformed" });
      if (malformed.status === "refused") {
        expect(malformed.message).toContain(`${document}:5:`);
        expect(malformed.message).toContain("not a key: line");
      }

      // A present-but-non-scalar key is invalid, not absent: dispatch refuses
      // the same shape, so aligning on a block scalar's text would pass a pack
      // the next gate rejects.
      // see docs/knowledge/conventions/plan-frontmatter-declarations.md
      const blocked = join(harness, "assignments", "blocked.md");
      writeFileSync(blocked, `---\nplan_id: |\n  the-plan\nreview_range: ac6bda660..HEAD\ndiff_basis: git\n---\n`);
      const shape = await runVerb("worktree.qc-alignment", root, { files: [blocked] }, harness);
      expect(shape).toMatchObject({ code: "qc.alignment.field.malformed" });
      if (shape.status === "refused") expect(shape.message).toContain(`${blocked}:2: invalid plan_id`);

      // A bare `key:` declares nothing, so it reads as missing — not invalid.
      // see docs/knowledge/conventions/plan-frontmatter-declarations.md
      const bare = join(harness, "assignments", "bare.md");
      writeFileSync(bare, `---\nplan_id:\nreview_range: ac6bda660..HEAD\ndiff_basis: git\n---\n`);
      const bareResult = await runVerb("worktree.qc-alignment", root, { files: [bare] }, harness);
      expect(bareResult).toMatchObject({ code: "qc.alignment.field.missing" });

      // An opening fence that never closes is invalid, not absent.
      // see docs/knowledge/conventions/plan-frontmatter-declarations.md
      const unterminated = join(harness, "assignments", "open.md");
      writeFileSync(unterminated, `---\nplan_id: 20261125-demo\nreview_range: ac6bda660..HEAD\ndiff_basis: git\n\n## Task\n\nReview.\n`);
      const open = await runVerb("worktree.qc-alignment", root, { files: [unterminated] }, harness);
      expect(open).toMatchObject({ code: "qc.alignment.field.malformed" });
      if (open.status === "refused") expect(open.message).toContain(`${unterminated}:1:`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("worktree qc-alignment reads plan_id from the RAW lexeme, never the typed scalar", async () => {
    const root = mkdtempSync(join(tmpdir(), "assign-align-num-"));
    try {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "assignments"), { recursive: true });
      // `5.0` is the id spelling: the typed scalar would read `5`, and the
      // typed `20261125` would lose nothing while `5.0` loses its decimal.
      // see docs/knowledge/conventions/plan-frontmatter-declarations.md
      const document = join(harness, "assignments", "num.md");
      writeFileSync(document, `---\nplan_id: 5.0\nreview_range: ac6bda660..HEAD\ndiff_basis: git\n---\n\n## Task\n\nReview.\n`);

      const result = await runVerb("worktree.qc-alignment", root, { files: [document] }, harness);
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect((result.data as { assignments: { planId: string }[] }).assignments[0]!.planId).toBe("5.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("worktree qc-alignment names every unreadable file, not just the first", async () => {
    const root = mkdtempSync(join(tmpdir(), "assign-align-many-"));
    try {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "assignments"), { recursive: true });
      const first = join(harness, "assignments", "dup-a.md");
      const second = join(harness, "assignments", "dup-b.md");
      writeFileSync(first, `---\nplan_id: a\nplan_id: b\nreview_range: r\ndiff_basis: d\n---\n`);
      writeFileSync(second, `---\nplan_id: a\nplan_id: b\nreview_range: r\ndiff_basis: d\n---\n`);

      const result = await runVerb("worktree.qc-alignment", root, { files: [first, second] }, harness);
      expect(result.status).toBe("refused");
      if (result.status !== "refused") return;
      // Both defects survive the refusal: a tri pack's two broken documents
      // are two fixes, and only the first would be found on a rerun.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      const failures = result.details?.failures;
      expect(Array.isArray(failures)).toBe(true);
      if (!Array.isArray(failures)) return;
      expect(failures).toHaveLength(2);
      expect(JSON.stringify(failures[0])).toContain(first);
      expect(JSON.stringify(failures[1])).toContain(second);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

const ACCEPTANCE_REPORT = `---
plan_id: 20261125-demo
gate: pm-acceptance
verdict: Approve
generated_at: 2026-11-26T08:00:00Z
---

# PM Acceptance Report

## Scope
`;

describe("lint --type acceptance", () => {
  test("the definition description names the acceptance type", () => {
    expect(lintDefinition().description).toContain("acceptance");
  });

  test("a complete acceptance report passes", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a missing gate reports lint.acceptance.frontmatter.missing", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.acceptance.frontmatter.missing");
  });

  test("gate: qc reports invalid", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance", "gate: qc") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.acceptance.frontmatter.invalid");
  });

  test("verdict: okay reports the accepted enum", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("verdict: Approve", "verdict: okay") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.acceptance.frontmatter.invalid");
    expect(details).toContain("Approve with residuals");
  });

  test("a directory target is refused, naming the report file", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review", type: "acceptance" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("--type acceptance");
    expect(result.message).toContain("report file");
  });

  test("the refusal recovery keeps the type that selected the check", async () => {
    const result = await withTree(
      { "review/pm-acceptance.md": ACCEPTANCE_REPORT.replace("gate: pm-acceptance\n", "") },
      (dir) => runLint(dir, { target: "review/pm-acceptance.md", type: "acceptance" }),
    );
    expect(result.status).toBe("refused");
    // pm-acceptance.md is not auto-detected, so a recovery without the flag
    // would rerun a different check.
    // see docs/knowledge/conventions/brief-acceptance-declarations.md
    expect(result.details?.recovery).toContain("--type acceptance");
    expect(JSON.stringify(result.details)).toContain("lint.acceptance.frontmatter.missing");
  });
});

describe("lint --type report --plan", () => {
  const HEADER = "---\nplan_id: 20261125-demo\n";
  const REPORT = [
    "## Task 1 report",
    "",
    "Scenario: first paint",
    "Criterion: PB-1",
    "Contract revision: r1",
    "Prototype revision: p1",
    "Contract result: match",
    "Prototype result: match",
    "Capture head: 0f0f0f0f; build: bun run build; serve: http://127.0.0.1:3000",
    "Artifact: .mstar/sdd/example/evidence/task-9/home.png",
    "",
  ].join("\n");

  test("a scenario naming the plan's declared revisions passes", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a stale revision refuses with the actual and the declared value", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r2\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.sdd-evidence.scenario-contract-revision-stale");
    expect(details).toContain("r1");
    expect(details).toContain("r2");
  });

  test("the recovery keeps the plan, the type and the profile so the rerun compares the same baselines", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r2\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const recovery = String(result.details?.recovery ?? "");
    expect(recovery).toContain("--type report");
    expect(recovery).toContain("--plan");
    expect(recovery).toContain("--profile mstar");
  });

  test("report lint without a plan stays a structure check", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report" }),
    );
    expect(result.status).toBe("ok");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Only visual-e2e owes capture records, so a
  // nonvisual plan leaves incidental Scenario prose alone even when it declares a prototype design baseline.
  const SCENARIO_PROSE = "## Task 1 report\n\nScenario: first paint looked right.\n\nChanged the renderer and checked the visible layout by eye.\n";

  test.each(["none", "behavioral"])("a %s plan does not turn incidental Scenario prose into a record", async (surface) => {
    const result = await withTree(
      {
        "task-1-report.md": SCENARIO_PROSE,
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: ${surface}\nverification_cadence: final\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("an N/A plan without a prototype declaration leaves Scenario prose alone", async () => {
    const result = await withTree(
      {
        "task-1-report.md": SCENARIO_PROSE,
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: none\nverification_cadence: final\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test("a visual + final plan still refuses an incomplete Scenario record", async () => {
    const result = await withTree(
      {
        "task-1-report.md": REPORT.replace("Contract result: match\n", ""),
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: visual\nverification_cadence: final\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.sdd-evidence.scenario-contract-result");
  });

  test.each(["sync-checkpoint", "async-sidecar"])("a visual + %s plan scopes final Scenario records away", async (cadence) => {
    const result = await withTree(
      {
        "task-1-report.md": SCENARIO_PROSE,
        "plan.md": `${HEADER}goal_contract_revision: r1\nverification_surface: visual\nverification_cadence: ${cadence}\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("ok");
    expect(result.exitCode).toBe(0);
  });

  test.each([
    ["surface", "verification_surface: visual\n", "verification_surface: visal\n", "verification_cadence: final\n"],
    ["cadence", "verification_cadence: final\n", "verification_cadence: finla\n", "verification_surface: visual\n"],
    ["surface with async cadence", "verification_surface: visual\n", "verification_surface: visal\n", "verification_cadence: async-sidecar\n"],
    ["cadence with behavioral surface", "verification_cadence: final\n", "verification_cadence: finla\n", "verification_surface: behavioral\n"],
  ])("a misspelled %s declaration cannot drop Scenario validation", async (_label, good, bad, otherAxis) => {
    const base = `${HEADER}goal_contract_revision: r1\nverification_surface: visual\nverification_cadence: final\nverification_confirmation: owner-confirmed\nprototype_revision: p1\nprototype_confirmation: owner-confirmed\n---\n`
      .replace(good, bad)
      .replace("verification_surface: visual\n", otherAxis.startsWith("verification_surface:") ? otherAxis : "verification_surface: visual\n")
      .replace("verification_cadence: final\n", otherAxis.startsWith("verification_cadence:") ? otherAxis : "verification_cadence: final\n");
    const result = await withTree(
      {
        "task-1-report.md": REPORT.replace("Contract result: match\n", ""),
        "plan.md": base,
      },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.sdd-evidence.scenario-contract-result");
  });

  test("--plan under another type is a usage error naming --type report", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", plan: "plan.md" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("--type report");
  });

  test("an explicitly empty --plan is a usage error rather than a structural run", async () => {
    for (const plan of ["", "   "]) {
      const result = await withTree(
        { "task-1-report.md": REPORT },
        (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan }),
      );
      expect(result.status).toBe("usage");
      if (result.status !== "usage") throw new Error(`expected a usage envelope for ${JSON.stringify(plan)}, got ${result.status}`);
      expect(result.exitCode).toBe(2);
      expect(result.message).toContain("--plan");
      expect(result.message).toContain("--type report");
    }
  });

  test("a plan declaring no contract revision is refused instead of comparing nothing", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}prototype_revision: p1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.code).toBe("usage");
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("goal_contract_revision");
    expect(result.message).not.toContain("frontmatter is unreadable");
  });

  test("an unreadable plan frontmatter is refused for that cause, not as a missing baseline", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}this line is not a declaration\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("usage");
    if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
    expect(result.code).toBe("usage");
    expect(result.exitCode).toBe(2);
    expect(result.message).toContain("plan frontmatter is unreadable");
    expect(result.message).toContain("plan lint");
    expect(result.message).not.toContain("declares no readable goal_contract_revision");
  });

  test("a plan declaring no prototype revision refuses the scenario instead of skipping the comparison", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.sdd-evidence.scenario-prototype-revision-undeclared");
    expect(details).toContain("prototype_revision");
  });

  // see docs/adr/implemented/process/2026-12-21-rc7-light-ceremony-convergence.md - Only a confirmed revision is a baseline, so a
  // report compared with an unconfirmed declaration is refused rather than certified.
  test("a plan declaring an unconfirmed prototype baseline refuses the scenario instead of certifying it", async () => {
    const result = await withTree(
      { "task-1-report.md": REPORT, "plan.md": `${HEADER}goal_contract_revision: r1\nprototype_revision: p1\n---\n` },
      (dir) => runLint(dir, { target: "task-1-report.md", type: "report", plan: "plan.md" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.sdd-evidence.scenario-prototype-revision-unconfirmed");
    expect(details).toContain("prototype_confirmation: owner-confirmed");
  });
});

describe("lint --type adr", () => {
  test("a directory target runs the tree check and passes on a valid tree", async () => {
    const result = await withTree(
      { "adr/implemented/architecture/2026-01-01-example.md": ADR },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(result.status).toBe("ok");
  });

  test("an archived record without an Archived: line is refused", async () => {
    const result = await withTree(
      { "adr/archived/architecture/2026-01-02-old.md": ADR },
      (dir) => runLint(dir, { target: "adr", type: "adr" }),
    );
    expect(result.status).toBe("refused");
    expect(JSON.stringify(result.details)).toContain("lint.adr.archive-line-missing");
  });

  test("a file target checks that record, and a path outside {bucket}/{class}/ is a usage error", async () => {
    const inside = await withTree(
      { "adr/rejected/architecture/2026-01-03-moved.md": ADR },
      (dir) => runLint(dir, { target: "adr/rejected/architecture/2026-01-03-moved.md", type: "adr" }),
    );
    expect(inside.status).toBe("refused");
    expect(JSON.stringify(inside.details)).toContain("lint.adr.status-mismatch");

    const outside = await withTree(
      { "notes/2026-01-04-loose.md": ADR },
      (dir) => runLint(dir, { target: "notes/2026-01-04-loose.md", type: "adr" }),
    );
    expect(outside.status).toBe("usage");

    const bucketRoot = await withTree(
      { "adr/proposed/TEMPLATE.md": ADR },
      (dir) => runLint(dir, { target: "adr/proposed/TEMPLATE.md", type: "adr" }),
    );
    expect(bucketRoot.status).toBe("usage");
  });
});

const COMPASS = `# Iteration compass

## Plans

| plan_id | Name | Status | Notes |
|---------|------|--------|-------|
| p1-store | Store authority | Done | |
| p2-board | Planboard | Done | depends on p1 |

## PR stack

| # | Accountable plan | Repo / PR | Branch refs | Witnessed base -> head | Readiness | Merge evidence |
|---|---|---|---|---|---|---|
| s1 | p1-store | o/r #6 | layer <- main | a -> b | landed | merged |
`;

describe("lint --type iteration", () => {
  test("a Done plan with no PR stack row is refused, naming the plan", async () => {
    const result = await withTree(
      { "iterations/iter-1/delivery-compass.md": COMPASS },
      (dir) => runLint(dir, { target: "iterations/iter-1/delivery-compass.md", type: "iteration" }),
    );
    expect(result.status).toBe("refused");
    const details = JSON.stringify(result.details);
    expect(details).toContain("lint.iteration.pr-stack-missing-row");
    expect(details).toContain("p2-board");
    expect(details).not.toContain("p1-store");
  });

  test("a walk over the iteration directory lands on the compass only", async () => {
    const result = await withTree(
      { "iterations/iter-1/delivery-compass.md": COMPASS, "iterations/iter-1/notes.md": "# Notes\n\nFree prose, no tables.\n" },
      (dir) => runLint(dir, { target: "iterations", type: "iteration" }),
    );
    expect(result.status).toBe("refused");
    const details = result.details as { results?: { file: string }[] };
    expect(details.results?.map(({ file }) => file.replace(/\\/g, "/"))).toEqual([
      expect.stringContaining("delivery-compass.md"),
    ]);
  });

  test("an unrelated markdown file is not treated as a compass", async () => {
    const result = await withTree(
      { "notes/readme.md": "# Notes\n\n## Plans\n\n| plan_id | Status |\n|---|---|\n| p1 | Done |\n" },
      (dir) => runLint(dir, { target: "notes", type: "iteration" }),
    );
    if (result.status !== "ok") throw new Error(`expected an ok envelope, got ${result.status}`);
    expect((result.data as { results: unknown[] }).results).toEqual([]);
  });

  test("an unrelated file named explicitly is not treated as a compass", async () => {
    const result = await withTree(
      { "notes/readme.md": "# Notes\n\n## Plans\n\n| plan_id | Status |\n|---|---|\n| p1 | Done |\n" },
      (dir) => runLint(dir, { target: "notes/readme.md", type: "iteration" }),
    );
    expect(result).toMatchObject({ status: "ok", exitCode: 0, data: { results: [] } });
  });
});

/** see packages/commands/src/families/validation.ts lint — the `results[]` files
 * an envelope carries, whether it passed or was refused. */
function lintFiles(envelope: CommandEnvelope): string[] {
  const rows: unknown = envelope.details?.results ?? (envelope.status === "ok" && envelope.data !== null && typeof envelope.data === "object" && "results" in envelope.data ? envelope.data.results : undefined);
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: unknown) => row !== null && typeof row === "object" && "file" in row && typeof row.file === "string" ? [row.file] : []);
}

/** Every violation code across an envelope's `results[]` rows, in row order.
 * see packages/commands/src/families/validation.ts `lintOne` */
function lintCodes(envelope: CommandEnvelope): string[] {
  const rows: unknown = envelope.details?.results ?? (envelope.status === "ok" && envelope.data !== null && typeof envelope.data === "object" && "results" in envelope.data ? envelope.data.results : undefined);
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: unknown) => {
    if (row === null || typeof row !== "object" || !("violations" in row) || !Array.isArray(row.violations)) return [];
    return row.violations.flatMap((violation: unknown) =>
      violation !== null && typeof violation === "object" && "code" in violation && typeof violation.code === "string" ? [violation.code] : []);
  });
}

/** The files whose row carries a violation with `code`, narrowed from the
 * envelope the same way `lintCodes` reads it.
 * see packages/commands/src/families/validation.ts `lintOne` */
function lintFilesWithCode(envelope: CommandEnvelope, code: string): string[] {
  const rows: unknown = envelope.details?.results ?? (envelope.status === "ok" && envelope.data !== null && typeof envelope.data === "object" && "results" in envelope.data ? envelope.data.results : undefined);
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row: unknown) => {
    if (row === null || typeof row !== "object" || !("file" in row) || typeof row.file !== "string") return [];
    if (!("violations" in row) || !Array.isArray(row.violations)) return [];
    const hit = row.violations.some((violation: unknown) =>
      violation !== null && typeof violation === "object" && "code" in violation && violation.code === code);
    return hit ? [row.file] : [];
  });
}

/** see packages/commands/test/validation.test.ts — a temp checkout: `git init`,
 * one base commit, then the caller's edits. */
async function withRepo(files: Record<string, string>, run: (dir: string) => Promise<void>): Promise<void> {
  // see packages/engine/src/domains/workflow/worktree.ts — the probe answers the physical path, so
  // the fixture root is canonicalized (`/var` vs `/private/var`) before comparison.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lint-corpus-")));
  const git = (...args: string[]): void => {
    execFileSync("git", ["-c", "user.email=lint-test@example.com", "-c", "user.name=Lint Test", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "ignore" });
  };
  try {
    for (const [rel, text] of Object.entries(files)) {
      const target = join(dir, rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** see skills/mstar-coding-behavior/references/comments.md § Ratchet — the diff
 * map is read through the effect seam, so a diff-base case runs real git. */
const realSpawn: CommandEffects["spawn"] = async ({ argv, cwd }) => {
  try {
    const stdout = execFileSync(argv[0]!, argv.slice(1), { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { exitCode: 0, signal: null, stdout, stderr: "" };
  } catch (error) {
    const failure: { status?: number | null; stdout?: string; stderr?: string } = error as never;
    return { exitCode: failure.status ?? 1, signal: null, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" };
  }
};

/** see packages/commands/src/families/validation.test.ts "lint --annotations" — the ratchet run with a stderr capture. */
function captureAnnotations(dir: string, input: Record<string, unknown>) {
  const stderr: string[] = [];
  const definition = lintDefinition();
  const base = invocation(dir);
  return definition.execute(definition.input.parse({ profile: "mstar", ...input }), {
    ...base,
    effects: { ...base.effects, spawn: realSpawn, writeStderr: (line: string) => stderr.push(line) },
  }).then((envelope) => ({ envelope, stderr }));
}

function runLintInRepo(dir: string, input: Record<string, unknown>) {
  const definition = lintDefinition();
  const base = invocation(dir);
  return definition.execute(definition.input.parse({ profile: "mstar", ...input }), { ...base, effects: { ...base.effects, spawn: realSpawn } });
}

describe("lint --type adr|specs resolves its directory", () => {
  test("a repo declaring adr_dir resolves that directory", async () => {
    await withRepo({ ".mstarc": "[config]\nadr_dir=docs/adr\n", "docs/adr/implemented/architecture/2026-01-01-example.md": ADR }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "adr")]);
    });
  });

  test("a repo without .mstarc resolves the documented candidate chain", async () => {
    await withRepo({ "docs/adr/implemented/architecture/2026-01-01-example.md": ADR }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "adr")]);
    });
  });

  test("an explicit target wins and no resolver runs", async () => {
    await withRepo({
      ".mstarc": "[config]\nadr_dir=docs/adr\n",
      "docs/adr/implemented/architecture/2026-01-01-example.md": ADR,
      "elsewhere/archived/architecture/2026-01-02-old.md": ADR,
    }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "elsewhere", type: "adr" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.adr.archive-line-missing");
      // see packages/commands/src/families/validation.ts lintDocLayer — a tree
      // finding names its own document, so the row is that file.
      expect(lintFiles(result)).toEqual([join(dir, "elsewhere", "archived", "architecture", "2026-01-02-old.md")]);
    });
  });

  test("an absent corpus refuses lint.corpus.absent and creates nothing", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result).toMatchObject({ exitCode: 1, code: "lint.corpus.absent" });
      const resolved = join(dir, ".agents", "adr");
      expect(result.message).toContain(resolved);
      expect(result.message).toContain("nothing was created");
      expect(result.details).toMatchObject({ type: "adr", key: "adr_dir", resolved, candidates: [resolved, join(dir, "docs", "adr")] });
      expect(result.details?.recovery).toContain("declare adr_dir in .mstarc");
      expect(existsSync(join(dir, ".agents"))).toBe(false);
    });
  });

  test("a declared but missing directory names the declaration, not a chain", async () => {
    await withRepo({ ".mstarc": "[config]\nadr_dir=docs/adr\n", "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "adr" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result).toMatchObject({ code: "lint.corpus.absent", details: { resolved: join(dir, "docs", "adr") } });
      // see packages/engine/src/kernel/path.ts trackedDirCandidates — the declaration is
      // reported as the resolver resolved it, and it is the only path tried.
      expect(result.message).toContain(`.mstarc [config] adr_dir = ${join(dir, "docs", "adr")}`);
      expect(result.message).toContain(`candidates tried: ${join(dir, "docs", "adr")}`);
    });
  });

  test("an empty declared directory is judged, not reported absent", async () => {
    await withRepo({ ".mstarc": "[config]\nadr_dir=docs/adr\n", "README.md": "# Repo\n" }, async (dir) => {
      mkdirSync(join(dir, "docs", "adr"), { recursive: true });
      const result = await runLintInRepo(dir, { type: "adr" });
      if (result.status !== "ok") throw new Error(`expected an ok envelope, got ${result.status}`);
      expect(JSON.stringify(result.data)).toBe(JSON.stringify({ results: [{ file: join(dir, "docs", "adr"), violations: [], markers: [] }] }));
    });
  });

  test("an empty declared specs tree is judged, not reported absent", async () => {
    await withRepo({ ".mstarc": "[config]\nspecs_dir=docs/specs\n", "README.md": "# Repo\n" }, async (dir) => {
      mkdirSync(join(dir, "docs", "specs"), { recursive: true });
      const result = await runLintInRepo(dir, { type: "specs" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "specs")]);
    });
  });

  test("omitting both the target and --type refuses with the corpus text", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, {});
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("--type adr | specs | knowledge");
    });
  });

  test("omitting the target under another type refuses naming the flag", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "plan" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("--type plan needs a target");
      expect(result.message).toContain("adr | specs | knowledge");
    });
  });

  test("an invocation outside a checkout refuses instead of guessing a root", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lint-norepo-"));
    try {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("is not inside one");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });


  test("the published contract requires no field, and --type specs needs no target", async () => {
    expect(getCommandSchemas([lintDefinition()])[0]!.required).toEqual([]);
    await withRepo({ "docs/specs/README.md": SPECS_README, "docs/specs/architecture/store.md": SPEC }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "specs")]);
    });
  });
});

const knowledgeDoc = "---\nmodule: lint\ndate: 2026-01-01\nproblem_type: convention\ncategory: conventions\nseverity: low\n---\n\n# Doc\n";

describe("lint --type knowledge", () => {
  test("a missing required field is refused under the engine's schema code", async () => {
    await withRepo({ "docs/knowledge/conventions/example.md": knowledgeDoc.replace("severity: low\n", "") }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge" });
      expect(result.status).toBe("refused");
      expect(lintFiles(result)).toEqual([join(dir, "docs", "knowledge", "conventions", "example.md")]);
      expect(JSON.stringify(result.details)).toContain("compound.schema.missing-field");
    });
  });

  test("malformed frontmatter refused by document discovery is refused under the shared reader code", async () => {
    const malformed = knowledgeDoc.replace("severity: low\n", "severity: low\n\tindented: tab\n");
    await withRepo({ "docs/knowledge/conventions/malformed.md": malformed }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge" });
      expect(result.status).toBe("refused");
      const file = join(dir, "docs", "knowledge", "conventions", "malformed.md");
      expect(lintFiles(result)).toEqual([file]);
      expect(lintFilesWithCode(result, "document.frontmatter.invalid")).toEqual([file]);
      expect(JSON.stringify(result.details)).toContain("indented: tab");
    });
  });

  test("every document is validated and a README is skipped", async () => {
    const missing = knowledgeDoc.replace("severity: low", "");
    await withRepo({
      "docs/knowledge/README.md": "No frontmatter - this guide carries no schema.\n",
      "docs/knowledge/conventions/good.md": knowledgeDoc,
      "docs/knowledge/conventions/bad.md": missing,
      "docs/knowledge/readme.md": "lowercase basename is skipped too\n",
    }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge", type: "knowledge" });
      expect(result.status).toBe("refused");
      // see packages/commands/src/families/validation.ts `lintCorpus` - readdir
      // order is filesystem-dependent, so the rows are compared as a set.
      const good = join(dir, "docs", "knowledge", "conventions", "good.md");
      const bad = join(dir, "docs", "knowledge", "conventions", "bad.md");
      expect([...lintFiles(result)].sort()).toEqual([good, bad].sort());
      const details = result.details as { results: { file: string; violations: { code: string }[] }[] };
      const codesByFile = new Map(details.results.map(({ file, violations }) => [file, violations.map(({ code }) => code)]));
      expect(codesByFile.get(good)).toEqual([]);
      expect(codesByFile.get(bad)).toEqual(["compound.schema.missing-field"]);
    });
  });

  test("a file target refuses, naming the compound lint type", async () => {
    await withRepo({ "docs/knowledge/conventions/good.md": knowledgeDoc }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge/conventions/good.md", type: "knowledge" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.message).toContain("lint --type compound <doc> checks one document");
    });
  });

  test("single-document compound lint refuses the same malformed frontmatter through the shared reader", async () => {
    const malformed = knowledgeDoc.replace("severity: low\n", "severity: low\n\tindented: tab\n");
    await withRepo({ "docs/knowledge/conventions/malformed.md": malformed }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/knowledge/conventions/malformed.md", type: "compound" });
      expect(result.status).toBe("refused");
      expect(lintCodes(result)).toContain("document.frontmatter.invalid");
      expect(JSON.stringify(result.details)).toContain("indented: tab");
    });
  });

  test("an absent knowledge root refuses lint.corpus.absent", async () => {
    await withRepo({ "README.md": "# Repo\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "knowledge" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result.code).toBe("lint.corpus.absent");
      expect(existsSync(join(dir, ".agents"))).toBe(false);
    });
  });
});

describe("lint on a connection that declared no workspace", () => {
  /** see packages/commands/src/families/validation.ts `pathInputs` — an MCP
   * connection without `--workspace` publishes `launchDirectory: true`, so its
   * `cwd` is the HOST's checkout; a run that took an omitted target from it
   * would answer about a repository the caller never named. */
  async function runLaunchDirectoryLint(cwd: string, input: Record<string, unknown>) {
    const definition = lintDefinition();
    const base = invocation(cwd);
    return definition.execute(definition.input.parse({ profile: "mstar", ...input }), { ...base, launchDirectory: true });
  }

  test("an omitted target refuses and asks for one instead of reading the launch directory", async () => {
    await withRepo({ "docs/knowledge/conventions/example.md": knowledgeDoc }, async (dir) => {
      const result = await runLaunchDirectoryLint(dir, { type: "knowledge" });
      if (result.status !== "usage") throw new Error(`expected a usage envelope, got ${result.status}`);
      expect(result.code).toBe("command.invalid-input");
      expect(result.message).toContain("the lint target would come from this invocation's working directory");
      expect(result.details?.recovery).toContain("mstar mcp --workspace");
    });
  });

  test("an omitted target with no --type refuses too, rather than resolving the cwd", async () => {
    await withRepo({ "scan.ts": "const a = 1;\n" }, async (dir) => {
      const result = await runLaunchDirectoryLint(dir, {});
      expect(result.status).toBe("usage");
      expect(result.code).toBe("command.invalid-input");
    });
  });

  test("a named absolute target still runs, so the rule refuses only the launch defaults", async () => {
    await withRepo({ "docs/knowledge/conventions/example.md": knowledgeDoc }, async (dir) => {
      const result = await runLaunchDirectoryLint(dir, { target: join(dir, "docs/knowledge"), type: "knowledge" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs/knowledge", "conventions", "example.md")]);
    });
  });
});

const MARKDOWN_LINK_TREE = {
  "docs/guide.md": "# Guide\n\n## Target\n\nText.\n",
  "docs/index.md": "[dead](absent.md)\n[anchor](guide.md#nope)\n[good](guide.md#target)\n",
};

describe("lint --type markdown", () => {
  test("a dead link and a missing anchor each carry their code and line", async () => {
    await withRepo(MARKDOWN_LINK_TREE, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs", type: "markdown" });
      expect(result.status).toBe("refused");
      const details = result.details as { results: { file: string; violations: { code: string; line?: number }[] }[] };
      // see packages/commands/src/families/validation.ts — one row per kept source, in tracked-path order.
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
      await withRepo({
        "docs/index.md": "[far](link.md)\n",
      }, async (dir) => {
        // see packages/engine/src/domains/lint/markdown-links.ts — a symlink whose real path
        // leaves the checkout is the escape the canonical-path check catches.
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

  // see packages/engine/src/domains/lint/version-pin.ts — the markdown arm reuses the
  // link scan's already-read sources: a governed doc that copies a version is
  // refused on its own line, an observed-environment doc reports the exemption,
  // and a released changelog is out of scope by plan.
  test("a governed doc copying a version refuses with its line", async () => {
    await withRepo({
      "docs/guide.md": "# Guide\n\n## Floors\n\nNeeds Node >=24.18.0.\n",
    }, async (dir) => {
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

  // see packages/commands/src/families/validation.ts `lintDocLayer` — the named
  // spec file and the named spec tree both read `scripts/version-pin-baseline.json`
  // from the CHECKOUT root, not from the invocation cwd, so a grandfathered claim
  // passes in either form and a new claim fails in either form.
  test("a named spec file and a named specs tree both honour the baseline", async () => {
    const pinned = `${SPEC}\nHeld at \`nsh-core = "0.8"\`.\n`;
    const baseline = `${JSON.stringify([{ file: "docs/specs/architecture/store.md", line: 23, claim: 'nsh-core = "0.8"', category: "exact-pin" }], null, 2)}\n`;
    await withRepo({
      "docs/specs/README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n",
      "docs/specs/architecture/store.md": pinned,
      "scripts/version-pin-baseline.json": baseline,
    }, async (dir) => {
      // see packages/commands/src/families/validation.ts `lintDocLayer` - file form first.
      const named = await runLintInRepo(dir, { target: "docs/specs/architecture/store.md", type: "specs" });
      expect(named).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(named)).toContain("version-pin-migration");
      // see packages/commands/src/families/validation.ts `lintDocLayer` - then the tree form.
      const tree = await runLintInRepo(dir, { target: "docs/specs", type: "specs" });
      expect(tree).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(tree)).toContain("version-pin-migration");

      // see scripts/version-pin-baseline.json - an unrecorded claim is new in both forms.
      writeFileSync(join(dir, "docs/specs/architecture/store.md"), `${pinned}Then \`other-core = "1.2"\`.\n`);
      for (const target of ["docs/specs/architecture/store.md", "docs/specs"]) {
        const refused = await runLintInRepo(dir, { target, type: "specs" });
        expect([target, refused.status]).toEqual([target, "refused"]);
        expect([target, JSON.stringify(refused).includes("lint.specs.version-pin")]).toEqual([target, true]);
      }
    });
  });

  // see packages/engine/src/domains/lint/version-pin.ts `archivedPrefix` — archived
  // history is recognised from the resolved ADR tree, so a non-root markdown target
  // and a `.mstarc` `adr_dir` both keep their frozen records exempt and reported.
  test("archived ADR history is exempt from a subdirectory target and a renamed adr_dir", async () => {
    const archived = (core: string): string => `${ADR.replace("## Problem", "Archived: 2026-02-01 \u2014 replaced\n\n## Problem")}\nHeld at \`${core}\`.\n`;
    await withRepo({
      "docs/adr/archived/architecture/2026-01-01-old.md": archived('nsh-core = "0.8"'),
    }, async (dir) => {
      // see packages/commands/src/families/validation.ts `lintDocLayer` - a subdirectory invocation.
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
      // see packages/engine/src/domains/lint/version-pin.ts - a live record in the renamed tree is refused.
      const live = join(dir, "governance/decisions/implemented/architecture");
      mkdirSync(live, { recursive: true });
      writeFileSync(join(live, "2026-01-02-live.md"), `${ADR}\nHeld at \`live-core = "2.3"\`.\n`);
      // see packages/engine/src/domains/lint/markdown-links.ts - the arm selects tracked sources.
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const refused = await runLintInRepo(dir, { target: ".", type: "markdown" });
      expect(refused.status).toBe("refused");
      expect(JSON.stringify(refused)).toContain("lint.markdown.version-pin");
    });
  });

  // see packages/commands/src/families/validation.ts `lintDocLayer` — a stale row
  // fails only when the current target reads the file it names, so per-tree runs
  // stay independent and a row for an unread file is never reported.
  test("a stale baseline row fails for a read file and is silent for an unread one", async () => {
    const pinned = `${SPEC}\nHeld at \`nsh-core = "0.8"\`.\n`;
    const baseline = [
      { file: "docs/specs/architecture/store.md", line: 23, claim: 'nsh-core = "0.8"', category: "exact-pin" },
      { file: "docs/specs/architecture/other.md", line: 9, claim: "4.x", category: "cohort" },
    ];
    await withRepo({
      "docs/specs/README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [store](architecture/store.md) | store |\n| [other](architecture/other.md) | other |\n",
      "docs/specs/architecture/store.md": pinned,
      "docs/specs/architecture/other.md": SPEC,
      "scripts/version-pin-baseline.json": `${JSON.stringify(baseline, null, 2)}\n`,
    }, async (dir) => {
      // see packages/engine/src/domains/lint/version-pin.ts - `other.md` lost its claim, so its
      // row is stale; `store.md` still backs its row and stays a migration notice.
      const tree = await runLintInRepo(dir, { target: "docs/specs", type: "specs" });
      expect(tree.status).toBe("refused");
      expect(JSON.stringify(tree.details)).toContain("lint.version-pin-baseline-stale");
      expect(JSON.stringify(tree.details)).toContain("other.md");
      // see scripts/version-pin-baseline.json - `store.md` still backs its row, so the only
      // stale finding names the sibling.
      expect(lintFilesWithCode(tree, "lint.version-pin-baseline-stale"))
        .toEqual([join(dir, "docs/specs/architecture/other.md")]);

      // see scripts/version-pin-baseline.json - naming only the backing document leaves the sibling unjudged.
      const scoped = await runLintInRepo(dir, { target: "docs/specs/architecture/store.md", type: "specs" });
      expect(scoped).toMatchObject({ status: "ok", exitCode: 0 });
      expect(JSON.stringify(scoped)).toContain("version-pin-migration");
      expect(JSON.stringify(scoped)).not.toContain("version-pin-baseline-stale");
    });
  });

  // see packages/commands/src/families/validation.ts `lintDocLayer` — the markdown arm
  // runs the same per-target staleness rule, so a row left behind after a migration
  // fails here too and a reintroduced claim cannot ride it.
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
      // see packages/engine/src/domains/lint/version-pin.ts - an unread target judges no rows.
      const unrelated = await runLintInRepo(dir, { target: "scripts", type: "markdown" });
      expect(unrelated).toMatchObject({ status: "ok", exitCode: 0 });
    });
  });

  // see packages/commands/src/families/validation.ts `fileRatchet` — a named document the
  // diff does not touch keeps its row and carries no notice.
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
      // see packages/commands/src/families/validation.ts `fileRatchet` - an unrelated diff leaves it unselected.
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
      "docs/index.md": "[logo](assets/logo.svg) [shot](assets/shot.png) [src](../src/a.ts) [frag](assets/shot.png#id)\\n",
      "docs/assets/logo.svg": "<svg></svg>\n",
      "docs/assets/shot.png": "not really a png\n",
      "src/a.ts": "const a = 1;\n",
    }, async (dir) => {
      // see packages/engine/src/domains/lint/markdown-links.ts readTrackedMarkdown — the
      // target index is every tracked path, so an image or a source file is
      // never a dead link merely because it is not Markdown.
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
        // see packages/commands/src/families/validation.ts `touchedSource` — the
        // diff records `b/docs/alias.md`, never the realpath outside the tree.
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
      // see packages/engine/src/domains/lint/markdown-links.ts `readSources` — a READABLE
      // multi-paragraph document: a wrap pass that re-opened the rejected source
      // would report its wrapped paragraphs as this repository's. An unreadable
      // fixture proves nothing here, because the scan rejects the escaping
      // symlink before it opens anything (the realpath test runs first).
      writeFileSync(
        join(outside, "external.md"),
        "# External\n\nA paragraph that runs\nacross two lines.\n\nAnother paragraph that also runs\nacross two lines.\n",
      );
      await withRepo({ "docs/index.md": "[alias](alias.md)\n" }, async (dir) => {
        symlinkSync(join(outside, "external.md"), join(dir, "docs", "alias.md"));
        execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
        // see packages/engine/src/domains/lint/markdown-links.ts `readSources` — the wrap pass
        // takes the sources that scan read, so external content is never parsed.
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
    // see packages/commands/src/families/validation.ts `containsPath` - an
    // in-checkout `..notes/bad.md` spells its relative form with a leading
    // `..`, so a prefix test drops the whole tree from the ratchet.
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
      // see packages/commands/src/families/validation.ts canonicalScope — both
      // the containment test and the tracked prefix read the real path, so an
      // alias inside the checkout is judged under `real/`, never refused.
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
});

const PLAN_OK = "# Plan\n\n## Goal\nShip the module.\n";
const PLAN_BAD = "# Plan\n\n## Goal\nShip TBD module.\n";
const PLAN_DIR = "plans";

describe("lint --diff-base ratchets every type", () => {
  test("a new document file is judged once Git knows it", async () => {
    // see packages/commands/src/families/validation.ts changedLineRanges — an
    // untracked path never appears in `git diff <base>`, so stage the new file.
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
    // see packages/commands/src/families/validation.ts `lint` targets map - only
    // a WALK may drop an untouched document; a target the caller named stays in
    // `results[]` with no violations.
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
    // see packages/commands/src/families/validation.ts `lintDocLayer` — the
    // specs tree ratchet is per DOCUMENT, so touching one member never drags a
    // sibling the diff did not touch into the report.
    await withRepo({
      "docs/specs/README.md": "# Specs\n\n| Page | Topic |\n|---|---|\n| [bad](architecture/bad.md) | bad |\n| [kept](architecture/kept.md) | kept |\n",
      "docs/specs/architecture/bad.md": "# Bad\n",
      "docs/specs/architecture/kept.md": SPEC,
    }, async (dir) => {
      writeFileSync(join(dir, "docs/specs/architecture/kept.md"), `${SPEC}\nA trailing prose line.\n`);
      const result = await runLintInRepo(dir, { target: join(dir, "docs/specs"), type: "specs", diffBase: "HEAD" });
      // see packages/commands/src/families/validation.ts `lintDocLayer` - the
      // untouched bad spec carries section findings the ratchet must drop, so
      // the increment is clean and no row names it.
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "specs")]);
      expect(JSON.stringify(result)).not.toContain("bad.md");
    });
  });

  test("a touched spec still reports the tree-level missing index", async () => {
    // see packages/commands/src/families/validation.ts `lintDocLayer` — the
    // index-missing finding is tree-level (no `file`), and the directory itself
    // never appears in the changed map, so its predicate is "any changed path
    // below the corpus root" rather than a key lookup on the directory.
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
    // see packages/commands/src/families/validation.ts `lintDocLayer` — only a
    // walk filters on the diff: a named document reports its own row (clean when
    // untouched) and never skips the type's usage refusal.
    await withRepo({ "docs/specs/architecture/store.md": SPEC }, async (dir) => {
      const named = join(dir, "docs/specs/architecture/store.md");
      const clean = await runLintInRepo(dir, { target: named, type: "specs", diffBase: "HEAD" });
      expect(clean).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(clean)).toEqual([named]);
      // see packages/commands/src/families/validation.ts `lintDocLayer` - a
      // named file still goes through the type's checks: a broken one is judged.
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
    // see packages/commands/src/families/validation.ts changedLineRanges —
    // `diff.autoRefreshIndex=false` is what keeps `git diff` from refreshing and
    // locking `.git/index`; a stale stat on a tracked file is the trigger.
    await withRepo({ "scan.ts": "const a = 1;\n", "plans/20260101-x.md": "# Plan\n\n## Goal\nShip TBD.\n" }, async (dir) => {
      const index = join(dir, ".git", "index");
      // see packages/commands/src/families/validation.ts changedLineRanges — the
      // index refresh is triggered by a tracked file whose stat moved.
      execFileSync("touch", ["-t", "202001010000", join(dir, "scan.ts")], { cwd: dir, stdio: "ignore" });
      const before = readFileSync(index);
      const beforeStat = statSync(index).mtimeMs;
      await runLintInRepo(dir, { target: join(dir, "scan.ts"), type: "code", diffBase: "HEAD" });
      expect(readFileSync(index).equals(before)).toBe(true);
      expect(statSync(index).mtimeMs).toBe(beforeStat);
    });
  });

  test("a renamed record is judged at its new path", async () => {
    // see packages/commands/src/families/validation.ts changedLineRanges —
    // `--no-renames` turns a pure rename into delete + add so the new path keeps
    // a `+++ b/<path>` key; without it the moved record has no header at all.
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
    // see packages/engine/src/domains/lint/lint.ts lintAdrTree — `lint.adr.class-unknown`
    // names the DIRECTORY, so the ratchet matches it when a touched file lives
    // under it; a plain file-key lookup would swallow it as untouched.
    await withRepo({ "docs/adr/implemented/architecture/2026-01-02-base.md": ADR }, async (dir) => {
      const added = join(dir, "docs/adr/implemented/nonsense/2026-01-03-new.md");
      mkdirSync(dirname(added), { recursive: true });
      writeFileSync(added, ADR);
      execFileSync("git", ["add", "docs/adr"], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.adr.class-unknown");
      // see packages/commands/src/families/validation.ts `lintDocLayer` - the
      // directory-level failure borrows the touched record for its annotation,
      // so `file=` is a file under that directory, never the directory itself.
      // see packages/commands/src/families/validation.ts `annotate` - the
      // annotation boundary skips a row whose subject is not a file, so the
      // directory-level finding stays in the envelope without a `file=`.
      const captured = await captureAnnotations(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD", annotations: true });
      const stderr = captured.stderr;
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.every((line) => line.includes("file=docs/adr/implemented/nonsense/2026-01-03-new.md"))).toBe(true);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.every((line) => line.includes("file=docs/adr/implemented/nonsense/2026-01-03-new.md"))).toBe(true);
    });
  });
});

describe("lint resolves a corpus, never a single document", () => {
  test("a .mstarc key pointing at a file refuses instead of checking that document", async () => {
    await withRepo({ ".mstarc": "[config]\nspecs_dir=docs/store.md\n", "docs/store.md": SPEC }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result.code).toBe("lint.corpus.not-directory");
      expect(result.message).toContain(join(dir, "docs", "store.md"));
      expect(result.message).toContain("which is a file");
      expect(result.details?.recovery).toContain("declare specs_dir in .mstarc as a directory");
    });
  });

  test("an explicitly passed file keeps the single-document check", async () => {
    await withRepo({ "docs/store.md": SPEC }, async (dir) => {
      const result = await runLintInRepo(dir, { target: "docs/store.md", type: "specs" });
      expect(result).toMatchObject({ status: "ok", exitCode: 0 });
      expect(lintFiles(result)).toEqual([join(dir, "docs", "store.md")]);
    });
  });
});

describe("lint keeps the unsupported-type refusal under --diff-base", () => {
  test("an unclassifiable file is a usage refusal, not a clean ratchet run", async () => {
    // see packages/commands/src/families/validation.ts lintOne — the null type
    // must reach that refusal; the document skip arm would report exit 0.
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
    // see packages/commands/src/families/validation.ts changedLineRanges — a
    // rename seeds the destination with an EMPTY list, so the code arm has no
    // line to report. `--no-renames` would turn every pre-existing line into an
    // addition and fail this pre-existing comment.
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

  test("a record renamed across buckets is judged at its new path", async () => {
    await withRepo({ "docs/adr/implemented/architecture/2026-01-01-moved.md": ADR }, async (dir) => {
      mkdirSync(join(dir, "docs/adr/archived/architecture"), { recursive: true });
      execFileSync("git", ["mv", "docs/adr/implemented/architecture/2026-01-01-moved.md", "docs/adr/archived/architecture/2026-01-01-moved.md"], { cwd: dir, stdio: "ignore" });
      const result = await runLintInRepo(dir, { target: join(dir, "docs/adr"), type: "adr", diffBase: "HEAD" });
      expect(result.status).toBe("refused");
      expect(JSON.stringify(result.details)).toContain("lint.adr.archive-line-missing");
    });
  });
});

describe("lint --diff-base writes no Git state", () => {
  test("a caching textconv driver creates no notes ref", async () => {
    // see packages/commands/src/families/validation.ts changedLineRanges —
    // `--no-textconv` is the flag that stops `cachetextconv` from writing
    // `refs/notes/textconv/<driver>`; `--no-ext-diff` does not cover it.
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

describe("lint names every candidate path a corpus refusal tried", () => {
  test("`.agents/specs` existing as a FILE still names the whole chain", async () => {
    // see packages/engine/src/kernel/path.ts trackedDirCandidates — the resolver stops
    // at `.agents/specs` because the path exists, then the directory check
    // refuses; that branch must report the same chain, not only the one path.
    await withRepo({ ".agents/specs": "a file, not a corpus\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      expect(result.code).toBe("lint.corpus.not-directory");
      expect(result.message).toContain(`is ${join(dir, ".agents", "specs")}, which is a file`);
      for (const candidate of [".agents/specs", "docs/specs", "specs"]) {
        expect(result.message).toContain(join(dir, candidate));
      }
      expect(result.details?.recovery).toContain("declare specs_dir in .mstarc as a directory");
    });
  });

  test("a candidate that exists as a file is named alongside the resolved path", async () => {
    // see packages/engine/src/kernel/path.ts trackedDirCandidates — the chain is one
    // list; the refusal must not collapse it to the single resolved path.
    await withRepo({ "docs/specs": "not a directory\n" }, async (dir) => {
      const result = await runLintInRepo(dir, { type: "specs" });
      if (result.status !== "refused") throw new Error(`expected a refusal envelope, got ${result.status}`);
      for (const candidate of [".agents/specs", "docs/specs", "specs"]) {
        expect(result.message).toContain(join(dir, candidate));
      }
    });
  });
});

describe("lint --annotations", () => {
  /** see packages/commands/src/families/validation.ts annotate — runLint with a stderr capture (and the real spawn seam the diff/pointer rules need). */
  async function runLintCapture(cwd: string, input: Record<string, unknown>) {
    const stderr: string[] = [];
    const definition = lintDefinition();
    const base = invocation(cwd);
    const envelope = await definition.execute(definition.input.parse({ profile: "mstar", ...input }), {
      ...base,
      effects: { ...base.effects, spawn: realSpawn, writeStderr: (line: string) => stderr.push(line) },
    });
    return { envelope, stderr };
  }

  test("one stderr command per violation, and the default envelope and count lines are unchanged", async () => {
    await withTree({ "scan.ts": "// shortcut: one queue\nconst a = 1;\n" }, async (dir) => {
      const without = await runLintCapture(dir, { target: "scan.ts" });
      const withFlag = await runLintCapture(dir, { target: "scan.ts", annotations: true });
      expect(JSON.stringify(withFlag.envelope)).toBe(JSON.stringify(without.envelope));
      expect(without.stderr).toEqual(["unclassified comments: 0"]);
      // see packages/commands/src/families/validation.ts annotate — `file=` is
      // checkout-relative so the runner can resolve it; the envelope keeps the
      // absolute path, which the equality above already pins.
      expect(withFlag.stderr).toEqual([
        "unclassified comments: 0",
        "::error file=scan.ts,line=1::lint.simplify.no-upgrade-path - shortcut marker at line 1 records no bound - state when to upgrade or where its removal is tracked (comments.md \u00a7 Markers)",
      ]);
    });
  });

  test("a violation with no line omits line= and never invents one", async () => {
    await withTree({ "bad/SKILL.md": "# Body\n" }, async (dir) => {
      const { envelope, stderr } = await runLintCapture(dir, { target: "bad/SKILL.md", annotations: true });
      if (envelope.status !== "refused") throw new Error(`expected a refusal envelope, got ${envelope.status}`);
      expect(stderr).toEqual(["::error file=bad/SKILL.md::lint.frontmatter.missing - no YAML frontmatter block found \u2014 a skill file must open with a `---` fenced frontmatter (mstar-skill-authoring \u00a7 Frontmatter Contract)"]);
    });
  });

  test("%, comma and colon escaping follows the workflow-command grammar", async () => {
    await withRepo({ "docs/esc,a:b.md": "[x](missing%20target.md)\n" }, async (dir) => {
      const { stderr } = await runLintCapture(dir, { target: "docs", type: "markdown", annotations: true });
      expect(stderr).toEqual([
        `::error file=docs/esc%2Ca%3Ab.md,line=1::lint.markdown.link-missing-target - link "missing%2520target.md" is missing-target at line 1`,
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
      const { stderr } = await runLintCapture(dir, { target: "scan.ts", diffBase: "HEAD~1", annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors).toEqual([
        expect.stringContaining("file=scan.ts,line=1::lint.comment.unclassified"),
        expect.stringContaining("file=scan.ts,line=3::lint.comment.pointer-unresolved"),
      ]);
    });
  });

  test("a document tree annotates the OFFENDING document, never the corpus directory", async () => {
    // see packages/commands/src/families/validation.ts lintDocLayer — the specs
    // tree check emits one row per document, so an annotation names the file a
    // reviewer has to open; a row for the corpus directory would point at none.
    await withRepo({
      "docs/specs/README.md": SPECS_README.replace("architecture/store.md", "architecture/store-v2.md"),
      "docs/specs/architecture/store-v2.md": SPEC,
      "docs/specs/architecture/other.md": "# Other\n",
    }, async (dir) => {
      const { envelope, stderr } = await runLintCapture(dir, { target: "docs/specs", type: "specs", annotations: true });
      expect(envelope.status).toBe("refused");
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      // see packages/commands/src/families/validation.ts `treeRows` - no
      // annotation names the corpus directory itself.
      expect(errors.every((line) => !line.startsWith("::error file=docs/specs,") && !line.startsWith("::error file=docs/specs:"))).toBe(true);
      expect(errors.some((line) => line.startsWith("::error file=docs/specs/architecture/store-v2.md:") || line.includes("file=docs/specs/architecture/store-v2.md,"))).toBe(true);
      expect(errors.some((line) => line.includes("docs/specs/architecture/other.md"))).toBe(true);
      // see packages/commands/src/families/validation.ts `annotate` - the
      // envelope keeps its absolute rows, so the two spellings never drift.
      const rows = (envelope.details as { results: { file: string }[] }).results;
      expect(rows.every((row) => row.file.startsWith(join(dir, "docs", "specs")))).toBe(true);
      // see packages/engine/src/domains/lint/markdown-links.ts — whatever a row names, every
      // `file=` must be a FILE under the checkout: no directory, no path that
      // the runner cannot open.
      for (const line of errors) {
        const file = /file=([^,:]+)/.exec(line)?.[1];
        expect(file).toBeDefined();
        expect(file!.startsWith("docs/specs/")).toBe(true);
        expect(statSync(join(dir, file!)).isFile()).toBe(true);
      }
    });
  });

  test("a tracked in-checkout symlink annotates as the document that was linted", async () => {
    // see packages/commands/src/families/validation.ts `annotate` - `file=` is
    // the LINTED document's lexical path, so the alias annotates as the alias,
    // never at the file its link resolves to.
    await withRepo({
      // see packages/commands/src/families/validation.ts `lint` — the wrap rule
      // judges the symlink's readable content, so the violation lands on the
      // alias row and the annotation must name it.
      "docs/real.md": "# Real\n\nA paragraph that runs\nacross two lines.\n",
      "docs/index.md": "[alias](alias.md)\n",
    }, async (dir) => {
      symlinkSync(join(dir, "docs", "real.md"), join(dir, "docs", "alias.md"));
      execFileSync("git", ["add", "-A"], { cwd: dir, stdio: "ignore" });
      const { stderr, envelope } = await runLintCapture(dir, { target: "docs", type: "markdown", wrap: true, annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      // see packages/commands/src/families/validation.ts `annotate` - the alias
      // row annotates as the alias, and no line spells the resolved target.
      expect(errors.some((line) => line.includes("file=docs/alias.md"))).toBe(true);
      expect(errors.every((line) => !line.includes(`file=${join(dir, "docs", "real.md")}`))).toBe(true);
      // see packages/commands/src/families/validation.ts `annotate` - the
      // envelope keeps the LEXICAL spelling of the row that was linted, which is
      // the alias, never the file its link resolves to.
      const data = envelope.status === "ok" ? envelope.data as { results: { file: string }[] } : envelope.details as { results: { file: string }[] };
      const spellings = data.results.map((row) => row.file.replace(/\\/g, "/"));
      expect(spellings.some((file) => file.endsWith("/docs/alias.md"))).toBe(true);
      expect(spellings.some((file) => file.endsWith("/docs/real.md"))).toBe(true);
    });
  });

  test("a row whose subject is not a file reports how many annotations were skipped", async () => {
    // see packages/commands/src/families/validation.ts `annotate` — an ADR bucket
    // failure names a DIRECTORY, so with no borrowed record under it the row has
    // no file to annotate and the run counts the skip instead of dropping it.
    await withRepo({ "docs/adr/implemented/architecture/2026-01-01-base.md": ADR }, async (dir) => {
      mkdirSync(join(dir, "docs/adr/nonsense/architecture"), { recursive: true });
      writeFileSync(join(dir, "docs/adr/nonsense/architecture/2026-01-02-new.md"), ADR);
      const { stderr } = await runLintCapture(dir, { target: join(dir, "docs/adr"), type: "adr", annotations: true });
      expect(stderr.some((line) => /annotations skipped: \d+ \(subject not a file\)/.test(line))).toBe(true);
    });
  });

  test("a checkout reached through a symlink still annotates a root-relative `file=`", async () => {
    // see packages/commands/src/families/validation.ts `annotate` — the rows are
    // built from the LEXICAL cwd while the checkout root probes canonical, so a
    // symlinked checkout leaves a spelling that climbs out; containment holds on
    // the canonical pair, and the fallback emits that relative spelling instead
    // of an absolute path.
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
      const { stderr } = await runLintCapture(alias, { target: PLAN_DIR, type: "plan", annotations: true });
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
      const { envelope, stderr } = await runLintCapture(dir, { target: "docs/specs", type: "specs", annotations: true });
      expect(envelope).toMatchObject({ status: "ok", exitCode: 0 });
      // see packages/commands/src/families/validation.ts `annotate` - the clean
      // tree keeps its one directory row, and a row with no violation writes
      // nothing, so no annotation can name that directory.
      const data = envelope.status === "ok" ? envelope.data as { results: { file: string; violations: unknown[]; markers: string[] }[] } : undefined;
      expect(data?.results).toEqual([{ file: join(dir, "docs", "specs"), violations: [], markers: [] }]);
      expect(stderr.filter((line) => line.startsWith("::error "))).toEqual([]);
    });
  });

  test("an in-checkout document under `..notes` keeps a root-relative `file=`", async () => {
    // see packages/commands/src/families/validation.ts `annotate` - `..notes`
    // is inside the checkout, but its relative spelling begins with `..`, so a
    // prefix test would emit the absolute path a runner cannot resolve.
    await withRepo({ "..notes/index.md": "[gone](absent.md)\n" }, async (dir) => {
      const { stderr } = await runLintCapture(dir, { target: "..notes", type: "markdown", annotations: true });
      const errors = stderr.filter((line) => line.startsWith("::error "));
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.every((line) => line.startsWith("::error file=..notes/index.md"))).toBe(true);
    });
  });
});

describe("roles dispatch run limits", () => {
  // see packages/engine/src/domains/workflow/run-outcome.ts - the projection
  // reports the limit that governs the round, its full facts, and whether the
  // Assignment declares it; it measures nothing.
  async function validateAssignment(dir: string, lines: string[]) {
    const definition = getCommandDefinitions().find(({ id }) => id === "roles.dispatch");
    if (definition === undefined) throw new Error("missing roles.dispatch definition");
    const file = join(dir, "assignment.md");
    writeFileSync(file, lines.join("\n"));
    return definition.execute(definition.input.parse({ assignmentFile: file }), invocation(dir));
  }
  const REVIEW_ASSIGNMENT = [
    "---",
    "execute_as: qc-specialist",
    "delegation: forbidden",
    "task_category: audit",
    "working_branch: feature/foo",
    "budget: 12 file opens / 10 minutes",
    "return_shape: verdict and findings, empty findings when clean",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const IMPLEMENT_ASSIGNMENT = [
    "---",
    "execute_as: fullstack-dev",
    "delegation: forbidden",
    "task_category: logic",
    "working_branch: feature/foo",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const limitsOf = (value: unknown) =>
    ((value as { runLimits: { id: string; declared: boolean; owner: string; purpose: string; measurementSource: string; recovery: string; declaration: { field: string } }[] }).runLimits);

  test("a review Assignment projects the enforced review-seat limit with its recovery", async () => {
    await withTree({}, async (dir) => {
      const result = await validateAssignment(dir, REVIEW_ASSIGNMENT);
      expect(result.status).toBe("ok");
      const limits = limitsOf(result.status === "ok" ? result.data : undefined);
      expect(limits.map(({ id, declared, declaration }) => ({ id, declared, field: declaration.field })))
        .toEqual([{ id: "review-seat-expansion", declared: true, field: "budget" }]);
      expect([limits[0]!.owner, limits[0]!.purpose, limits[0]!.measurementSource, limits[0]!.recovery].every((fact) => fact.trim() !== "")).toBe(true);
    });
  });

  test("a refusal names the exact limit its missing declaration left undeclared", async () => {
    await withTree({}, async (dir) => {
      const result = await validateAssignment(dir, IMPLEMENT_ASSIGNMENT);
      expect(result).toMatchObject({ status: "refused", code: "assignment.field.task-budget-missing" });
      const limits = limitsOf(result.details);
      expect(limits.map(({ id, declared, declaration }) => ({ id, declared, field: declaration.field })))
        .toEqual([{ id: "implement-round-capacity", declared: false, field: "task_budget" }]);
      expect(limits[0]!.recovery).not.toBe("");
    });
  });

  test("a refused widened budget projects its declaration as unusable", async () => {
    await withTree({}, async (dir) => {
      const widened = REVIEW_ASSIGNMENT.map((line) => line === "budget: 12 file opens / 10 minutes" ? "budget: 20 file opens or 20 minutes" : line);
      const result = await validateAssignment(dir, widened);
      // see packages/engine/src/domains/workflow/dispatch.ts (assignmentRunLimits) - the same refusal envelope must not describe a refused cap as usable.
      expect(result).toMatchObject({ status: "refused", code: "assignment.field.budget-widens" });
      const limits = limitsOf(result.details);
      expect(limits.map(({ id, declared, declaration }) => ({ id, declared, field: declaration.field })))
        .toEqual([{ id: "review-seat-expansion", declared: false, field: "budget" }]);
    });
  });
});

describe("roles dispatch delegation authorization", () => {
  async function runDispatch(dir: string, lines: string[], sessionIdentity: string | undefined) {
    const definition = getCommandDefinitions().find(({ id }) => id === "roles.dispatch");
    if (definition === undefined) throw new Error("missing roles.dispatch definition");
    const file = join(dir, "assignment.md");
    writeFileSync(file, lines.join("\n"));
    const previous = process.env.MSTAR_SESSION_IDENTITY;
    if (sessionIdentity === undefined) {
      delete process.env.MSTAR_SESSION_IDENTITY;
    } else {
      process.env.MSTAR_SESSION_IDENTITY = sessionIdentity;
    }
    try {
      return await definition.execute(definition.input.parse({ assignmentFile: file }), invocation(dir));
    } finally {
      if (previous === undefined) {
        delete process.env.MSTAR_SESSION_IDENTITY;
      } else {
        process.env.MSTAR_SESSION_IDENTITY = previous;
      }
    }
  }

  const MGR_ALLOWED = [
    "---",
    "execute_as: mgr",
    "delegation: allowed",
    "task_category: coordination",
    "task_budget: S - single coordination round",
    "working_branch: feature/foo",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const MGR_DEFAULT = MGR_ALLOWED.filter((line) => line !== "delegation: allowed");
  const PM_DEFAULT = MGR_DEFAULT.map((line) => line === "execute_as: mgr" ? "execute_as: pm" : line);
  const LEAF_DEFAULT = [
    "---",
    "execute_as: fullstack-dev",
    "task_category: logic",
    "task_budget: S - one implementer round",
    "working_branch: feature/foo",
    "---",
    "",
    "## Assignment",
    "",
  ];
  const violationCodes = (result: CommandEnvelope): string[] => {
    const violations = result.status === "refused" ? result.details?.violations : undefined;
    if (!Array.isArray(violations)) return [];
    return violations.flatMap((violation) =>
      typeof violation === "object" && violation !== null && "code" in violation && typeof violation.code === "string"
        ? [violation.code]
        : []);
  };

  test("mgr with delegation: allowed requires an orche or pm+orche session identity", async () => {
    await withTree({}, async (dir) => {
      for (const caller of ["orche", "pm+orche", "@ pm + orche"]) {
        const result = await runDispatch(dir, MGR_ALLOWED, caller);
        expect(result.status, caller).toBe("ok");
      }
      const refused = await runDispatch(dir, MGR_ALLOWED, undefined);
      expect(refused).toMatchObject({ status: "refused", code: "assignment.field.delegation" });
      if (refused.status !== "refused") throw new Error("expected refused envelope");
      const violations = (refused.details as { violations: { code: string; fix?: string }[] }).violations;
      const delegationViolation = violations.find((v) => v.code === "assignment.field.delegation");
      expect(delegationViolation?.fix).toContain("MSTAR_SESSION_IDENTITY=orche");
      expect(delegationViolation?.fix).toContain("MSTAR_SESSION_IDENTITY=pm+orche");
      expect(delegationViolation?.fix).not.toContain("leaf roles");
    });
  });

  test("derivedDefaults.delegation matches validateAssignmentFields authorization", async () => {
    await withTree({}, async (dir) => {
      const orcheMgr = await runDispatch(dir, MGR_DEFAULT, "orche");
      expect(orcheMgr.status).toBe("ok");
      expect((orcheMgr.status === "ok" ? orcheMgr.data : undefined)).toMatchObject({ derivedDefaults: { delegation: "allowed" } });

      const pmOrcheMgr = await runDispatch(dir, MGR_DEFAULT, "pm+orche");
      expect(pmOrcheMgr.status).toBe("ok");
      expect((pmOrcheMgr.status === "ok" ? pmOrcheMgr.data : undefined)).toMatchObject({ derivedDefaults: { delegation: "allowed" } });

      const unsetMgr = await runDispatch(dir, MGR_DEFAULT, undefined);
      expect(unsetMgr).toMatchObject({ status: "refused", code: "dispatch.target.mgr-unauthorized" });
      expect(violationCodes(unsetMgr)).toContain("dispatch.target.mgr-unauthorized");

      const orchePm = await runDispatch(dir, PM_DEFAULT, "orche");
      expect(orchePm).toMatchObject({ status: "refused", code: "dispatch.target.invalid" });
      expect(violationCodes(orchePm)).toContain("dispatch.target.invalid");

      const orcheLeaf = await runDispatch(dir, LEAF_DEFAULT, "orche");
      expect(orcheLeaf.status).toBe("ok");
      expect((orcheLeaf.status === "ok" ? orcheLeaf.data : undefined)).toMatchObject({ derivedDefaults: { delegation: "forbidden" } });

      const unsetLeaf = await runDispatch(dir, LEAF_DEFAULT, undefined);
      expect(unsetLeaf.status).toBe("ok");
      expect((unsetLeaf.status === "ok" ? unsetLeaf.data : undefined)).toMatchObject({ derivedDefaults: { delegation: "forbidden" } });
    });
  });
});

describe("validation family navigation", () => {
  test("every validation outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions()
      .filter((definition) => ["roles.dispatch", "worktree.verify", "worktree.qc-alignment", "review.seats", "lint", "roles.validate", "roles.direct", "review.validate-qc-report"].includes(definition.id))
      .map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});
