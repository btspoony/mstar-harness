# Project specification corpus (`docs/specs/`)

## Scope

This corpus describes the **present state** of the Morning Star harness monorepo: its architecture layers, boundaries, contracts, data flow, and current paths and commands. It answers "how does the system work today", never "why this option won among alternatives" (an ADR answers that) and never "what we learned doing it" (knowledge answers that). Every page states the code as it exists and is updated in place when the described surface changes.

The repository separates long-lived writing into four layers by purpose:

| Layer | Location | Holds |
| --- | --- | --- |
| Knowledge | `docs/knowledge/` | Agent engineering experience and methodology — reusable patterns, lessons, how-to. Not a description of current state. |
| Specs | `docs/specs/` (this corpus) | Accurate description of the project's current state: architecture, boundaries, contracts, data flow, current paths and commands. Latest-only. |
| Change history | `docs/adr/` | Architecture decision records — decisions made among real alternatives, their rationale and consequences. Filed by fate (`proposed/`, `implemented/`, `rejected/`, `archived/`) and domain class. |
| Decisions | `docs/decisions/` | Normative future tie-breakers (`principles.md`), subsystem goals (`goals.md`), `L0`/`L1` autonomy (`autonomy.md`) and incremental boundary precedents (`precedents/`), read through the fixed `.agents/skills/project-decision/SKILL.md` router. |

## Current state

The corpus currently carries nine architecture pages and three tooling pages:

- [`architecture/overview.md`](architecture/overview.md) — system layers and data flow: repo layout, engine, commands, CLI/MCP tool profiles, setup Git hooks, host plugins, skills/agents and skill tiers; where authority lives.
- [`architecture/store-authority.md`](architecture/store-authority.md) — file-native run authority: `{RUNS_DIR}` ledgers, lock and ownership rules, landing proof, planboard and evidence homes, host write-gate authority route, and the retained collaboration store boundary.
- [`architecture/collaboration-authority.md`](architecture/collaboration-authority.md) — the repository's user-level collaboration authority: identity and mode, staged/active lifecycle, binding and adoption, read completeness and gate evidence, the read-only remote observation cache and lightweight GitHub/Linear issue sync, the local issue batch, receipts, backup/restore.
- [`architecture/document-corpus.md`](architecture/document-corpus.md) — the tracked document corpora and their boundaries: knowledge, specs, adr and decisions, the four-question filing tree, the fixed static decision router, process artifacts, path resolution chains, git tracking policy, and direct document discovery.
- [`architecture/agent-navigation.md`](architecture/agent-navigation.md) — the shared CLI/MCP command envelope: top-level `next[]`, failure facts, unexpected-error classification, operation replay, full-surface outcome classification, executable recovery, and the ceremony-free run/planboard shape.
- [`architecture/refusal-recovery.md`](architecture/refusal-recovery.md) — the covered refusal recovery registry: discriminated producing contexts, cause markers, admissible lifecycle transitions, argv and typed terminal actions, the generated code-by-state matrix, and the fail-closed coverage gates.
- [`architecture/command-risk-tiers.md`](architecture/command-risk-tiers.md) — operational-risk tiers for canonical commands: ceremony-free reads, reversible-local-write receipts, elevated gate metadata, `view.serve` service classification, selector proof obligations, and gate-registry checker behavior.
- [`architecture/object-first-command-surface.md`](architecture/object-first-command-surface.md) — the model-visible command catalogue: object-first families, the run/planboard/verify entries, per-action input admission, the coordinator/leaf seat rule, one-tool-per-family MCP discovery, CLI-only transport refusals, and recovery navigation.
- [`architecture/task-pack-loading.md`](architecture/task-pack-loading.md) — standalone direct-entry task packs: router/task-card ownership, the authoritative `Closure:` contract, optional-reference triggers, excluded startup loads, and the registered `/amazing-wish` pack.
- [`tooling/skill-eval-measurement.md`](tooling/skill-eval-measurement.md) — the skill-evaluation pipeline: usage attribution, token arithmetic, friction proxies, static surface measurements, same-configuration comparison, and model-identity limits.
- [`tooling/model-cohort-evidence.md`](tooling/model-cohort-evidence.md) — the recorded fixed-profile cohort comparisons: execution identity, pinned refs, cohort ids, measured grades and tokens, exact failures, attribution coverage and adoption outcomes.
- [`tooling/tool-admission.md`](tooling/tool-admission.md) — specialized tool admission: the declarative inventory, record shape, refusal codes, protected-control rule, and the inventory's consumers.

Every page follows the same sections in order — `Scope`, `Current state`, `Invariants`, `Where it lives`, `Change obligations` — and filenames carry no version number, date prefix, or iteration id.

## Invariants

- **Disjoint layers.** An experience writeup belongs in `docs/knowledge/`, a snapshot of how the system currently works belongs here, "we chose X over Y and why" belongs in `docs/adr/` (contract: `skills/mstar-doc-corpus/references/adr.md`; this repository's tree and gate: `docs/adr/README.md`), and normative future tie-breakers, goals, autonomy and boundary precedents belong in `docs/decisions/` (contract: `skills/mstar-doc-corpus/references/decisions.md`, read through the fixed `project-decision` router).
- **Updated in place, no version suffixes.** A spec describes the latest state. Its history lives in Git and, where a change encodes a decision, in an ADR — never in a sibling `-v2` file.
- **Decisions outlive plans → ADR.** A decision whose rationale must survive the plan or PR that produced it goes to `docs/adr/`, not into these pages; a spec states the resulting current behavior and may link the ADR.
- **No plan text.** These pages contain no acceptance criteria, local plan/iteration identifiers, merge references, or harness-internal process paths.
- **English, tracked.** Documents are English Markdown, Git-tracked.
- **Four authority lanes, one owner each.** Git owns documents — discovered from the configured roots, with no registration step, catalog row, or README row obligation. Collaboration (or the bound provider under `remote`) owns issues, repository milestones and the optional singleton GitHub or Linear provider binding. `{HARNESS_DIR}/planboard.md` is the short-term pointer queue with no status authority. File-native run ledgers under `{RUNS_DIR}` own only the active working set and are disposable after promotion; tables in these pages — including this one — are prose navigation, never registries.

## Where it lives

- Bodies: `docs/specs/` at the repository root, with one subdirectory per subject area (`architecture/` and `tooling/` today).
- Resolution: `.mstarc` `[config] specs_dir=docs/specs` is authoritative and skips the candidate chain; `mstar harness paths` prints the resolved `specsDir`.
- Discovery: `listDocuments` / `getDocument` in `packages/engine/src/kernel/documents.ts` read the resolved roots directly.

## Change obligations

- **Same-PR update duty.** A change that alters a path, name, default, command, or contract described in this corpus updates the affected spec in the same PR. Specs are never left describing a previous state.
- **Adding a page.** Give it a subject directory under `docs/specs/`, use the five sections in order, and link it from the index above. No registration step exists.
- **Removing a page.** Delete it instead of keeping a history directory; Git holds the history, and an ADR holds any decision worth outliving it.
- **Renaming or moving.** Fix every inbound link in the same change; the file path is the document's identity.
