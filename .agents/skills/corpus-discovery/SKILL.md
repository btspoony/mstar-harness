---
name: corpus-discovery
description: "Use before editing non-trivial modules or answering how/why this project works: recall existing pitfalls, knowledge, specs, ADRs or CONCEPTS.md via plain file and Git reads. Read-only; no Morning Star CLI or store required."
---

# corpus-discovery

Active pre-edit recall (read-only): check prior pitfalls, contracts and decisions before editing non-trivial code, or cite them when answering how/why questions. Writing belongs to the repository's own authoring process.

## 1. Resolve the corpus roots

Read `.mstarc` at the repository root when it exists; its `[config]` keys win over every fallback (relative to `.mstarc`'s directory):

- `knowledge_dir` - pitfalls, lessons and reusable engineering experience.
- `specs_dir` - current state: layers, boundaries, contracts, paths and commands.
- `adr_dir` - decisions among alternatives under `proposed/`, `implemented/`, `rejected/`, `archived/`.
- `decisions_dir` - rules, goals, autonomy, precedents.

Without a declaration, take the first existing non-empty directory in each chain:

| Corpus | Fallback chain |
| --- | --- |
| knowledge | `.agents/knowledge/` |
| specs | `.agents/specs/` then `docs/specs/` then `specs/` |
| ADR | `.agents/adr/` then `docs/adr/` |
| decisions | `.agents/decisions/`, `docs/decisions/` |

`CONCEPTS.md` sits at the repository root. When present, read `.agents/skills/project-decision/SKILL.md` for tie-breakers and guardrails, then core files under `{DECISIONS_DIR}`. None of this needs a harness root.

## 2. Recall narrowly before editing (max 2 lookups)

- Before editing a non-trivial module, run at most 2 targeted `rg` / file-read lookups across `knowledge_dir`, `specs_dir`, and `adr_dir` (when changing architecture or contracts) for matching pitfalls, constraints, prior decisions, or failures.
- Before UI edits, read `DESIGN.md` at the repository root and `.agents/skills/design-system/SKILL.md` when present.
- For Q&A: "how does X work?" -> specs; "why X over Y?" -> ADR; "known pitfall or pattern?" -> knowledge; "<term>?" -> `CONCEPTS.md`.
- Search names first: `rg -l --glob '*.md' '<topic>' <root>`, then read only the matching file (`rg -n '^#+ ' <file>` for long docs).
- If checkout history is needed: `git log --oneline -- <root>` or `git grep <pattern> -- <root>`.
- Do not enumerate every directory or read an entire corpus.

## 3. Apply what you read

- Cite the document path you relied on; unsourced claims are inference, not contract.
- Specs state current behavior, ADRs decisions and cost, knowledge guides choices. Report conflicts.
- Empty or missing roots mean nothing is recorded yet: continue without inventing docs or requiring any CLI command.
