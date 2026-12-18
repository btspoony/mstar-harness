import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getCommandDefinitions } from "@mstar-harness/commands";

/**
 * The integrated cutover gate for the object-first command surface.
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
 *
 * A merged-head slice publishes its successor entries; its superseded ids must then
 * be absent from the catalogue and every shipped discovery surface. The cutover-owned
 * removals need no gate. The two cutover-gated ids stay published until their own
 * proof lands.
 */
const MERGED_HEAD_SLICES: readonly (readonly string[])[] = [
  [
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
  [
    "iteration.register",
    "iteration.gate",
    "iteration.push-cadence",
    "workflow.phase",
    "workflow.delivery-worktree",
    "workflow.checkout",
  ],
  [
    "pr-review.worktree-setup",
    "pr-review.size",
    "pr-review.seat-prompt",
    "pr-review.budget",
    "pr-review.tally",
    "pr-review.report-path",
    "pr-review.validate-report",
    "pr-review.post",
  ],
  [
    "harness.scaffold",
    "path.resolve",
    "path.check",
    "audit.scaffold",
    "audit.secret-scan",
    "audit.supply-chain",
    "worktree.check",
  ],
];

const CUTOVER_RETIRED = [
  "workflow.execution-policy",
  "status.archive-residuals",
  "status.backlog-register",
  "status.backlog-close",
  "pr-review.worktree-cleanup",
];

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");
const CODE_ROOTS = [
  "packages/commands/src",
  "packages/cli/src",
  "packages/dsh/src",
  "packages/omp/src",
  "packages/opencode-v2/src",
  "commands",
  "hooks",
  "skills",
  "agents",
  "codex",
  "rules",
] as const;
const ENGINE_ROOT = "packages/engine/src";
const MARKDOWN_ROOTS: Readonly<Record<string, true>> = { skills: true, commands: true, agents: true, codex: true, rules: true };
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
const INTERNAL_CODE = /(id [!=]== "|case ")/;

/** see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md -- package READMEs are prose, not discovery surfaces. */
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

function surfaceFiles(): { file: string; root: string; recoveryOnly: boolean }[] {
  const files: { file: string; root: string; recoveryOnly: boolean }[] = [];
  for (const root of CODE_ROOTS) {
    if (!existsSync(path.join(REPO_ROOT, root))) continue;
    for (const file of sourceFiles(root, MARKDOWN_ROOTS[root] === true)) files.push({ file, root, recoveryOnly: false });
  }
  if (existsSync(path.join(REPO_ROOT, ENGINE_ROOT))) {
    for (const file of sourceFiles(ENGINE_ROOT, false)) files.push({ file, root: ENGINE_ROOT, recoveryOnly: true });
  }
  return files;
}

/** True when the line names the retirement itself ("the removed `iteration gate`"),
 * which documents an absence rather than a shipped spelling.
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md */
function documentsRetirement(line: string, spelling: string): boolean {
  const escaped = spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("\\b(?:removed|retired|superseded)\\s+`?" + escaped + "`?", "i").test(line);
}

function boundary(id: string): RegExp {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w.-])${escaped}(?![\\w.(-])`);
}

type Offender = Readonly<{ file: string; line: number; text: string }>;

function offendersFor(ids: readonly string[]): Map<string, Offender[]> {
  const findings = new Map<string, Offender[]>();
  const patterns = ids.map((id) => {
    const spelling = id.replace(".", " ");
    const escaped = spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return {
      id,
      spelling,
      dotted: boundary(id),
      spaced: boundary(spelling),
      command: new RegExp(`(mstar ${escaped})|(\`[^\`]*${escaped}[^\`]*\`)`),
    };
  });
  for (const { file, root, recoveryOnly } of surfaceFiles()) {
    const markdown = MARKDOWN_ROOTS[root.split("/")[0] ?? ""] === true;
    let lines: string[];
    try {
      lines = readFileSync(file, "utf8").split("\n");
    } catch {
      continue;
    }
    for (const { id, spelling, dotted, spaced, command } of patterns) {
      const matches: Offender[] = [];
      for (const [index, line] of lines.entries()) {
        const normalized = line.replace(/"\s*,\s*"/g, " ").replace(/\s+/g, " ");
        const dottedHit = dotted.test(line) || dotted.test(normalized);
        const spacedHit = spaced.test(line) || spaced.test(normalized);
        if (!dottedHit && !spacedHit) continue;
        // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md -- concept prose ("workflow lifecycle") is not a command spelling.
        if (!dottedHit && markdown && !command.test(line) && !command.test(normalized)) continue;
        // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md -- a doc naming the retirement states an absence; every other spelling still counts.
        if (markdown && documentsRetirement(line, spelling)) continue;
        if (!markdown) {
          const trimmed = line.trim();
          if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
          if (INTERNAL_CODE.test(line)) continue;
        }
        // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md -- engine internals keep operation names; only emitted recovery counts.
        if (recoveryOnly && !line.includes("mstar") && !normalized.includes("mstar")) continue;
        matches.push({ file: path.relative(REPO_ROOT, file), line: index + 1, text: line.trim().slice(0, 200) });
      }
      if (matches.length === 0 && !markdown) {
        const joined = lines.join(" ").replace(/"\s*,\s*"/g, " ").replace(/\s+/g, " ");
        const escapedSpelling = id.replace(".", " ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp(`mstar ${escapedSpelling}(?![\\w.(-])`).test(joined)) {
          matches.push({ file: path.relative(REPO_ROOT, file), line: 0, text: "joined argv across lines" });
        }
      }
      if (matches.length > 0) findings.set(id, [...(findings.get(id) ?? []), ...matches]);
    }
  }
  return findings;
}

