import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { checkoutRootOrFailure, mainWorktreeRoot } from "../kernel/git-probe.js";
import { findMstarc, loadMstarc, MSTARC_FILE } from "../kernel/mstarc.js";
import {
  findSymlinkOnPath,
  mstarcDirOverride,
  resolveDecisionsDir,
  resolveScaffoldDirs,
  type ScaffoldOptions,
} from "../kernel/path.js";

const SCAFFOLD_DIRS = ["plans", "iterations", "sdd", "reviews"] as const;

/**
 * Initialize harness directories, the tracked result corpora and the local
 * notes directory without creating an execution-status file.
 */
export async function scaffoldHarness(
  root: string,
  options: ScaffoldOptions & { refreshSkills?: boolean } = {},
): Promise<string> {
  const { harnessDir, notesDir } = resolveScaffoldDirs(root, options);
  const harness = resolve(harnessDir);
  const checkout = checkoutRootOrFailure(resolve(root));
  if (checkout.failed) {
    throw new Error(`harness.root-unresolved: Git could not answer from ${resolve(root)}; refusing to scaffold a root the resolver would not adopt.`);
  }
  const repoRoot = mainWorktreeRoot(resolve(root)) ?? checkout.root ?? resolve(root);
  const knowledgeDir = mstarcDirOverride(harness, "knowledgeDir") ?? join(repoRoot, ".agents", "knowledge");
  const specsDir = mstarcDirOverride(harness, "specsDir") ?? join(repoRoot, ".agents", "specs");
  const adrDir = mstarcDirOverride(harness, "adrDir") ?? join(repoRoot, ".agents", "adr");
  const decisions = options.decisions === true;
  const refreshSkills = options.refreshSkills === true;
  const decisionsDir = decisions ? resolveDecisionsDir(harness, { create: false, repoRoot }) : null;
  const corpusSymlinkCode = decisions
    ? "decisions.init.symlink-refused"
    : "harness.init-skill.symlink-refused";
  if (decisionsDir !== null) {
    assertDecisionsSymlinkPrecheck(repoRoot, decisionsDir, corpusSymlinkCode);
  } else {
    assertNoRepoSkillSymlinks(repoRoot, "corpus-discovery", corpusSymlinkCode);
  }
  if (hasDesignSystemSurface(repoRoot)) {
    assertNoRepoSkillSymlinks(repoRoot, "design-system", "design-md.init-skill.symlink-refused");
  }
  writeBootstrapMstarc(repoRoot, { knowledge: knowledgeDir, specs: specsDir, adr: adrDir }, decisionsDir);
  for (const dir of SCAFFOLD_DIRS) mkdirSync(join(harness, dir), { recursive: true });
  mkdirSync(notesDir, { recursive: true });
  for (const dir of [knowledgeDir, specsDir, adrDir]) mkdirSync(dir, { recursive: true });
  seedAdrTree(adrDir);
  seedCorpusDiscoverySkill(repoRoot, corpusSymlinkCode, refreshSkills);
  if (hasDesignSystemSurface(repoRoot)) {
    seedDesignSystemSkill(repoRoot, { force: refreshSkills });
  }
  if (decisionsDir !== null) {
    seedProjectDecisionSkill(repoRoot, { force: refreshSkills });
    seedDecisionsCorpus(decisionsDir, resolveSyncCommit(repoRoot));
  }
  return harnessDir;
}

export const REPO_SKILLS_INDEX_START = "<!-- mstar:repo-skills:start -->";
export const REPO_SKILLS_INDEX_END = "<!-- mstar:repo-skills:end -->";

function hasDesignSystemSurface(repoRoot: string): boolean {
  if (existsSync(join(repoRoot, "DESIGN.md"))) return true;
  const dsDir = join(repoRoot, "design-system");
  try {
    return existsSync(dsDir) && statSync(dsDir).isDirectory();
  } catch {
    return false;
  }
}

function resolveSyncCommit(repoRoot: string): string {
  try {
    const out = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^[0-9a-f]{7,64}$/i.test(out) ? out : "unpinned";
  } catch {
    return "unpinned";
  }
}

/**
 * Render the read-only, zero-CLI repo-local `.agents/skills/design-system/SKILL.md`
 * template (<=60 lines, <2.5KB).
 */
export function renderDesignSystemSkill(syncCommit: string): string {
  return `---
name: design-system
description: "Use before editing UI styles, tokens, primitives, or layout components in this repository: read DESIGN.md tokens, resolved fixture, surface patterns, and single-source rules. Read-only; no Morning Star CLI required."
sync_commit: "${syncCommit}"
kind: "design-system"
covered_paths:
  - "DESIGN.md"
  - "design-system/**"
source_refs: []
---

# design-system

Read-only guidance for UI and style changes in this repository. No Morning Star CLI, store, or plugin is required.

## 1. Read the token contract first

- Read \`DESIGN.md\` (and \`DESIGN.dark.md\` when present) at the repository root.
- Parse the YAML frontmatter first: it is the SSOT for \`colors\`, \`typography\`, \`spacing\`, \`rounded\`, \`components\`, and optional \`geometry\`, \`surfacePatterns\`, \`primitiveGlobs\`, and \`designSystem\`.
- If \`designSystem.fixture\` is declared, read that resolved JSON fixture for exact runtime token values; never hand-edit generated fixtures or stylesheets.

## 2. Enforce DS-first changes

- Reuse existing semantic tokens and component primitives. Do not patch consumer pages with arbitrary dimensions or inline overrides (such as \`h-7.5\` or \`text-[13px]\`).
- Inside \`primitiveGlobs\`, bind heights, font sizes, and radii to design-system tokens instead of hardcoded literals.
- Keep light and dark themes symmetric and preserve WCAG AA contrast (\`>= 4.5:1\` text, \`>= 3.0:1\` non-text/chart fills).
- If a change requires new density, control height, radius, or container grammar, propose a \`Token & Pattern Delta\` first instead of silently patching a single view.
`;
}

