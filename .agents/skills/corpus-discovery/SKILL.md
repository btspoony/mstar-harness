---
name: corpus-discovery
description: "Use before answering how this project works or why it was built this way: find and read the existing knowledge, current-state spec, ADR or CONCEPTS.md material with plain file and Git reads. Read-only; no Morning Star CLI, store or plugin is required."
---

# corpus-discovery

Retrieval only: locate and read documents the project already keeps, then cite them.
Writing, maintenance and validation belong to the repository's own authoring process.

## 1. Resolve the corpus roots

Read `.mstarc` at the repository root when it exists; its `[config]` keys win over every
fallback (each value is relative to `.mstarc`'s directory):

- `knowledge_dir` - reusable engineering experience and method.
- `specs_dir` - what is true now: layers, boundaries, contracts, current paths and commands.
- `adr_dir` - decisions among real alternatives, filed under
  `proposed/`, `implemented/`, `rejected/`, `archived/`.

Without a declaration, take the first existing non-empty directory of each chain:

| Corpus | Fallback chain |
| --- | --- |
| knowledge | `.agents/knowledge/` |
| specs | `.agents/specs/` then `docs/specs/` then `specs/` |
| ADR | `.agents/adr/` then `docs/adr/` |

`CONCEPTS.md` sits at the repository root. Read `.agents/skills/design-principles/SKILL.md`
for tie-breakers and `.agents/skills/project-goals/SKILL.md` for subsystem guardrails
when present. None of this needs a harness root.

## 2. Pick the layer, then search narrowly

- "How does X work today?" asks specs. "Why X over Y, and what did it cost?" asks an ADR.
  "What did we learn, or how do we do X?" asks knowledge. "What is <term> here?" asks `CONCEPTS.md`.
- Search names and headings first: `rg -l --glob '*.md' '<topic>' <root>`, then read the one
  matching file. For a long file, `rg -n '^#+ ' <file>` before reading it whole.
- Use Git when the checkout looks incomplete: `git log --oneline -- <root>`,
  `git grep <pattern> -- <root>`.
- Do not enumerate every corpus directory, and do not read a whole corpus for one question.

## 3. Apply what you read

- Name the document path you relied on; an unsourced statement is your inference, not the
  project's contract.
- A spec states the present, an ADR states a decision and its cost, knowledge is guidance
  rather than current behavior. When a spec and an ADR disagree, report the conflict.
- No corpus, or empty roots, means nothing is recorded yet: say so and continue. Never
  invent a document, never write into a corpus, never require a harness command.