function migrateOffenders(): Offender[] {
  const findings: Offender[] = [];
  const patterns = [/mstar migrate(?![-.\w])/];
  for (const { file, root, recoveryOnly } of surfaceFiles()) {
    if (recoveryOnly) continue;
    const markdown = MARKDOWN_ROOTS[root.split("/")[0] ?? ""] === true;
    let lines: string[];
    try {
      lines = readFileSync(file, "utf8").split("\n");
    } catch {
      continue;
    }
    for (const [index, line] of lines.entries()) {
      if (!patterns.some((pattern) => pattern.test(line))) continue;
      if (!markdown && line.trim().startsWith("//")) continue;
      findings.push({ file: path.relative(REPO_ROOT, file), line: index + 1, text: line.trim().slice(0, 200) });
    }
  }
  return findings;
}

const definitions = getCommandDefinitions();
const publishedIds = new Set(definitions.map((definition) => definition.id));
const retired = [...MERGED_HEAD_SLICES.flat(), ...CUTOVER_RETIRED];

describe("object-first cutover: superseded ids", () => {
  const findings = offendersFor(retired);
  for (const id of retired) {
    test(`${id} is gone from the catalogue and every shipped surface`, () => {
      expect(publishedIds.has(id)).toBe(false);
      expect(findings.get(id) ?? []).toEqual([]);
    });
  }
});

describe("object-first cutover: migrate stub", () => {
  test("the bare migrate verb is no longer published or recommended", () => {
    expect(publishedIds.has("migrate")).toBe(false);
    expect(migrateOffenders()).toEqual([]);
  });
});

describe("object-first cutover: cutover-gated ids", () => {
  test("status.validate stays published without CAS tokens", () => {
    expect(publishedIds.has("status.validate")).toBe(true);
  });
  test("folded and retired ids are absent from the catalogue", () => {
    for (const id of [
      "status.findings-cleanup",
      "status.tech-debt",
      "workflow-note.append",
      "workflow.delivery-anchors",
      "workflow.compass-ref",
      "run.origin",
      "planboard.check",
      "dispatch.validate",
      "compound.validate",
      "design-md.validate",
      "skill.lint",
      "qc.validate-report",
      "plugin.validate",
      "report",
      "project",
    ]) {
      expect([id, publishedIds.has(id)]).toEqual([id, false]);
    }
  });
});

const SUCCESSORS = [
  "plan run", "plan status", "plan done",
  "workflow resume", "workflow close", "workflow status", "workflow cleanup",
  "worktree register", "iteration run", "iteration next", "iteration push-check",
  "review prepare", "review size", "review seat-prompt", "review budget",
  "review tally", "review report-path", "review verify", "pr review post",
  "harness init", "harness paths", "audit report", "audit scan", "worktree verify",
];

describe("object-first cutover: successor presence", () => {
  test("every successor entry is published", () => {
    const published = new Set(definitions.map((definition) => definition.cli.path.join(" ")));
    for (const spelling of SUCCESSORS) expect(published.has(spelling)).toBe(true);
  });
});
