import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getCommandDefinitions } from "@mstar-harness/commands";

/**
 * The staged cutover gate for the object-first command surface.
 * see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md
 *
 * A superseded id stays published until its successor head is merged, and must leave
 * every discovery surface in the same cutover. The gate spelling is the published CLI
 * path, so this test never guesses a successor's catalogue id.
 */
type Slice = Readonly<{
  name: string;
  gate: string;
  retired: readonly string[];
}>;

const SLICES: readonly Slice[] = [
  {
    name: "plan-workflow",
    gate: "plan run",
    retired: [
      "status.workflow-close",
      "plan.show",
      "plan.complete",
      "plan.bind",
      "session.recover",
      "workflow.register",
      "workflow.reopen",
      "workflow.adopt-terminal",
      "workflow.lifecycle",
      "workflow.discard",
      "workflow-note.coverage",
    ],
  },
  {
    name: "iteration-session-worktree",
    gate: "iteration run",
    retired: [
      "iteration.register",
      "iteration.gate",
      "iteration.push-cadence",
      "workflow.phase",
      "workflow.delivery-worktree",
      "workflow.checkout",
    ],
  },
  {
    name: "review-mcp",
    gate: "review prepare",
    retired: [
      "pr-review.worktree-setup",
      "pr-review.size",
      "pr-review.seat-prompt",
      "pr-review.budget",
      "pr-review.tally",
      "pr-review.report-path",
      "pr-review.validate-report",
      "pr-review.post",
    ],
  },
  {
    name: "scaffolds-audit",
    gate: "harness init",
    retired: [
      "harness.scaffold",
      "path.resolve",
      "path.check",
      "audit.scaffold",
      "audit.secret-scan",
      "audit.supply-chain",
      "worktree.check",
    ],
  },
];

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");
const CODE_ROOTS = [
  "packages/commands/src",
  "packages/cli/src",
  "packages/dsh/src",
  "packages/omp/src",
  "packages/opencode/src",
  "packages/opencode-v2/src",
  "packages/codex/src",
  "commands",
  "hooks",
  "skills",
  "agents",
  "codex",
  "rules",
] as const;
const ENGINE_ROOT = "packages/engine/src";
const SKIP_DIRS: Readonly<Record<string, true>> = {
  node_modules: true,
  dist: true,
  test: true,
  tests: true,
  __fixtures__: true,
  coverage: true,
  "harness-skills": true,
  "harness-commands": true,
  "harness-agents": true,
};
const SKIP_FILE = /(\.test\.|\.spec\.|^CHANGELOG|\.lock$|\.(png|jpe?g|gif|svg|webp|ico|woff2?|pdf)$)/;

/** see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md -- package READMEs are prose, not discovery surfaces. */
function sourceFiles(root: string, includeMarkdown: boolean): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS[entry.name] !== true && !entry.name.startsWith(".")) walk(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isFile() || SKIP_FILE.test(entry.name)) continue;
      if (!includeMarkdown && entry.name.endsWith(".md")) continue;
      files.push(path.join(dir, entry.name));
    }
  };
  walk(path.join(REPO_ROOT, root));
  return files;
}

function surfaceFiles(): { file: string; recoveryOnly: boolean }[] {
  const files: { file: string; recoveryOnly: boolean }[] = [];
  for (const root of CODE_ROOTS) {
    if (!existsSync(path.join(REPO_ROOT, root))) continue;
    const includeMarkdown = /^(skills|commands|agents|codex|rules)$/.test(root);
    for (const file of sourceFiles(root, includeMarkdown)) files.push({ file, recoveryOnly: false });
  }
  if (existsSync(path.join(REPO_ROOT, ENGINE_ROOT))) {
    for (const file of sourceFiles(ENGINE_ROOT, false)) files.push({ file, recoveryOnly: true });
  }
  return files;
}

function boundary(id: string): RegExp {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w.-])${escaped}(?![\\w.-])`);
}

type Offender = Readonly<{ file: string; line: number; text: string }>;

function offendersFor(ids: readonly string[]): Map<string, Offender[]> {
  const findings = new Map<string, Offender[]>();
  const patterns = ids.map((id) => ({ id, dotted: boundary(id), spaced: boundary(id.replace(".", " ")) }));
  for (const { file, recoveryOnly } of surfaceFiles()) {
    let lines: string[];
    try {
      lines = readFileSync(file, "utf8").split("\n");
    } catch {
      continue;
    }
    for (const { id, dotted, spaced } of patterns) {
      const matches: Offender[] = [];
      for (const [index, line] of lines.entries()) {
        if (!dotted.test(line) && !spaced.test(line)) continue;
        // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md -- engine internals keep operation names; only emitted recovery counts.
        if (recoveryOnly && !line.includes("mstar")) continue;
        matches.push({ file: path.relative(REPO_ROOT, file), line: index + 1, text: line.trim().slice(0, 200) });
      }
      if (matches.length > 0) findings.set(id, [...(findings.get(id) ?? []), ...matches]);
    }
  }
  return findings;
}

const definitions = getCommandDefinitions();
const publishedIds = new Set(definitions.map((definition) => definition.id));
const publishedCliPaths = new Set(definitions.map((definition) => definition.cli.path.join(" ")));

for (const slice of SLICES) {
  describe(`object-first cutover: ${slice.name}`, () => {
    if (!publishedCliPaths.has(slice.gate)) {
      for (const id of slice.retired) {
        test(`${id} stays published until \`${slice.gate}\``, () => {
          expect(publishedIds.has(id)).toBe(true);
        });
      }
      return;
    }
    const findings = offendersFor(slice.retired);
    for (const id of slice.retired) {
      test(`${id} is gone from the catalogue and every shipped surface`, () => {
        expect(publishedIds.has(id)).toBe(false);
        expect(findings.get(id) ?? []).toEqual([]);
      });
    }
  });
}

/**
 * Cutover-gated ids stay published until this plan proves its own condition; a predecessor
 * merge never removes them.
 * see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md
 */
describe("object-first cutover: cutover-gated retirements", () => {
  test("status.validate stays published until the token-free proof", () => {
    expect(publishedIds.has("status.validate")).toBe(true);
  });
  test("status.findings-cleanup stays until plan status and plan done consume its checks", () => {
    expect(publishedIds.has("status.findings-cleanup")).toBe(true);
  });
});
