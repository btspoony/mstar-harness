/** why: omp Gate-1 golden block/pass parity (cross-host hooks contract D1).
 *
 * The GOLDEN map below is the literal record of the PRE-refactor omp gate
 * behavior (captured by running the pre-extraction
 * `src/hooks/pre/mstar-gates.ts` handler over this exact matrix): matrix =
 * 5 tmp-dir harness trees x {status, snapshot} x
 * {valid, invalid-json, oversized, missing}. Enforcement comes
 * from the tree (hard compass / soft compass / soft-by-absence at the
 * outer root of the double tree). The post-refactor gate — Gate 1 core now
 * imported from the engine `gates` module — must produce the identical
 * block/pass decision for every cell.
 *
 * Tree set (each git-inited so the fixed `<main worktree>/.mstar`
 * resolution answers a root):
 * - hard-default: `.mstar/` full markers + hard compass.
 * - soft-default: `.mstar/` full markers + soft compass.
 * - hard-custom: `.mstarc` custom `workflow_dir` + hard
 *   compass; canonical paths are the DECLARED dir name.
 * - retired-legacy: a sparse `.agents/` harness (retired candidate —
 *   classification refuses `harness.root-retired`).
 * - retired-declared: root `.mstarc` `harness_dir` (retired declaration —
 *   resolution refuses `harness.root-retired`).
 *
 * Target files for snapshot are absent in every tree (the write
 * path validates the content string, not the disk); the `missing` variant
 * sends a content-less edit event to the same absent paths (fresh-scaffold
 * silent pass). The status target exists in the marker trees (marker
 * requirement) — its `missing` cell there pins the on-disk edit path.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mstarGates from "../src/hooks/pre/mstar-gates";


// --- fixture docs ---

const VALID_STATUS = JSON.stringify({ version: 2, updated_at: "2026-09-08", workflows: [] });
const VALID_SNAPSHOT = JSON.stringify({
  schema_version: 1,
  id: "wf-g",
  type: "plan",
  status: "running",
  started_at: "2026-09-01",
  updated_at: "2026-09-08",
  plans: [],
});
const INVALID_JSON = "{ not json";
const OVERSIZED = "x".repeat(2 * 1024 * 1024 + 1);

function compass(enforcement: "hard" | "soft"): string {
  return [
    "---",
    "iteration_id: iter-parity",
    "start_date: 2026-09-01",
    "status: active",
    `enforcement: ${enforcement}`,
    "iteration_base_branch: main",
    "target_branch: main",
    "plans:",
    "  - plan-a",
    "---",
    "",
    "# iter-parity Delivery Compass",
    "",
  ].join("\n");
}

function gitInit(root: string): void {
  execFileSync("git", ["init", "-q"], { cwd: root });
}

/** Target parent dirs exist (never the target file): the declared-root
 * fallback's git-probe needs an existing cwd, and canonical paths must
 * classify while the file stays absent (fresh-scaffold cells). */
function mkdirParents(path: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
}

interface Tree {
  id: string;
  root: string;
  status: string;
  snapshot: string;
}

function writeCompass(harness: string, enforcement: "hard" | "soft"): void {
  mkdirSync(join(harness, "iterations", "iter-parity"), { recursive: true });
  writeFileSync(join(harness, "iterations", "iter-parity", "delivery-compass.md"), compass(enforcement));
}

function buildTree(base: string, id: string): { root: string; harness: string } {
  const root = mkdtempSync(join(base, `${id}-`));
  return { root, harness: join(root, ".mstar") };
}

function buildHardDefault(base: string): Tree {
  const { root, harness } = buildTree(base, "hard-default");
  mkdirSync(join(harness, "workflows"), { recursive: true });
  writeFileSync(join(harness, "status.json"), VALID_STATUS);
  writeCompass(harness, "hard");
  gitInit(root);
  const tree: Tree = {
    id: "hard-default",
    root,
    status: join(harness, "status.json"),
    snapshot: join(harness, "workflows", "wf-g", "snapshot.json"),
  };
  mkdirParents(tree.snapshot);
  return tree;
}

function buildSoftDefault(base: string): Tree {
  const { root, harness } = buildTree(base, "soft-default");
  mkdirSync(join(harness, "workflows"), { recursive: true });
  writeFileSync(join(harness, "status.json"), VALID_STATUS);
  writeCompass(harness, "soft");
  gitInit(root);
  const tree: Tree = {
    id: "soft-default",
    root,
    status: join(harness, "status.json"),
    snapshot: join(harness, "workflows", "wf-g", "snapshot.json"),
  };
  mkdirParents(tree.snapshot);
  return tree;
}

