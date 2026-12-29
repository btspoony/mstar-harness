import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { checkoutRootOrFailure, mainWorktreeRoot } from "../kernel/git-probe.js";
import { findMstarc, MSTARC_FILE } from "../kernel/mstarc.js";
import {
  mstarcDirOverride,
  resolveScaffoldDirs,
  type ScaffoldOptions,
} from "../kernel/path.js";

const SCAFFOLD_DIRS = ["plans", "iterations", "sdd", "reviews"] as const;

/**
 * Initialize harness directories, the tracked result corpora and the local
 * notes directory without creating an execution-status file.
 */
export async function scaffoldHarness(root: string, options: ScaffoldOptions = {}): Promise<string> {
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
  writeBootstrapMstarc(repoRoot, { knowledge: knowledgeDir, specs: specsDir, adr: adrDir });
  for (const dir of SCAFFOLD_DIRS) mkdirSync(join(harness, dir), { recursive: true });
  mkdirSync(notesDir, { recursive: true });
  for (const dir of [knowledgeDir, specsDir, adrDir]) mkdirSync(dir, { recursive: true });
  seedAdrTree(adrDir);
  seedCorpusDiscoverySkill(repoRoot);
  if (hasDesignSystemSurface(repoRoot)) {
    seedDesignSystemSkill(repoRoot);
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

export type SeedDesignSystemSkillResult = {
  path: string;
  created: boolean;
  overwritten: boolean;
  skipped: boolean;
  syncCommit: string;
};

/**
 * Seed `.agents/skills/design-system/SKILL.md` in `repoRoot`.
 * Refuses symlinked target directories or files.
 */
export function seedDesignSystemSkill(
  repoRoot: string,
  options: { force?: boolean; syncCommit?: string } = {},
): SeedDesignSystemSkillResult {
  const agentsRoot = join(repoRoot, ".agents");
  const skillsRoot = join(agentsRoot, "skills");
  const dir = join(skillsRoot, "design-system");
  const target = join(dir, "SKILL.md");
  for (const candidate of [agentsRoot, skillsRoot, dir, target]) {
    try {
      if (lstatSync(candidate).isSymbolicLink()) {
        throw new Error(`design-md.init-skill.symlink-refused: refusing to write through symlink ${candidate}`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  const existed = existsSync(target);
  const syncCommit = options.syncCommit ?? resolveSyncCommit(repoRoot);
  if (existed && options.force !== true) {
    return { path: target, created: false, overwritten: false, skipped: true, syncCommit };
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(target, renderDesignSystemSkill(syncCommit), "utf8");
  return {
    path: target,
    created: !existed,
    overwritten: existed,
    skipped: false,
    syncCommit,
  };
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
  const startIdx = content.indexOf(REPO_SKILLS_INDEX_START);
  const endIdx = content.indexOf(REPO_SKILLS_INDEX_END);
  if (startIdx === -1 || endIdx === -1) {
    return { updated: false, reason: "markers-missing", skills: [] };
  }
  if (endIdx < startIdx) {
    return { updated: false, reason: "markers-invalid", skills: [] };
  }

  const agentsDir = join(repoRoot, ".agents");
  const skillsDir = join(agentsDir, "skills");
  const entries: { slug: string; name: string; summary: string }[] = [];
  if (existsSync(skillsDir)) {
    let dirNames: string[] = [];
    try {
      if (lstatSync(agentsDir).isSymbolicLink() || lstatSync(skillsDir).isSymbolicLink()) {
        return { updated: false, reason: "symlink-refused", skills: [] };
      }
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
  }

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
  const nextBlock = lines.join("\n");
  const updatedContent = content.slice(0, startIdx) + nextBlock + content.slice(endIdx + REPO_SKILLS_INDEX_END.length);
  if (updatedContent !== content) {
    writeFileSync(agentsPath, updatedContent, "utf8");
  }
  return { updated: true, reason: "updated", skills: entries.map((e) => e.slug) };
}

function writeBootstrapMstarc(
  root: string,
  corpus: { knowledge: string; specs: string; adr: string },
): void {
  if (findMstarc(root, root) !== null) return;
  const content =
    "; Morning Star harness layout for this repository.\n" +
    "; The harness root is fixed at .mstar/ \u2014 only the tracked corpus layout is declared.\n" +
    "[config]\n" +
    `knowledge_dir=${relative(root, corpus.knowledge)}\n` +
    `specs_dir=${relative(root, corpus.specs)}\n` +
    `adr_dir=${relative(root, corpus.adr)}\n`;
  writeIfAbsent(join(root, MSTARC_FILE), content);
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

function seedCorpusDiscoverySkill(repoRoot: string): void {
  const dir = join(repoRoot, ".agents", "skills", "corpus-discovery");
  mkdirSync(dir, { recursive: true });
  writeIfAbsent(join(dir, "SKILL.md"), CORPUS_DISCOVERY_SKILL);
}

const CORPUS_DISCOVERY_SKILL = `---
name: corpus-discovery
description: "Use before answering how this project works or why it was built this way: find and read the existing knowledge, current-state spec, ADR or CONCEPTS.md material with plain file and Git reads. Read-only; no Morning Star CLI, store or plugin is required."
---

# corpus-discovery

Retrieval only: locate and read documents the project already keeps, then cite them.
Writing, maintenance and validation belong to the repository's own authoring process.

## 1. Resolve the corpus roots

Read \`.mstarc\` at the repository root when it exists; its \`[config]\` keys win over every
fallback (each value is relative to \`.mstarc\`'s directory):

- \`knowledge_dir\` - reusable engineering experience and method.
- \`specs_dir\` - what is true now: layers, boundaries, contracts, current paths and commands.
- \`adr_dir\` - decisions among real alternatives, filed under
  \`proposed/\`, \`implemented/\`, \`rejected/\`, \`archived/\`.

Without a declaration, take the first existing non-empty directory of each chain:

| Corpus | Fallback chain |
| --- | --- |
| knowledge | \`.agents/knowledge/\` |
| specs | \`.agents/specs/\` then \`docs/specs/\` then \`specs/\` |
| ADR | \`.agents/adr/\` then \`docs/adr/\` |

\`CONCEPTS.md\` sits at the repository root. None of this needs a harness root.

## 2. Pick the layer, then search narrowly

- "How does X work today?" asks specs. "Why X over Y, and what did it cost?" asks an ADR.
  "What did we learn, or how do we do X?" asks knowledge. "What is <term> here?" asks \`CONCEPTS.md\`.
- Search names and headings first: \`rg -l --glob '*.md' '<topic>' <root>\`, then read the one
  matching file. For a long file, \`rg -n '^#+ ' <file>\` before reading it whole.
- Use Git when the checkout looks incomplete: \`git log --oneline -- <root>\`,
  \`git grep <pattern> -- <root>\`.
- Do not enumerate every corpus directory, and do not read a whole corpus for one question.

## 3. Apply what you read

- Name the document path you relied on; an unsourced statement is your inference, not the
  project's contract.
- A spec states the present, an ADR states a decision and its cost, knowledge is guidance
  rather than current behavior. When a spec and an ADR disagree, report the conflict.
- No corpus, or empty roots, means nothing is recorded yet: say so and continue. Never
  invent a document, never write into a corpus, never require a harness command.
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
