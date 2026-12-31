---
name: corpus-discovery
description: "Use before editing non-trivial modules or answering how/why this project works: recall pitfalls, knowledge, specs, ADRs or CONCEPTS.md via plain file/Git reads. Read-only; no CLI or store required."
---

# corpus-discovery

Pre-edit recall (read-only): check prior pitfalls, contracts and decisions before editing non-trivial code, or cite them for how/why questions. Writing uses the repository's authoring process.

## 1. Resolve the corpus roots

Read `.mstarc` at the repository root when present; its `[config]` keys win over fallbacks (relative to `.mstarc`):

- `knowledge_dir` - pitfalls, lessons and reusable experience.
- `specs_dir` - current state: layers, boundaries, contracts, paths and commands.
- `adr_dir` - decisions among alternatives under `proposed/`, `implemented/`, `rejected/`, `archived/`.
- `decisions_dir` - rules, goals, autonomy, precedents.

Without a declaration, take the first existing non-empty directory:

| Corpus | Fallback chain |
| --- | --- |
| knowledge | `.agents/knowledge/` |
| specs | `.agents/specs/` then `docs/specs/` then `specs/` |
| ADR | `.agents/adr/` then `docs/adr/` |
| decisions | `.agents/decisions/`, `docs/decisions/` |

`CONCEPTS.md` sits at the repository root; when present, read `.agents/skills/project-decision/SKILL.md` for tie-breakers and guardrails, then core files under `{DECISIONS_DIR}`. No harness root is needed.

## 2. Recall narrowly before editing (max 2 lookups)

- Before editing a non-trivial module, run at most 2 targeted `rg`/file-read lookups across `knowledge_dir`, `specs_dir`, and `adr_dir` (for architecture/contract changes) for pitfalls, constraints, prior decisions, or failures.
- For UI edits, read `DESIGN.md` and `.agents/skills/design-system/SKILL.md` when present.
- When covered verification paths change, read `.agents/skills/verify-<app>/SKILL.md` and its `features/README.md`; run `mstar verify doctor --app <app>` at close-out, refresh affected `sync_commit` pins, and record the ADR/Spec/Knowledge disposition.
- Q&A: "how does X work?" -> specs; "why X over Y?" -> ADR; "known pitfall or pattern?" -> knowledge; "<term>?" -> `CONCEPTS.md`.
- Search names first: `rg -l --glob '*.md' '<topic>' <root>`, then read only matching files (`rg -n '^#+ ' <file>` for long docs).
- For history: `git log --oneline -- <root>` or `git grep <pattern> -- <root>`.
- Do not enumerate every directory or read an entire corpus.

## 3. Apply what you read

- Cite the document path relied on; unsourced claims are inference, not contract.
- Specs state current behavior, ADRs decisions and cost, knowledge guides choices. Report conflicts.
- Empty or missing roots mean nothing recorded yet: continue without inventing docs or requiring any CLI command.