function buildHardCustom(base: string): Tree {
  const { root, harness } = buildTree(base, "hard-custom");
  // Custom layout: coordination docs live under the DECLARED dir name,
  // never workflows/.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  mkdirSync(join(harness, "cw-wf"), { recursive: true });
  writeFileSync(join(harness, "status.json"), VALID_STATUS);
  writeFileSync(join(harness, ".mstarc"), "[config]\nworkflow_dir=cw-wf\n");
  writeCompass(harness, "hard");
  gitInit(root);
  const tree: Tree = {
    id: "hard-custom",
    root,
    status: join(harness, "status.json"),
    snapshot: join(harness, "cw-wf", "wf-g", "snapshot.json"),
  };
  mkdirParents(tree.snapshot);
  return tree;
}

function buildRetiredLegacy(base: string): Tree {
  // why: A `.agents/` layout is ignored, never adopted: without `.mstar` there
  // is no harness root, so the gate does not classify these writes at all.
  const root = mkdtempSync(join(base, "retired-legacy-"));
  const harness = join(root, ".agents");
  writeCompass(harness, "hard");
  gitInit(root);
  const tree: Tree = {
    id: "retired-legacy",
    root,
    status: join(harness, "status.json"),
    snapshot: join(harness, "workflows", "wf-g", "snapshot.json"),
  };
  mkdirParents(tree.snapshot);
  return tree;
}

function buildRetiredDeclared(base: string): Tree {
  // why: `.mstarc` `harness_dir` is ignored: the declared `.harness` dir is not
  // a root, so these writes are not classified.
  const root = mkdtempSync(join(base, "retired-declared-"));
  writeFileSync(join(root, ".mstarc"), "[config]\nharness_dir=.harness\n");
  const harness = join(root, ".harness");
  mkdirSync(harness, { recursive: true });
  writeCompass(harness, "hard");
  gitInit(root);
  const tree: Tree = {
    id: "retired-declared",
    root,
    status: join(harness, "status.json"),
    snapshot: join(harness, "workflows", "wf-g", "snapshot.json"),
  };
  mkdirParents(tree.snapshot);
  return tree;
}

// --- the parity run ---

const trees: Tree[] = [];

let savedSessionIdentity: string | undefined;
beforeEach(() => {
  savedSessionIdentity = process.env.MSTAR_SESSION_IDENTITY;
  delete process.env.MSTAR_SESSION_IDENTITY;
});
afterEach(() => {
  if (savedSessionIdentity === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
  else process.env.MSTAR_SESSION_IDENTITY = savedSessionIdentity;
});

beforeAll(() => {
  const base = mkdtempSync(join(tmpdir(), "gate-parity-"));
  trees.push(
    buildHardDefault(base),
    buildSoftDefault(base),
    buildHardCustom(base),
    buildRetiredLegacy(base),
    buildRetiredDeclared(base),
  );
});

afterAll(() => {
  for (const tree of trees) rmSync(tree.root, { recursive: true, force: true });
});

describe("omp Gate-1 coordination write refusal for retired FILE-route inputs", () => {
  test("the missing ACTIVE authority fails closed across coordination-document forms", async () => {
    const warnings: string[] = [];
    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: (m: string) => warnings.push(m), error: () => undefined },
    } as never);
    expect(handler).toBeDefined();

    const actual: Record<string, "block" | "pass"> = {};
    const reasons: Record<string, string> = {};
    for (const tree of trees) {
      const targets: Array<[string, string]> = [
        ["status", tree.status],
        ["snapshot", tree.snapshot],
      ];
      for (const [kind, path] of targets) {
        const variants: Array<[string, string, string | undefined]> = [
          ["valid", "write", kind === "status" ? VALID_STATUS : VALID_SNAPSHOT],
          ["invalid-json", "write", INVALID_JSON],
          ["oversized", "write", OVERSIZED],
          ["missing", "edit", undefined],
        ];
        for (const [variant, toolName, content] of variants) {
          const res = (await handler!({
            toolName,
            input: content === undefined ? { path } : { path, content },
          })) as { block: boolean; reason: string } | undefined;
          actual[`${tree.id}/${kind}/${variant}`] = res === undefined ? "pass" : "block";
          if (res !== undefined) reasons[`${tree.id}/${kind}/${variant}`] = res.reason;
        }
      }
    }

    // Retired-file route subjects (T7a/T21): the old captured pre-refactor
    // block/pass matrix is no longer authoritative. With no ACTIVE store,
    // every coordination-document operation is refused instead of falling
    // through to the retired document validator.
    const mismatches = Object.entries(actual).filter(([key, result]) => {
      const retired = key.startsWith("retired-legacy/") || key.startsWith("retired-declared/");
      return retired ? result !== "pass" : result !== "block";
    });
    expect(Object.keys(actual)).toHaveLength(40);
    expect(mismatches).toEqual([]);

    // why: Retired trees are ignored, not refused — the gate does not classify
    // them at all, so no retired-contract reason is produced.
    for (const key of Object.keys(reasons)) {
      expect(key.startsWith("retired-legacy/") || key.startsWith("retired-declared/")).toBe(false);
    }
  }, 60_000);
});