export type SeedRepoSkillResult = {
  path: string;
  created: boolean;
  overwritten: boolean;
  skipped: boolean;
  pinned?: boolean;
  syncCommit: string;
};

export type SeedDesignSystemSkillResult = SeedRepoSkillResult;

const OPENING_FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const UNPINNED_SYNC_COMMIT_LINE_RE = /^(sync_commit:\s*)(?:"unpinned"|'unpinned'|unpinned)[ \t]*$/m;

/** True when a document's opening YAML frontmatter pins `sync_commit` to `"unpinned"`. */
export function hasUnpinnedFrontmatterSyncCommit(text: string): boolean {
  const fm = OPENING_FRONTMATTER_RE.exec(text);
  return fm !== null && UNPINNED_SYNC_COMMIT_LINE_RE.test(fm[1]!);
}

function pinOpeningFrontmatterSyncCommit(text: string, syncCommit: string): string {
  const fm = OPENING_FRONTMATTER_RE.exec(text);
  if (fm === null) return text;
  const body = fm[1]!;
  if (!UNPINNED_SYNC_COMMIT_LINE_RE.test(body)) return text;
  const updated = body.replace(UNPINNED_SYNC_COMMIT_LINE_RE, `$1"${syncCommit}"`);
  return text.slice(0, fm[0].indexOf(body)) + updated + text.slice(fm[0].indexOf(body) + body.length);
}

