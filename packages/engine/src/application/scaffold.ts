import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { projectExists, registerProject } from "../domains/collaboration/project.js";
import { CollaborationIdentityError } from "../kernel/collaboration-identity.js";
import { _DEFAULT_PROJECT, type StoreContext } from "../kernel/contracts.js";
import { checkoutRootOrFailure, mainWorktreeRoot } from "../kernel/git-probe.js";
import { findMstarc, MSTARC_FILE } from "../kernel/mstarc.js";
import {
  mstarcDirOverride,
  resolveScaffoldDirs,
  type ScaffoldOptions,
} from "../kernel/path.js";

const SCAFFOLD_DIRS = ["plans", "iterations", "sdd", "reviews"] as const;

/**
 * Initialize harness directories, the tracked result corpora and the
 * `_default` project without creating an execution-status file.
 */
export async function scaffoldHarness(root: string, options: ScaffoldOptions = {}): Promise<string> {
  const { harnessDir, projectDir } = resolveScaffoldDirs(root, options);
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
  const defaultProjectDir = join(projectDir, _DEFAULT_PROJECT);
  mkdirSync(defaultProjectDir, { recursive: true });
  for (const dir of [knowledgeDir, specsDir, adrDir]) mkdirSync(dir, { recursive: true });
  seedAdrTree(adrDir);
  seedCorpusDiscoverySkill(repoRoot);
  await registerScaffoldProject(harness);
  return harnessDir;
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

/**
 * Seed the project-level retrieval skill: the read-side contract for the
 * tracked corpora, discoverable without a Morning Star installation.
 * Static by design — interpolated paths would go stale when roots move.
 */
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

async function registerScaffoldProject(harnessDir: string): Promise<void> {
  const context: StoreContext = { harnessDir };
  try {
    if (await projectExists(context, _DEFAULT_PROJECT)) return;
    await registerProject(
      context,
      {
        projectId: _DEFAULT_PROJECT,
        title: "Default Project",
        description: "Fallback project for project-less harness flows.",
        relativePath: _DEFAULT_PROJECT,
      },
      { operationId: `scaffold:project:${_DEFAULT_PROJECT}` },
    );
  } catch (error) {
    if (projectRegistrationUnavailable(error)) return;
    throw error;
  }
}

function projectRegistrationUnavailable(error: unknown): boolean {
  if (error instanceof CollaborationIdentityError && error.code === "collaboration.repo-identity-unresolved") return true;
  if (error === null || typeof error !== "object" || !("code" in error)) return false;
  const code = error.code;
  return (
    typeof code === "string" &&
    (code === "collaboration.not-initialized" ||
      code === "collaboration.not-active" ||
      code === "store.not-initialized" ||
      code === "store.not-active" ||
      code === "collaboration.mode-unavailable")
  );
}