describe("omp Gate-1 edit post-state synthesis parity", () => {
  test("a corrupting deterministic edit blocks under hard and warns under soft", async () => {
    const corruptingEdit = (path: string) => ({
      toolName: "edit",
      input: { path, old_string: '"workflows":[]', new_string: '"workflows":[' },
    });
    const load = () => {
      const logs: Array<{ level: string; message: string }> = [];
      let handler: ((event: unknown) => Promise<unknown>) | undefined;
      mstarGates({
        on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
          handler = fn;
        },
        logger: {
          warn: (message: string) => logs.push({ level: "warn", message }),
          error: (message: string) => logs.push({ level: "error", message }),
        },
      } as never);
      if (handler === undefined) throw new Error("mstar-gates registered no tool_call handler");
      return { handler, logs };
    };

    const hard = trees.find((tree) => tree.id === "hard-default");
    const soft = trees.find((tree) => tree.id === "soft-default");
    expect(hard).toBeDefined();
    expect(soft).toBeDefined();

    const hardRun = load();
    const blocked = (await hardRun.handler(corruptingEdit(hard!.status))) as
      | { block: boolean; reason: string }
      | undefined;
    expect(blocked?.block).toBe(true);
    expect(blocked?.reason).toContain("status.invalid-json");
    expect(hardRun.logs.some((log) => log.level === "error" && log.message.includes("status.invalid-json"))).toBe(true);

    const softRun = load();
    expect(await softRun.handler(corruptingEdit(soft!.status))).toBeUndefined();
    expect(softRun.logs.some((log) => log.level === "warn" && log.message.includes("status.invalid-json"))).toBe(true);
  });
});

describe("omp gate unexpected errors", () => {
  test("blocks unexpected gate failures and preserves normal pass behavior", async () => {
    let handler: ((event: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: () => undefined, error: () => undefined },
    } as never);
    expect(handler).toBeDefined();

    const failure = new Error("injected gate failure");
    const throwingEvent = {
      toolName: "write",
      get input(): never {
        throw failure;
      },
    };
    expect(await handler!(throwingEvent)).toEqual({
      block: true,
      reason: "Unexpected error in status-write gate: injected gate failure",
    });
    expect(
      await handler!({ toolName: "write", input: { path: "/tmp/ordinary-document.md", content: "ok" } }),
    ).toBeUndefined();
  });
});