function assertNoRepoSkillSymlinks(
  repoRoot: string,
  slug: string,
  symlinkRefusalCode: string,
): { dir: string; target: string } {
  const agentsRoot = join(repoRoot, ".agents");
  const skillsRoot = join(agentsRoot, "skills");
  const dir = join(skillsRoot, slug);
  const target = join(dir, "SKILL.md");
  for (const candidate of [agentsRoot, skillsRoot, dir, target]) {
    try {
      if (lstatSync(candidate).isSymbolicLink()) {
        throw new Error(`${symlinkRefusalCode}: refusing to write through symlink ${candidate}. Replace the symlink with a regular directory or file under the repository root and retry.`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  return { dir, target };
}

function seedRepoSkillFile(
  repoRoot: string,
  slug: string,
  render: (syncCommit: string) => string,
  symlinkRefusalCode: string,
  options: { force?: boolean; syncCommit?: string; pinUnpinned?: boolean } = {},
): SeedRepoSkillResult {
  const { dir, target } = assertNoRepoSkillSymlinks(repoRoot, slug, symlinkRefusalCode);
  const existed = existsSync(target);
  const syncCommit = options.syncCommit ?? resolveSyncCommit(repoRoot);
  if (existed && options.force !== true) {
    if (options.pinUnpinned === true && syncCommit !== "unpinned") {
      const current = readFileSync(target, "utf8");
      const next = pinOpeningFrontmatterSyncCommit(current, syncCommit);
      if (next !== current) {
        writeFileSync(target, next, "utf8");
        return { path: target, created: false, overwritten: false, skipped: false, pinned: true, syncCommit };
      }
    }
    return { path: target, created: false, overwritten: false, skipped: true, syncCommit };
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(target, render(syncCommit), "utf8");
  return {
    path: target,
    created: !existed,
    overwritten: existed,
    skipped: false,
    syncCommit,
  };
}

/**
 * Seed `.agents/skills/design-system/SKILL.md` in `repoRoot`.
 * Refuses symlinked target directories or files.
 */
export function seedDesignSystemSkill(
  repoRoot: string,
  options: { force?: boolean; syncCommit?: string } = {},
): SeedDesignSystemSkillResult {
  return seedRepoSkillFile(repoRoot, "design-system", renderDesignSystemSkill, "design-md.init-skill.symlink-refused", options);
}

/**
 * Render the read-only, zero-CLI repo-local `.agents/skills/project-decision/SKILL.md`
 * static retrieval router template (never embeds mutable rules).
 */
export function renderProjectDecisionSkill(): string {
  return `---
name: project-decision
description: "Static retrieval router for project decision rules, tradeoff principles, subsystem goals, autonomy tiers, and boundary precedents. Read before weighing competing valid options or proposing architectural, process, testing, or governance tradeoffs."
---

# Project Decision Router

Use this skill whenever two or more technically valid approaches compete, or before proposing a tradeoff, gate, contract, or boundary change. It is a **read-only static router**: it never embeds mutable rules, never runs a CLI, and never authors files.

## 1. Resolve \`{DECISIONS_DIR}\`

1. If \`.mstarc\` at the repository root declares \`[config]\` \`decisions_dir\`, use that declared path unconditionally (resolved relative to \`.mstarc\`); if it is missing or empty, state that project decision rules are unavailable at the configured path and stop \u2014 never fall back to another directory.
2. Otherwise, take the first path that exists and is non-empty: \`<repo-root>/.agents/decisions/\`, then \`<repo-root>/docs/decisions/\`.

If no directory exists, state explicitly that project decision rules are unavailable and stop instead of inventing them.

## 2. Mandatory Read Order (Before Choosing Options)

Before proposing, ranking, or choosing between options, read **all three** core files inside \`{DECISIONS_DIR}\`:

1. \`{DECISIONS_DIR}/principles.md\` \u2014 priority-ordered tie-breakers (\`P1\u2013P#\`) with scope, tradeoff order, and generic counter-examples.
2. \`{DECISIONS_DIR}/goals.md\` \u2014 overall mission, subsystem goals/guardrails, and cross-cutting North Stars.
3. \`{DECISIONS_DIR}/autonomy.md\` \u2014 \`L0\` mandatory-stop boundaries, \`L1\` opt-in autonomy criteria, and override revocation rules.

## 3. Check \`precedents/\` for Boundary Rulings

After reading the three core files, **always check \`{DECISIONS_DIR}/precedents/\`** (if the directory exists and is non-empty):

1. List the files in \`{DECISIONS_DIR}/precedents/\` (or grep their frontmatter for \`status: active\`, matching \`principles\`, or matching \`subsystems\`).
2. Read **every active precedent file** whose \`principles\` or \`subsystems\` intersects the decision at hand before resolving a conflict or declaring a close-call winner.
3. Precedents hold concrete boundary rulings and counter-examples extracted from prior decisions; when a precedent refines a core principle or goal, apply the precedent's specific boundary rather than guessing from generic wording.

## 4. Citation & Honesty Contract

- Cite the **exact files and rules** relied upon (for example: \`principles.md\` \`P3\`, \`goals.md\` subsystem row, \`autonomy.md\` \`L0\`, or the specific \`precedents/<slug>.md\` filename).
- Never cite a rule from memory without having read its file in this session.
- If a tradeoff remains unresolved by the core files and active precedents, or falls under an \`L0\` mandatory-stop boundary in \`autonomy.md\`, flag it explicitly instead of guessing.
`;
}

/**
 * Seed `.agents/skills/project-decision/SKILL.md` in `repoRoot`.
 * Refuses symlinked target directories or files; keeps an existing file untouched.
 */
export function seedProjectDecisionSkill(
  repoRoot: string,
  options: { force?: boolean } = {},
): SeedRepoSkillResult {
  return seedRepoSkillFile(
    repoRoot,
    "project-decision",
    () => renderProjectDecisionSkill(),
    "decisions.init.symlink-refused",
    options,
  );
}

/** Render the `{DECISIONS_DIR}/principles.md` starter document. */
export function renderDecisionsPrinciples(syncCommit: string): string {
  return `---
kind: "principles"
sync_commit: "${syncCommit}"
covered_paths:
  - "CONCEPTS.md"
  - "DESIGN.md"
---

# Principles

Keep this file to one page (<= 80 lines). Apply tie-breakers in priority order when two or more valid approaches compete.

## P1 \u2014 <Highest-priority principle>
- **Scope**: <Which decisions this governs.>
- **Tradeoff order**: <What wins> > <what yields>.
- **Counter-example**: <When NOT to over-apply this principle.>

## P2 \u2014 <Second principle>
- **Scope**: <Which decisions this governs.>
- **Tradeoff order**: <What wins> > <what yields>.
- **Counter-example**: <When NOT to over-apply this principle.>

## P3 \u2014 <Third principle>
- **Scope**: <Which decisions this governs.>
- **Tradeoff order**: <What wins> > <what yields>.
- **Counter-example**: <When NOT to over-apply this principle.>
`;
}

/** Render the `{DECISIONS_DIR}/goals.md` starter document. */
export function renderDecisionsGoals(syncCommit: string): string {
  return `---
kind: "goals"
sync_commit: "${syncCommit}"
covered_paths:
  - "README.md"
  - "DESIGN.md"
---

# Project Goals

Keep this file to one page (<= 80 lines). Replace placeholders with repository-specific outcomes and real checks.

## Overall Mission

<One or two sentences stating who this project serves, what must be reliable, and what stays out of scope.>

## Subsystem Goals & Guardrails

Set \`Status\` to \`baseline | tracking | healthy | drifting\` and state \`Baseline -> Target\` direction (\`unknown\` when unmeasured).

| Subsystem | Status | Goal | Baseline -> Target | Guardrail / Signal | Gate / Eval Pointer |
| --- | --- | --- | --- | --- | --- |
| **<Core subsystem>** | baseline | <Desired outcome> | unknown -> <target direction> | <Constraint or metric> | <Test, lint, or eval command> |

## Cross-Cutting North Stars

1. **<North star 1>**: <Concrete observable direction.>
2. **<North star 2>**: <Concrete observable direction.>
`;
}

/** Render the `{DECISIONS_DIR}/autonomy.md` starter document. */
export function renderDecisionsAutonomy(syncCommit: string): string {
  return `---
kind: "autonomy"
sync_commit: "${syncCommit}"
covered_paths:
  - "AGENTS.md"
---

# Autonomy Tiers & Revocation

## L0 \u2014 Mandatory stop (ask Owner first)

- Security, auth, secrets, billing, and irreversible data or API contracts.
- Merge, publish, and GA authorization.
- Unresolved principle conflicts (\`P#\` vs \`P#\`) and guardrail breaches.
- Domains without a calibrated close-call eval or with \`< 85%\` agreement.

## L1 \u2014 Opt-in reversible autonomy

- Active only when the Owner explicitly delegates that decision class; never silent.
- Requires a reversible change, unambiguous \`P#\` coverage, a clean live read-only probe, and an async Decision Log citing \`P#\`, probe, rollback command, and calibration source.

## Single-override revocation ledger

- Any single Owner override in an \`L1\` class immediately demotes it back to \`L0\` ask-first until a counter-example is added to \`principles.md\` and recalibrated.

| Date | Class | Override | Status |
| --- | --- | --- | --- |
| \u2014 | \u2014 | \u2014 | \u2014 |
`;
}

const PRECEDENTS_README = `# Boundary Precedents

One file per settled Owner override or boundary ruling. Keep it incremental: one decision per file.

## File naming

\`YYYY-MM-DD-<slug>.md\` (for example \`2026-12-30-merge-policy.md\`).

## Required frontmatter

\`\`\`yaml
---
status: active
principles:
  - P1
subsystems:
  - engine
reconsider_trigger: "<observable condition that reopens this ruling>"
source_type: owner-decision
superseded_by: "<replacement precedent file or reference; required when status: superseded>"
sync_commit: "<optional pinned commit>"
covered_paths:
  - "<optional path glob>"
---
\`\`\`

- \`status\`: \`active | superseded | archived\`
- \`principles\`: non-empty string array of \`P#\` ids.
- \`subsystems\`: string array matching \`goals.md\` subsystem rows (may be empty).
- \`reconsider_trigger\`: non-empty condition that reopens the ruling.
- \`source_type\`: \`owner-decision | override | adr | pr-disagreement\`
- \`superseded_by\`: required non-empty replacement file or reference when \`status: superseded\` (accepted aliases: \`superseded-by\`, \`supersededBy\`, \`replaced_by\`, \`replacedBy\`, \`replacement\`); \`mstar lint --type decisions\` reports \`decisions.precedent-superseded-without-replacement\` without it.
- \`sync_commit\` / \`covered_paths\`: optional; when \`sync_commit\` is present, \`mstar lint --type decisions\` checks covered-path drift and reports stale \`sync_commit\` as advisory.

Keep each precedent concise: ruling, context, counter-example, and links to the receipt or ADR.
`;

function assertPathNoSymlinks(repoRoot: string, target: string, code: string): void {
  const symlink = findSymlinkOnPath(repoRoot, target);
  if (symlink !== null) {
    throw new Error(`${code}: refusing to write through symlink ${symlink}. Replace the symlink with a regular directory or file under the repository root and retry.`);
  }
}

function assertDecisionsSymlinkPrecheck(repoRoot: string, decisionsDir: string, code: string): void {
  const skillTargets = [
    join(repoRoot, ".agents"),
    join(repoRoot, ".agents", "skills", "corpus-discovery", "SKILL.md"),
    join(repoRoot, ".agents", "skills", "project-decision", "SKILL.md"),
  ];
  for (const target of skillTargets) assertPathNoSymlinks(repoRoot, target, code);
  const decisionsTargets = [
    decisionsDir,
    join(decisionsDir, "principles.md"),
    join(decisionsDir, "goals.md"),
    join(decisionsDir, "autonomy.md"),
    join(decisionsDir, "precedents"),
    join(decisionsDir, "precedents", "README.md"),
  ];
  for (const target of decisionsTargets) assertPathNoSymlinks(repoRoot, target, code);
}

export type SeedDecisionsFileResult = {
  path: string;
  created: boolean;
  pinned: boolean;
  skipped: boolean;
  unpinned: boolean;
  syncCommit: string;
};

function seedDecisionsDoc(
  target: string,
  render: (syncCommit: string) => string,
  syncCommit: string,
): SeedDecisionsFileResult {
  if (existsSync(target)) {
    const current = readFileSync(target, "utf8");
    if (syncCommit !== "unpinned") {
      const next = pinOpeningFrontmatterSyncCommit(current, syncCommit);
      if (next !== current) {
        writeFileSync(target, next, "utf8");
        return { path: target, created: false, pinned: true, skipped: false, unpinned: false, syncCommit };
      }
    }
    return {
      path: target,
      created: false,
      pinned: false,
      skipped: true,
      unpinned: hasUnpinnedFrontmatterSyncCommit(current),
      syncCommit,
    };
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, render(syncCommit), "utf8");
  return { path: target, created: true, pinned: false, skipped: false, unpinned: syncCommit === "unpinned", syncCommit };
}

/** Seed the `{DECISIONS_DIR}` corpus documents, pinning only unpinned opening frontmatter on rerun. */
export function seedDecisionsCorpus(decisionsDir: string, syncCommit: string): SeedDecisionsFileResult[] {
  const results = [
    seedDecisionsDoc(join(decisionsDir, "principles.md"), renderDecisionsPrinciples, syncCommit),
    seedDecisionsDoc(join(decisionsDir, "goals.md"), renderDecisionsGoals, syncCommit),
    seedDecisionsDoc(join(decisionsDir, "autonomy.md"), renderDecisionsAutonomy, syncCommit),
  ];
  const readmePath = join(decisionsDir, "precedents", "README.md");
  const existed = existsSync(readmePath);
  if (!existed) {
    mkdirSync(join(decisionsDir, "precedents"), { recursive: true });
    writeFileSync(readmePath, PRECEDENTS_README, "utf8");
  }
  results.push({
    path: readmePath,
    created: !existed,
    pinned: false,
    skipped: existed,
    unpinned: false,
    syncCommit,
  });
  return results;
}

function extractSkillSummary(skillMdText: string, fallbackName: string): { name: string; summary: string } {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(skillMdText);
  let name = fallbackName;
  let description = "";
  if (fm !== null) {
    const nameMatch = /^name:\s*["']?([^"'\r\n]+)["']?\s*$/m.exec(fm[1]!);
    if (nameMatch !== null) name = nameMatch[1]!.trim();
    const descMatch = /^description:\s*(?:"([^"]*)"|'([^']*)'|([^\r\n]+))/m.exec(fm[1]!);
    if (descMatch !== null) {
      description = (descMatch[1] ?? descMatch[2] ?? descMatch[3] ?? "").trim();
    }
  }
  const singleLine = description.replace(/\s+/g, " ").trim();
  const summary = singleLine.length > 120 ? `${singleLine.slice(0, 117)}...` : singleLine;
  return { name, summary };
}

export type RefreshAgentsIndexResult = {
  updated: boolean;
  reason: "updated" | "agents-missing" | "markers-missing" | "markers-invalid" | "symlink-refused";
  skills: string[];
};

function collectLocalRepoSkillEntries(repoRoot: string): {
  entries: { slug: string; name: string; summary: string }[];
  symlinkRefused: boolean;
  refusedPath?: string;
} {
  const agentsDir = join(repoRoot, ".agents");
  const skillsDir = join(agentsDir, "skills");
  const entries: { slug: string; name: string; summary: string }[] = [];
  if (!existsSync(skillsDir)) return { entries, symlinkRefused: false };
  try {
    if (lstatSync(agentsDir).isSymbolicLink()) return { entries, symlinkRefused: true, refusedPath: agentsDir };
    if (lstatSync(skillsDir).isSymbolicLink()) return { entries, symlinkRefused: true, refusedPath: skillsDir };
  } catch {
    return { entries, symlinkRefused: false };
  }
  let dirNames: string[] = [];
  try {
    dirNames = readdirSync(skillsDir).sort();
  } catch {
    dirNames = [];
  }
  for (const slug of dirNames) {
    const fullDir = join(skillsDir, slug);
    const skillFile = join(fullDir, "SKILL.md");
    try {
      const dirStat = lstatSync(fullDir);
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;
      if (!existsSync(skillFile)) continue;
      const fileStat = lstatSync(skillFile);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;
    } catch {
      continue;
    }
    const { name, summary } = extractSkillSummary(readFileSync(skillFile, "utf8"), slug);
    entries.push({ slug, name, summary });
  }
  return { entries, symlinkRefused: false };
}

function renderRepoSkillsBlock(entries: readonly { slug: string; name: string; summary: string }[]): string {
  const lines = [
    REPO_SKILLS_INDEX_START,
    "## Project Skills (`.agents/skills/`)",
    "",
    "Read the matching repo-local skill before editing covered areas (no Morning Star plugin required):",
    "",
    ...entries.map((entry) =>
      entry.summary
        ? `- [\`${entry.name}\`](.agents/skills/${entry.slug}/SKILL.md) - ${entry.summary}`
        : `- [\`${entry.name}\`](.agents/skills/${entry.slug}/SKILL.md)`,
    ),
    REPO_SKILLS_INDEX_END,
  ];
  return lines.join("\n");
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let offset = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) return count;
    count += 1;
    offset = idx + needle.length;
  }
}

function computeNextAgentsContent(
  existing: string,
  nextBlock: string,
): { ok: true; next: string; mode: "replace-markers" | "append-block" | "create-file" } | { ok: false; reason: "markers-invalid" } {
  if (existing === "") {
    return { ok: true, next: `# AGENTS.md\n\n${nextBlock}\n`, mode: "create-file" };
  }
  const startCount = countOccurrences(existing, REPO_SKILLS_INDEX_START);
  const endCount = countOccurrences(existing, REPO_SKILLS_INDEX_END);
  if (startCount > 1 || endCount > 1 || startCount !== endCount) {
    return { ok: false, reason: "markers-invalid" };
  }
  if (startCount === 1) {
    const startIdx = existing.indexOf(REPO_SKILLS_INDEX_START);
    const endIdx = existing.indexOf(REPO_SKILLS_INDEX_END);
    if (endIdx < startIdx) return { ok: false, reason: "markers-invalid" };
    return {
      ok: true,
      next: existing.slice(0, startIdx) + nextBlock + existing.slice(endIdx + REPO_SKILLS_INDEX_END.length),
      mode: "replace-markers",
    };
  }
  const sep = existing.endsWith("\n\n") ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
  return { ok: true, next: `${existing}${sep}${nextBlock}\n`, mode: "append-block" };
}

function formatSimpleBlockDiff(before: string, after: string): string {
  if (before === after) return "";
  const removed = before
    .split("\n")
    .filter((line) => line !== "")
    .slice(-10)
    .map((line) => `- ${line}`);
  const added = after.split("\n").map((line) => `+ ${line}`);
  return ["--- a/AGENTS.md", "+++ b/AGENTS.md", ...removed, ...added].join("\n");
}

export type SyncAgentsIndexResult = {
  applied: boolean;
  changed: boolean;
  targetPath: string;
  mode: "replace-markers" | "append-block" | "create-file" | "none";
  reason: "ok" | "markers-invalid" | "symlink-refused";
  skills: string[];
  preview: string;
  diff: string;
};

/**
 * Sync the `<!-- mstar:repo-skills:start/end -->` block in root `<repoRoot>/AGENTS.md`
 * (never `.agents/AGENTS.md` and never `CLAUDE.md`).
 * Defaults to dry-run; pass `{ apply: true }` to write disk.
 */
export function syncAgentsRepoSkillsIndex(
  repoRoot: string,
  options: { apply?: boolean } = {},
): SyncAgentsIndexResult {
  const agentsPath = join(repoRoot, "AGENTS.md");
  let agentsExists = false;
  try {
    const st = lstatSync(agentsPath);
    if (st.isSymbolicLink()) {
      return {
        applied: false,
        changed: false,
        targetPath: agentsPath,
        mode: "none",
        reason: "symlink-refused",
        skills: [],
        preview: "",
        diff: "",
      };
    }
    agentsExists = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      return {
        applied: false,
        changed: false,
        targetPath: agentsPath,
        mode: "none",
        reason: "symlink-refused",
        skills: [],
        preview: "",
        diff: "",
      };
    }
  }

  const collected = collectLocalRepoSkillEntries(repoRoot);
  if (collected.symlinkRefused) {
    return {
      applied: false,
      changed: false,
      targetPath: collected.refusedPath ?? agentsPath,
      mode: "none",
      reason: "symlink-refused",
      skills: [],
      preview: "",
      diff: "",
    };
  }

  const existing = agentsExists ? readFileSync(agentsPath, "utf8") : "";
  const nextBlock = renderRepoSkillsBlock(collected.entries);
  const computed = computeNextAgentsContent(existing, nextBlock);
  if (!computed.ok) {
    return {
      applied: false,
      changed: false,
      targetPath: agentsPath,
      mode: "none",
      reason: "markers-invalid",
      skills: collected.entries.map((entry) => entry.slug),
      preview: nextBlock,
      diff: "",
    };
  }

  const changed = computed.next !== existing;
  const shouldWrite = options.apply === true && changed;
  if (shouldWrite) {
    writeFileSync(agentsPath, computed.next, "utf8");
  }
  const prevStart = existing.indexOf(REPO_SKILLS_INDEX_START);
  const prevEnd = existing.indexOf(REPO_SKILLS_INDEX_END);
  const beforeSlice =
    prevStart !== -1 && prevEnd !== -1 && prevEnd >= prevStart
      ? existing.slice(prevStart, prevEnd + REPO_SKILLS_INDEX_END.length)
      : existing;
  return {
    applied: shouldWrite,
    changed,
    targetPath: agentsPath,
    mode: computed.mode,
    reason: "ok",
    skills: collected.entries.map((entry) => entry.slug),
    preview: nextBlock,
    diff: changed ? formatSimpleBlockDiff(beforeSlice, nextBlock) : "",
  };
}

/**
 * Idempotently refresh ONLY the interior of an existing
 * `<!-- mstar:repo-skills:start/end -->` block in root `AGENTS.md`.
 * Lists project-local `.agents/skills/*` regular directories only (zero plugin
 * skills, rejects symlinks, never touches `CLAUDE.md`).
 */
export function refreshAgentsRepoSkillsIndex(repoRoot: string): RefreshAgentsIndexResult {
  const agentsPath = join(repoRoot, "AGENTS.md");
  try {
    if (!existsSync(agentsPath)) return { updated: false, reason: "agents-missing", skills: [] };
    if (lstatSync(agentsPath).isSymbolicLink()) return { updated: false, reason: "symlink-refused", skills: [] };
  } catch {
    return { updated: false, reason: "agents-missing", skills: [] };
  }

  const content = readFileSync(agentsPath, "utf8");
  const startCount = countOccurrences(content, REPO_SKILLS_INDEX_START);
  const endCount = countOccurrences(content, REPO_SKILLS_INDEX_END);
  if (startCount === 0 && endCount === 0) {
    return { updated: false, reason: "markers-missing", skills: [] };
  }
  if (startCount !== 1 || endCount !== 1) {
    return { updated: false, reason: "markers-invalid", skills: [] };
  }
  const startIdx = content.indexOf(REPO_SKILLS_INDEX_START);
  const endIdx = content.indexOf(REPO_SKILLS_INDEX_END);
  if (endIdx < startIdx) {
    return { updated: false, reason: "markers-invalid", skills: [] };
  }

  const collected = collectLocalRepoSkillEntries(repoRoot);
  if (collected.symlinkRefused) {
    return { updated: false, reason: "symlink-refused", skills: [] };
  }

  const nextBlock = renderRepoSkillsBlock(collected.entries);
  const updatedContent = content.slice(0, startIdx) + nextBlock + content.slice(endIdx + REPO_SKILLS_INDEX_END.length);
  if (updatedContent !== content) {
    writeFileSync(agentsPath, updatedContent, "utf8");
  }
  return { updated: true, reason: "updated", skills: collected.entries.map((e) => e.slug) };
}

function writeBootstrapMstarc(
  root: string,
  corpus: { knowledge: string; specs: string; adr: string },
  decisionsDir: string | null,
): void {
  const file = join(root, MSTARC_FILE);
  const harnessDir = join(root, ".mstar");
  const existingMstarc = findMstarc(harnessDir, root);
  if (existingMstarc !== null) {
    if (decisionsDir === null) return;
    const loaded = loadMstarc(harnessDir, root, { ignoreLanguage: true });
    if (loaded === null || loaded.config.decisionsDir !== undefined) return;
    try {
      if (!lstatSync(existingMstarc).isFile()) return;
    } catch {
      return;
    }
    const current = readFileSync(existingMstarc, "utf8");
    const eol = current.includes("\r\n") ? "\r\n" : "\n";
    const line = `decisions_dir=${relative(dirname(existingMstarc), decisionsDir)}`;
    const configHeader = /^\[config\][ \t]*(\r?\n|$)/m;
    const next = configHeader.test(current)
      ? current.replace(configHeader, (match) => (match.endsWith("\n") ? `${match}${line}${eol}` : `${match}${eol}${line}${eol}`))
      : `${current}${current === "" || current.endsWith("\n") ? "" : eol}[config]${eol}${line}${eol}`;
    writeFileSync(existingMstarc, next, "utf8");
    return;
  }
  const content =
    "; Morning Star harness layout for this repository.\n" +
    "; The harness root is fixed at .mstar/ \u2014 only the tracked corpus layout is declared.\n" +
    "[config]\n" +
    `knowledge_dir=${relative(root, corpus.knowledge)}\n` +
    `specs_dir=${relative(root, corpus.specs)}\n` +
    `adr_dir=${relative(root, corpus.adr)}\n` +
    (decisionsDir === null ? "" : `decisions_dir=${relative(root, decisionsDir)}\n`);
  writeIfAbsent(file, content);
}

function seedAdrTree(adrDir: string): void {
  for (const bucket of ADR_BUCKETS) mkdirSync(join(adrDir, bucket), { recursive: true });
  writeIfAbsent(join(adrDir, "README.md"), ADR_README);
  writeIfAbsent(join(adrDir, "proposed", "TEMPLATE.md"), ADR_TEMPLATE_PROPOSED);
  writeIfAbsent(join(adrDir, "implemented", "TEMPLATE.md"), ADR_TEMPLATE_IMPLEMENTED);
}

function writeIfAbsent(file: string, content: string): void {
  if (existsSync(file)) return;
  writeFileSync(file, content, "utf8");
}

function seedCorpusDiscoverySkill(
  repoRoot: string,
  symlinkRefusalCode: string = "harness.init-skill.symlink-refused",
  refresh = false,
): void {
  const { dir, target } = assertNoRepoSkillSymlinks(repoRoot, "corpus-discovery", symlinkRefusalCode);
  mkdirSync(dir, { recursive: true });
  if (!refresh) {
    writeIfAbsent(target, CORPUS_DISCOVERY_SKILL);
    return;
  }
  if (existsSync(target) && readFileSync(target, "utf8") === CORPUS_DISCOVERY_SKILL) return;
  writeFileSync(target, CORPUS_DISCOVERY_SKILL, "utf8");
}

const CORPUS_DISCOVERY_SKILL = `---
name: corpus-discovery
description: "Use before editing non-trivial modules or answering how/why this project works: recall pitfalls, knowledge, specs, ADRs or CONCEPTS.md via plain file/Git reads. Read-only; no CLI or store required."
---

# corpus-discovery

Pre-edit recall (read-only): check prior pitfalls, contracts and decisions before editing non-trivial code, or cite them for how/why questions. Writing uses the repository's authoring process.

## 1. Resolve the corpus roots

Read \`.mstarc\` at the repository root when present; its \`[config]\` keys win over fallbacks (relative to \`.mstarc\`):

- \`knowledge_dir\` - pitfalls, lessons and reusable experience.
- \`specs_dir\` - current state: layers, boundaries, contracts, paths and commands.
- \`adr_dir\` - decisions among alternatives under \`proposed/\`, \`implemented/\`, \`rejected/\`, \`archived/\`.
- \`decisions_dir\` - rules, goals, autonomy, precedents.

Without a declaration, take the first existing non-empty directory:

| Corpus | Fallback chain |
| --- | --- |
| knowledge | \`.agents/knowledge/\` |
| specs | \`.agents/specs/\` then \`docs/specs/\` then \`specs/\` |
| ADR | \`.agents/adr/\` then \`docs/adr/\` |
| decisions | \`.agents/decisions/\`, \`docs/decisions/\` |

\`CONCEPTS.md\` sits at the repository root; when present, read \`.agents/skills/project-decision/SKILL.md\` for tie-breakers and guardrails, then core files under \`{DECISIONS_DIR}\`. No harness root is needed.

## 2. Recall narrowly before editing (max 2 lookups)

- Before editing a non-trivial module, run at most 2 targeted \`rg\`/file-read lookups across \`knowledge_dir\`, \`specs_dir\`, and \`adr_dir\` (for architecture/contract changes) for pitfalls, constraints, prior decisions, or failures.
- For UI edits, read \`DESIGN.md\` and \`.agents/skills/design-system/SKILL.md\` when present.
- Q&A: "how does X work?" -> specs; "why X over Y?" -> ADR; "known pitfall or pattern?" -> knowledge; "<term>?" -> \`CONCEPTS.md\`.
- Search names first: \`rg -l --glob '*.md' '<topic>' <root>\`, then read only matching files (\`rg -n '^#+ ' <file>\` for long docs).
- For history: \`git log --oneline -- <root>\` or \`git grep <pattern> -- <root>\`.
- Do not enumerate every directory or read an entire corpus.

## 3. Apply what you read

- Cite the document path relied on; unsourced claims are inference, not contract.
- Specs state current behavior, ADRs decisions and cost, knowledge guides choices. Report conflicts.
- Empty or missing roots mean nothing recorded yet: continue without inventing docs or requiring any CLI command.
`;

const ADR_BUCKETS = ["proposed", "implemented", "rejected", "archived"] as const;

const ADR_README = `# Architecture decision records

Every record here is one decision made **among real alternatives**, filed so a reader finds it without an index: the bucket gives the fate, the class the domain, the date sorts the rest.

## Directory shape

\`\`\`
{bucket}/{class}/yyyy-mm-dd-topic.md
\`\`\`

- **Bucket** \u2014 the fate: \`proposed/\`, \`implemented/\`, \`rejected/\`, \`archived/\`.
- **Class** \u2014 the domain: \`feature/\`, \`bug-fix/\`, \`simplification/\`, \`architecture/\`, \`process/\`, \`testing/\`. There is no \`refactor\`: the judge is mechanical \u2014 observable behavior changes \u2192 \`bug-fix\` or \`feature\`; it does not \u2192 \`simplification\`.
- **Class directories are created by the first record** of that class. They are deliberately absent from the empty tree: Git does not track empty directories, and 24 of them are noise.
- **Filename** \u2014 the identity: the record's **original** date plus a lowercase kebab topic. It never changes across a lifecycle move; only the bucket directory moves.

## Skeletons

- \`proposed/TEMPLATE.md\` \u2014 \`Problem\`, \`Proposal\`, \`Alternatives considered\`, \`Acceptance criteria\`, \`Risks\`.
- \`implemented/TEMPLATE.md\` \u2014 \`Problem\`, \`Decision\`, \`Alternatives considered\`, \`Consequences\`. \`Decision\` is present tense, never "we will".
- \`rejected/\` has no third template: it reuses the proposed skeleton's shape with a frozen body.

## Lifecycle

Three moves exist, each landed as one change \u2014 move, rewrite and header together: \`proposed \u2192 implemented\`, \`proposed \u2192 rejected\`, \`implemented \u2192 archived\`. The first line of a record is \`# ADR: <title>\`; the header also carries \`Status: <state> \u2014 <why>\`. For \`proposed/\`, \`implemented/\` and \`rejected/\` the state equals the containing bucket; an archived record keeps \`Status: implemented \u2014 <why>\` and carries an additional \`Archived: yyyy-mm-dd \u2014 <reason>\` line below it. An archive records a reversal of the decision, not a fourth status.
`;

const ADR_TEMPLATE_PROPOSED = `# ADR: <title>

Status: proposed \u2014 <one-line why this is proposed>
Date: <yyyy-mm-dd>

## Problem

<What breaks, or re-breaks, without this decision.>

## Proposal

<The change, in present tense.>

## Alternatives considered

<Each option genuinely weighed, and why it lost.>

## Acceptance criteria

<Observable outcomes that would make this implemented.>

## Risks

<What it costs or could break, and the mitigation.>
`;

const ADR_TEMPLATE_IMPLEMENTED = `# ADR: <title>

Status: implemented \u2014 <one-line why it was accepted>
Date: <yyyy-mm-dd>

## Problem

<What breaks, or re-breaks, without this decision.>

## Decision

<What the system does now, in present tense.>

## Alternatives considered

<Each option genuinely weighed, and why it lost.>

## Consequences

<What this commits the project to, what it costs, and how each risk is mitigated.>
`;