describe("omp Gate-1 authority path resolution (issue #442)", () => {
  test("refuses a chained symlink alias landing on the authority database", async () => {
    // Two hops: the outer link points at a link that points at the harness
    // store sidecar. The engine's chained resolver follows the whole chain;
    // the previous one-hop copy stopped at the middle link (a non-authority
    // name) and let the write through.
    const root = mkdtempSync(join(tmpdir(), "omp-gate-chain-"));
    try {
      const harness = join(root, ".mstar");
      mkdirSync(join(harness, "workflows"), { recursive: true });
      writeFileSync(join(harness, "status.json"), VALID_STATUS);
      symlinkSync(join(harness, "store.db-wal"), join(root, "chain-inner"));
      symlinkSync("chain-inner", join(root, "chain-outer"));

      let handler: ((event: unknown) => Promise<unknown>) | undefined;
      mstarGates({
        on: (_event: string, fn: (event: unknown) => Promise<unknown>) => {
          handler = fn;
        },
        logger: { warn: () => undefined, error: () => undefined },
      } as never);
      expect(handler).toBeDefined();

      const res = (await handler!({
        toolName: "write",
        input: { path: join(root, "chain-outer"), content: "unauthorized" },
      })) as { block: boolean; reason: string } | undefined;
      expect(res?.block).toBe(true);
      expect(res?.reason).toContain("store.direct-write-refused");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
/**
 * Fully valid writable Assignment in the front matter field contract.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
const VALID_WRITABLE = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/omp-gate-test
task_budget: S — one focused implementer round
---

## Assignment

Do the thing, evidence-first.
`;

/** The retired body-label format of {@link VALID_WRITABLE} — same fields as
 * `**Label**` body lines (the format front matter replaced).
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
const LEGACY_BODY_LABEL = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/omp-gate-test
**Task budget (implement / ops rounds)**: S — one focused implementer round

Do the thing, evidence-first.
`;

describe("omp Gate-2 — D14/D16 assignment source (pointer parity and legacy refusal)", () => {
  /** A soft-enforcement tree chdir'd for the suite: the root supplies the
   * control harness home the pointer resolver contains against.
   * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
   */
  let root = "";
  let harness = "";
  let previousCwd = "";
  beforeAll(() => {
    const base = mkdtempSync(join(tmpdir(), "omp-gate2-"));
    root = join(base, "gate2");
    mkdirSync(root, { recursive: true });
    harness = join(root, ".mstar");
    mkdirSync(join(harness, "workflows"), { recursive: true });
    writeFileSync(join(harness, "status.json"), VALID_STATUS);
    writeCompass(harness, "soft");
    gitInit(root);
    previousCwd = process.cwd();
    process.chdir(root);
  });
  afterAll(() => {
    process.chdir(previousCwd);
    rmSync(root, { recursive: true, force: true });
  });

  const mainCtx = { agent: { kind: "main", id: "Main", name: "main", depth: 0 } };

  function gate2(): { handler: (event: unknown, ctx?: unknown) => Promise<unknown>; warnings: string[] } {
    const warnings: string[] = [];
    let handler: ((event: unknown, ctx?: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown, ctx?: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: (m: string) => warnings.push(m), error: () => undefined },
    } as never);
    if (handler === undefined) throw new Error("handler was not registered");
    return { handler: (event: unknown, ctx: unknown = mainCtx) => handler!(event, ctx), warnings };
  }

  function dispatchEvent(task: string): unknown {
    return {
      toolName: "task",
      input: { name: "impl", agent: "fullstack-dev", task },
    };
  }

  test("a pointer under an accepted assignment home passes exactly like the inline form", async () => {
    const inline = gate2();
    expect(await inline.handler(dispatchEvent(VALID_WRITABLE))).toBeUndefined();

    mkdirSync(join(harness, "assignments"), { recursive: true });
    const file = join(harness, "assignments", "pointer-target.md");
    writeFileSync(file, VALID_WRITABLE);
    const pointer = gate2();
    expect(await pointer.handler(dispatchEvent(`Assignment file: ${file}`))).toBeUndefined();
  });

  test("a pointer to a violating assignment blocks exactly like the inline form under hard enforcement", async () => {
    const violating = `---
enforcement: hard
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: XS — one implementer round
---

## Assignment

No branch form here.
`;
    const inline = gate2();
    const inlineResult = (await inline.handler(dispatchEvent(violating))) as { block: boolean; reason: string } | undefined;
    expect(inlineResult?.block).toBe(true);
    expect(inlineResult?.reason).toContain("assignment.field.branch-missing");

    mkdirSync(join(harness, "assignments"), { recursive: true });
    const file = join(harness, "assignments", "hard-pointer-target.md");
    writeFileSync(file, violating);
    const pointer = gate2();
    const pointerResult = (await pointer.handler(dispatchEvent(`Assignment file: ${file}`))) as { block: boolean; reason: string } | undefined;
    expect(pointerResult?.block).toBe(true);
    expect(pointerResult?.reason).toContain("assignment.field.branch-missing");
  });

  test("an out-of-home pointer blocks fail-closed even under SOFT enforcement — tool body not reached", async () => {
    const gate = gate2();
    const outside = join(root, "outside-assignment.md");
    writeFileSync(outside, VALID_WRITABLE);
    const result = (await gate.handler(dispatchEvent(`Assignment file: ${outside}`))) as { block: boolean; reason: string } | undefined;
 // Critical source-resolution refusal: hard independent of document/repo
 // enforcement — the hook blocks even on the soft compass.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    expect(result?.block).toBe(true);
    expect(result?.reason).toContain("dispatch.assignment.path");
  });

  test("a null control harness root blocks fail-closed — tool body not reached", async () => {
 // A bare non-git directory: no checkout, no `.mstar` — the resolver cannot
 // answer a root, so the pointer can never be containment-checked.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const bare = mkdtempSync(join(tmpdir(), "omp-null-root-"));
    writeFileSync(join(bare, "a.md"), VALID_WRITABLE);
    process.chdir(bare);
    try {
      const gate = gate2();
      const result = (await gate.handler(dispatchEvent(`Assignment file: ${join(bare, "a.md")}`))) as { block: boolean; reason: string } | undefined;
      expect(result?.block).toBe(true);
      expect(result?.reason).toContain("dispatch.assignment.path");
    } finally {
      process.chdir(root);
      rmSync(bare, { recursive: true, force: true });
    }
  });

  test("an empty pointed file is reported as an invalid Assignment, not a silent prompt", async () => {
    mkdirSync(join(harness, "assignments"), { recursive: true });
    const file = join(harness, "assignments", "empty-target.md");
    writeFileSync(file, "");
    const gate = gate2();
    // Soft tree: no block, but the pointer named an Assignment, so the empty
    // file is that Assignment's shape violation — never a silent pass.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    expect(await gate.handler(dispatchEvent(`Assignment file: ${file}`))).toBeUndefined();
    expect(gate.warnings.join("\n")).toContain("dispatch.assignment.shape");
  });

  test("a pointed document that declares hard enforcement blocks like the inline form", async () => {
    // Missing every declaration but `execute_as`: the same front matter in
    // either form must produce the same refusal code.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const unshapedHard = "---\nenforcement: hard\nexecute_as: fullstack-dev\n---\n\nMissing the rest.\n";
    const inline = gate2();
    const inlineResult = (await inline.handler(dispatchEvent(unshapedHard))) as { block: boolean; reason: string } | undefined;
    expect(inlineResult?.block).toBe(true);
    expect(inlineResult?.reason).toContain("assignment.field.task-category");

    mkdirSync(join(harness, "assignments"), { recursive: true });
    const file = join(harness, "assignments", "hard-parity.md");
    writeFileSync(file, unshapedHard);
    const pointer = gate2();
    const pointerResult = (await pointer.handler(dispatchEvent(`Assignment file: ${file}`))) as { block: boolean; reason: string } | undefined;
    expect(pointerResult?.block).toBe(true);
    expect(pointerResult?.reason).toContain("assignment.field.task-category");
  });

  test("a body-label prompt is vetoed in the soft tree with both recoveries (the refusal is terminal)", async () => {
    const gate = gate2();
    // Soft compass: no repo hard flag, no document enforcement — yet the
    // retired format has no verified declaration, so the dispatch is blocked.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const result = (await gate.handler(dispatchEvent(LEGACY_BODY_LABEL))) as { block: boolean; reason: string } | undefined;
    expect(result?.block).toBe(true);
    expect(result?.reason).toContain("dispatch.assignment.legacy-format");
    expect(result?.reason).toContain("front-matter document");
    expect(result?.reason).toContain("Assignment file:");
    expect(result?.reason).not.toContain("document.frontmatter.absent");
  });

  test("the legacy refusal blocks under the document-own hard enforcement tree", async () => {
    // Hard compass in the chdir'd tree: the same legacy document must block.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    writeCompass(harness, "hard");
    try {
      const gate = gate2();
      const result = (await gate.handler(dispatchEvent(LEGACY_BODY_LABEL))) as { block: boolean; reason: string } | undefined;
      expect(result?.block).toBe(true);
      expect(result?.reason).toContain("dispatch.assignment.legacy-format");
    } finally {
      writeCompass(harness, "soft");
    }
  });
});

describe("omp Gate-2 — target-role parity, subagent anti-recursion, and ctx.cwd", () => {
  let root = "";
  let harness = "";
  let previousCwd = "";
  beforeAll(() => {
    const base = mkdtempSync(join(tmpdir(), "omp-gate2-parity-"));
    root = join(base, "repo");
    mkdirSync(root, { recursive: true });
    harness = join(root, ".mstar");
    mkdirSync(join(harness, "assignments"), { recursive: true });
    writeFileSync(join(harness, "status.json"), VALID_STATUS);
    writeCompass(harness, "soft");
    gitInit(root);
    previousCwd = process.cwd();
    process.chdir(root);
  });
  afterAll(() => {
    process.chdir(previousCwd);
    rmSync(join(root, ".."), { recursive: true, force: true });
  });

  function gate2(): { handler: (event: unknown, ctx?: unknown) => Promise<unknown>; warnings: string[] } {
    const warnings: string[] = [];
    let handler: ((event: unknown, ctx?: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown, ctx?: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: (m: string) => warnings.push(m), error: () => undefined },
    } as never);
    if (handler === undefined) throw new Error("handler was not registered");
    return { handler, warnings };
  }

  test("refuses normalized target-role mismatch even under soft enforcement", async () => {
    const gate = gate2();
    const mismatch = (await gate.handler({
      toolName: "task",
      input: { name: "impl", agent: "@QC-Specialist", task: VALID_WRITABLE },
    })) as { block: boolean; reason: string } | undefined;
    expect(mismatch?.block).toBe(true);
    expect(mismatch?.reason).toContain("dispatch.target-role-mismatch");
    expect(mismatch?.reason).toContain("@QC-Specialist");
    expect(mismatch?.reason).toContain("fullstack-dev");
  });

  test("admits matching normalized target role and execute_as", async () => {
    const gate = gate2();
    const mainCtx = { cwd: root, agent: { kind: "main", id: "Main", name: "main", depth: 0 } };
    expect(
      await gate.handler(
        {
          toolName: "task",
          input: { name: "impl", agent: "@fullstack-dev", task: VALID_WRITABLE },
        },
        mainCtx,
      ),
    ).toBeUndefined();

    const annotatedRole = VALID_WRITABLE.replace(
      "execute_as: fullstack-dev",
      "execute_as: @Fullstack-Dev (track T2)",
    );
    expect(
      await gate.handler(
        {
          toolName: "task",
          input: { name: "impl", agent: "fullstack-dev", task: annotatedRole },
        },
        mainCtx,
      ),
    ).toBeUndefined();
  });

  test("refuses subagent self-recursion and definitionless subagent clones via ctx.agent", async () => {
    const hardWritable = VALID_WRITABLE.replace("---\n", "---\nenforcement: hard\n");
    const gate = gate2();

    const selfRecurse = (await gate.handler(
      {
        toolName: "task",
        input: { name: "impl", agent: "fullstack-dev", task: hardWritable },
      },
      {
        cwd: root,
        agent: { kind: "sub", id: "0-fullstack-dev", name: "fullstack-dev", depth: 1, parentId: "Main" },
      },
    )) as { block: boolean; reason: string } | undefined;
    expect(selfRecurse?.block).toBe(true);
    expect(selfRecurse?.reason).toContain("dispatch.anti-recursion.zero-delegation");

    const cloneRecurse = (await gate.handler(
      {
        toolName: "task",
        input: { name: "impl", agent: "fullstack-dev", task: hardWritable },
      },
      {
        cwd: root,
        agent: { kind: "sub", id: "0-clone", name: "sub", depth: 0, parentId: "Main" },
      },
    )) as { block: boolean; reason: string } | undefined;
    expect(cloneRecurse?.block).toBe(true);
    expect(cloneRecurse?.reason).toContain("dispatch.anti-recursion.empty-binding");
  });

  test("forwards ctx.cwd to resolveHarnessDir instead of relying on process.cwd()", async () => {
    const bare = mkdtempSync(join(tmpdir(), "omp-gate2-bare-"));
    const file = join(harness, "assignments", "cwd-pointer.md");
    writeFileSync(file, VALID_WRITABLE);
    process.chdir(bare);
    try {
      const gate = gate2();
      expect(
        await gate.handler(
          {
            toolName: "task",
            input: { name: "impl", agent: "fullstack-dev", task: `Assignment file: ${file}` },
          },
          {
            cwd: root,
            agent: { kind: "main", id: "Main", name: "main", depth: 0 },
          },
        ),
      ).toBeUndefined();
    } finally {
      process.chdir(root);
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe("omp Gate-2 — dispatch-matrix parity", () => {
  let root = "";
  let harness = "";
  let previousCwd = "";
  beforeAll(() => {
    const base = mkdtempSync(join(tmpdir(), "omp-gate2-matrix-"));
    root = join(base, "repo");
    mkdirSync(root, { recursive: true });
    harness = join(root, ".mstar");
    mkdirSync(join(harness, "assignments"), { recursive: true });
    writeFileSync(join(harness, "status.json"), VALID_STATUS);
    writeCompass(harness, "soft");
    gitInit(root);
    previousCwd = process.cwd();
    process.chdir(root);
  });
  afterAll(() => {
    process.chdir(previousCwd);
    rmSync(join(root, ".."), { recursive: true, force: true });
  });

  const makeAssignment = (executeAs: string, extra = "", withBranch = true): string => [
    "---",
    `execute_as: ${executeAs}`,
    "delegation: forbidden",
    "task_category: logic",
    ...(withBranch ? ["working_branch: feature/omp-matrix-test"] : []),
    "task_budget: S — one focused round",
    ...(extra ? [extra] : []),
    "---",
    "",
    "## Assignment",
    "",
    "Execute the task.",
  ].join("\n");

  const withEnv = async (value: string | undefined, fn: () => Promise<void>) => {
    const prev = process.env.MSTAR_SESSION_IDENTITY;
    if (value === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
    else process.env.MSTAR_SESSION_IDENTITY = value;
    try {
      await fn();
    } finally {
      if (prev === undefined) delete process.env.MSTAR_SESSION_IDENTITY;
      else process.env.MSTAR_SESSION_IDENTITY = prev;
    }
  };

  function gate2(): { handler: (event: unknown, ctx?: unknown) => Promise<unknown>; warnings: string[] } {
    const warnings: string[] = [];
    let handler: ((event: unknown, ctx?: unknown) => Promise<unknown>) | undefined;
    mstarGates({
      on: (_event: string, fn: (event: unknown, ctx?: unknown) => Promise<unknown>) => {
        handler = fn;
      },
      logger: { warn: (m: string) => warnings.push(m), error: () => undefined },
    } as never);
    if (handler === undefined) throw new Error("handler was not registered");
    return { handler, warnings };
  }

  test("admits allowed DISPATCH_MATRIX pairs including main default and pm+orche", async () => {
    const cases: Array<[string, string | undefined, string, string]> = [
      ["orche", undefined, "mgr", makeAssignment("mgr")],
      ["pm+orche", undefined, "mgr", makeAssignment("mgr")],
      ["pm", undefined, "verifier", makeAssignment("verifier", "", false)],
      ["pm", undefined, "fullstack-dev", makeAssignment("fullstack-dev")],
      ["mgr", undefined, "verifier", makeAssignment("verifier", "", false)],
      ["main", undefined, "fullstack-dev", makeAssignment("fullstack-dev")],
      ["main", "pm+orche", "mgr", makeAssignment("mgr")],
    ];
    for (const [agentName, env, target, task] of cases) {
      await withEnv(env, async () => {
        const gate = gate2();
        const result = await gate.handler(
          { toolName: "task", input: { name: "t", agent: target, task } },
          { cwd: root, agent: { kind: "main", id: "Main", name: agentName, depth: 0 } },
        );
        expect(result).toBeUndefined();
      });
    }
  });

  test("terminally refuses leaf, drt, and empty callers on plain non-Assignment prompts in soft and hard modes", async () => {
    const cases: Array<[{ kind: "main" | "sub"; name: string }, string | undefined, string]> = [
      [{ kind: "sub", name: "fullstack-dev" }, undefined, "dispatch.anti-recursion.zero-delegation"],
      [{ kind: "sub", name: "verifier" }, undefined, "dispatch.anti-recursion.zero-delegation"],
      [{ kind: "main", name: "drt" }, undefined, "dispatch.anti-recursion.zero-delegation"],
      [{ kind: "main", name: "main" }, "drt", "dispatch.anti-recursion.zero-delegation"],
      [{ kind: "sub", name: "sub" }, undefined, "dispatch.anti-recursion.empty-binding"],
    ];
    for (const [agent, env, expectedCode] of cases) {
      await withEnv(env, async () => {
        for (const mode of ["soft", "hard"] as const) {
          writeCompass(harness, mode);
          try {
            const gate = gate2();
            const result = (await gate.handler(
              { toolName: "task", input: { name: "t", agent: "verifier", task: "just search src/" } },
              { cwd: root, agent: { ...agent, id: "a", depth: agent.kind === "sub" ? 1 : 0 } },
            )) as { block: boolean; reason: string } | undefined;
            expect(result?.block).toBe(true);
            expect(result?.reason).toContain(expectedCode);
          } finally {
            writeCompass(harness, "soft");
          }
        }
      });
    }
  });

  test("terminally refuses disallowed subagent identities and missing ctx with empty-binding even when MSTAR_SESSION_IDENTITY=pm+orche", async () => {
    const blockedSubNames = [
      "build",
      "plan",
      "main",
      "orchestrator",
      "pm",
      "orche",
      "pm+orche",
      "pm + orche",
      "sub",
      "",
      "   ",
    ];
    await withEnv("pm+orche", async () => {
      for (const mode of ["soft", "hard"] as const) {
        writeCompass(harness, mode);
        try {
          for (const name of blockedSubNames) {
            const gate = gate2();
            const result = (await gate.handler(
              { toolName: "task", input: { name: "t", agent: "mgr", task: makeAssignment("mgr") } },
              { cwd: root, agent: { kind: "sub", id: "sub-1", name, depth: 1, parentId: "Main" } },
            )) as { block: boolean; reason: string } | undefined;
            expect(result?.block).toBe(true);
            expect(result?.reason).toContain("dispatch.anti-recursion.empty-binding");
          }

          for (const ctx of [
            undefined,
            { cwd: root },
            { cwd: root, agent: { kind: "unknown", id: "x", name: "pm+orche", depth: 0 } },
          ]) {
            const gate = gate2();
            const result = (await gate.handler(
              { toolName: "task", input: { name: "t", agent: "mgr", task: makeAssignment("mgr") } },
              ctx,
            )) as { block: boolean; reason: string } | undefined;
            expect(result?.block).toBe(true);
            expect(result?.reason).toContain("dispatch.anti-recursion.empty-binding");
          }
        } finally {
          writeCompass(harness, "soft");
        }
      }
    });
  });

  test("terminally refuses disallowed targets and unauthorized pm -> mgr in both soft and hard modes", async () => {
    const cases: Array<[string, string]> = [
      ["orche", "pm"],
      ["pm", "orche"],
      ["pm", "pm-iteration"],
      ["pm", "drt"],
      ["pm", "explore"],
      ["pm", "scout"],
      ["pm", "unknown"],
    ];
    for (const mode of ["soft", "hard"] as const) {
      writeCompass(harness, mode);
      try {
        for (const [caller, target] of cases) {
          const gate = gate2();
          const result = (await gate.handler(
            { toolName: "task", input: { name: "t", agent: target, task: makeAssignment(target) } },
            { cwd: root, agent: { kind: "main", id: "Main", name: caller, depth: 0 } },
          )) as { block: boolean; reason: string } | undefined;
          expect(result?.block).toBe(true);
          expect(result?.reason).toContain("dispatch.target.invalid");
        }
        const gate = gate2();
        const pmToMgr = (await gate.handler(
          { toolName: "task", input: { name: "t", agent: "mgr", task: makeAssignment("mgr") } },
          { cwd: root, agent: { kind: "main", id: "Main", name: "pm", depth: 0 } },
        )) as { block: boolean; reason: string } | undefined;
        expect(pmToMgr?.block).toBe(true);
        expect(pmToMgr?.reason).toContain("dispatch.target.mgr-unauthorized");
        expect(pmToMgr?.reason).toContain("pm+orche");
        expect(pmToMgr?.reason).toContain("orche");
      } finally {
        writeCompass(harness, "soft");
      }
    }
  });

  test("unknown caller warns non-terminally in soft mode and blocks in hard mode", async () => {
    const soft = gate2();
    expect(
      await soft.handler(
        { toolName: "task", input: { name: "t", agent: "fullstack-dev", task: makeAssignment("fullstack-dev") } },
        { cwd: root, agent: { kind: "main", id: "Main", name: "rogue-caller", depth: 0 } },
      ),
    ).toBeUndefined();
    expect(soft.warnings.join("\n")).toContain("dispatch.caller.unknown");
    expect(soft.warnings.join("\n")).toContain("fix:");

    writeCompass(harness, "hard");
    try {
      const hard = gate2();
      const blocked = (await hard.handler(
        { toolName: "task", input: { name: "t", agent: "fullstack-dev", task: makeAssignment("fullstack-dev") } },
        { cwd: root, agent: { kind: "main", id: "Main", name: "rogue-caller", depth: 0 } },
      )) as { block: boolean; reason: string } | undefined;
      expect(blocked?.block).toBe(true);
      expect(blocked?.reason).toContain("dispatch.caller.unknown");
      expect(blocked?.reason).toContain("fix:");
    } finally {
      writeCompass(harness, "soft");
    }
  });

  test("main (pm) -> mgr plain prompt is terminally refused even in soft mode", async () => {
    await withEnv(undefined, async () => {
      const soft = gate2();
      const blocked = (await soft.handler(
        { toolName: "task", input: { name: "t", agent: "mgr", task: "just search src/" } },
        { cwd: root, agent: { kind: "main", id: "Main", name: "main", depth: 0 } },
      )) as { block: boolean; reason: string } | undefined;
      expect(blocked?.block).toBe(true);
      expect(blocked?.reason).toContain("dispatch.target.mgr-unauthorized");
    });
  });

  test("unknown caller on plain prompt is refused under repo-level hard enforcement", async () => {
    writeCompass(harness, "hard");
    try {
      const hard = gate2();
      const blocked = (await hard.handler(
        { toolName: "task", input: { name: "t", agent: "fullstack-dev", task: "just search src/" } },
        { cwd: root, agent: { kind: "main", id: "Main", name: "unknown-agent", depth: 0 } },
      )) as { block: boolean; reason: string } | undefined;
      expect(blocked?.block).toBe(true);
      expect(blocked?.reason).toContain("dispatch.caller.unknown");
    } finally {
      writeCompass(harness, "soft");
    }
  });
});

