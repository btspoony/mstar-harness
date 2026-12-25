---
name: mstar-man
description: "Use when an operator asks how Morning Star works, which entry or skill fits a task, how to troubleshoot a run, or which CLI/MCP command answers a need. Read-only manual and router; excludes executing the underlying task."
---

# Morning Star Manual (`mstar-man`)

State-aware, read-only manual and entry router for Morning Star 6.0. Routes questions to the owning skill, doc, or CLI/MCP contract with at most one copy-ready prompt.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand from the calling identity; read `mstar-harness-core` only on demand for a lifecycle or authorization conflict. Source files own details and win whenever they disagree with this map.

## Workflow

1. **Infer the need.** Classify the message as setup, choosing an entry or skill, close-call disambiguation, troubleshooting a run, or CLI/MCP lookup. Ask at most one short clarifying question (multiple-choice when supported) only when the need stays ambiguous. If the message actually asks for work rather than help, hand straight off to the owning entry instead of stalling at help.
2. **Probe workspace state only when it changes the answer.** Run read-only checks relevant to the question: `mstar-harness harness paths --check` (path ownership), `mstar-harness doctor --target <host>` (install/version health), and `mstar-harness status validate` (ACTIVE execution authority). Note `mstar` is the short alias for `mstar-harness`. If the CLI binary is absent, state that plainly and continue from on-disk skills and docs.
3. **Read the authoritative source before quoting.** Open the target skill or run `mstar-harness <family> --help` / `mstar-harness schema --command <id>` before citing flags, options, or rules.
4. **Reply concisely and stop.** Lead with the answer, include at most one copy-ready example prompt in a fenced block, and cite exact skill or doc pointers. For a help question, stop after the reply without starting delivery, audits, or edits.

## Entry & Skill Map

| Layer | Entry / Skill | When to use |
| --- | --- | --- |
| Layer 0 | `orche` | Cross-session supervision, launching/patrolling/relaying `pm`/`mgr`/`drt`, `wish`/`handoff` |
| Layer 0 | `mgr` | Non-delivery orchestration lead for multiple `drt` seats (shadow verify, adversarial proof-by-run, blind arena, TSV trail, audits, cross-repo research) |
| Layer 0 | `pm` | `pm` identity (via `pm` entry): single-plan or hotfix delivery (plan → SDD → QC → Acceptance → PR) |
| Layer 0 | `pm-iteration` | `pm` identity (via `pm-iteration` entry, not a separate identity): multi-plan iteration, layer PRs, Close Out |
| Layer 0 | `drt` | Leaf runtime + direct single-seat unit entry, zero delegation; no plan row, Done, or delivery |
| Direct | `/amazing-help`, `/amazing-impact-check`, `/amazing-perf-check`, `/amazing-wish`, `/amazing-audit`, `/amazing-pr-review`, `/amazing-test-audit`, `/amazing-e2e-check` | Scoped direct command entry for manual routing, blast-radius proof, perf vetting/forensics, wish analysis, codebase/PR/test audit, or explicitly authorized E2E |
| Direct | `/codebase-arch-governance`, `/codebase-comment-cleanup`, `/codebase-test-rebalance`, `/codebase-skills-improve` | Direct governance, comment-cleanup, test-rebalance, and skill-corpus improvement sweeps |
| Layer 3 | `mstar-blast-radius` | Non-grep change impact analysis and executable safety proof for a diff |
| Layer 3 | `mstar-perf` | Performance measurement vetting, trace/live forensics, and metric-driven hillclimb |
| Layer 3 | `mstar-audit`, `mstar-wish`, `mstar-solution-options`, `mstar-prepare` | Read-only audits, 10x/100x framing, owner-choice options, and Layer 3 outcome framing |
| Layer 3 | `mstar-verification`, `mstar-e2e`, `mstar-coding-behavior`, `mstar-prose`, `mstar-skill-authoring` | Evidence judgment, authorized external E2E, engineering discipline, HEAD-resolvability prose check, and skill authoring |
| Layer 3 | `mstar-design-md`, `mstar-design-system`, `mstar-doc-corpus`, `mstar-knowledge`, `mstar-feedback`, `mstar-collaboration`, `mstar-pr-loop`, `mstar-conventions`, `mstar-use-cli` | Design tokens/parity, corpus layers, knowledge capture, sanitized feedback, issue/milestone collaboration, explicit PR review→fix loop, path symbols, and CLI contracts |
| Auxiliary | `grill-me`, `bro`, `ketchup`, `reframe`, `sharpen`, `teach`, `technical-writing`, `unslop`, `why` | Bundled interactive interview, plain-language restatement, chat catch-up, expert-vocabulary reframing, prompt deepening, plain-language code/change walkthrough, layered tech writing, AI-tell removal, and design-rationale lookup |

For any skill directory absent from the table, read its frontmatter `description` and route from the source.

## Close-call Disambiguation

| Pair | Difference |
| --- | --- |
| `pm` vs `pm-iteration` | `pm` delivers one plan or hotfix. `pm-iteration` drives multi-plan iterations with stacked layer PRs and Workflow Close Out. |
| `orche` vs `mgr` | `orche` supervises cross-session leads and relays Owner decisions across `pm`/`mgr`/`drt`. `mgr` runs non-delivery multi-`drt` work (shadow checks, audits, research) with no product-branch edits or merges. |
| `drt` vs `/amazing-*` vs `/codebase-*` | `drt` runs any bounded single-seat unit directly. `/amazing-*` enters named analysis/audit/E2E verbs. `/codebase-*` runs named repo-maintenance sweeps. |
| `mstar-wish` vs `mstar-solution-options` vs `grill-me` | `mstar-wish` frames a 10x/100x hypothesis and cheapest falsifier. `mstar-solution-options` lays out 1–3 owner-choice implementation tiers. `grill-me` interviews branch-by-branch to stress-test a plan or design. |
| `mstar-audit` vs `mstar-blast-radius` | `mstar-audit` surveys a codebase, PR, test suite, skill corpus, or prompt surface for findings. `mstar-blast-radius` traces breakage outside a change and proves the load-bearing safety fact by running real code. |
| `mstar-prose` vs `unslop` | `mstar-prose` checks HEAD resolvability (dead citations, PR vantage, narration, hedges). `unslop` cuts AI phrasing tells from prose. |
| `teach` vs `why` | `why` returns cited rationale and tradeoffs for why code or a threshold exists. `teach` walks through how a change, module, or subsystem works in plain language. |
| `ketchup` vs `orche` channel report | `ketchup` catches the operator up on this single chat since their last message. An `orche` channel report relays live cross-session lead state across `mux` carriers. |
| `mstar-perf` vs `mstar-verification` | `mstar-perf` vets benchmark claims, runs forensics, and drives metric hillclimbs. `mstar-verification` collects or independently judges functional/visual evidence across product surfaces. |

## Decision Rules

- **Source wins over map.** Read the target skill, command help, or `mstar-harness schema --command <id>` before quoting flags or contracts.
- **Read-only manual boundary.** Help questions produce an answer, pointers, and at most one copy-ready prompt; execution waits for the operator's follow-up prompt.
- **Work requests bypass help.** When a message explicitly asks to build, fix, audit, or review, load the owning entry directly and proceed under its rules.
- **Troubleshooting routes to the table.** For runtime errors, refusals, drift failures, or stalled runs, open `references/troubleshooting.md`.
- **Canonical binary.** Prefer `mstar-harness` in copy-ready commands; mention `mstar` only as the short alias (`mstar-use-cli` § Decision Rules).

## Evidence

- The user's need was classified (or clarified once) and matched to an owning entry/skill.
- State-dependent claims cite real read-only probe output (or state that the CLI is unavailable).
- Cited flags and schemas were read from the current skill or `--help` / `schema --command <id>` output.
- The reply stays concise, delivers at most one copy-ready prompt, and leaves the underlying task unexecuted on help questions.

## References

| When | Open |
| --- | --- |
| Direct `/amazing-help` read-only task card | `references/command-entries/amazing-help.md` |
| Troubleshooting missing `.mstar/`, worktree refusals, drift/lint failures, missing `orche` channel, verification warnings, stalled PR loops, or version drift | `references/troubleshooting.md` |
| Lifecycle authority, global index, and standalone contract | `mstar-harness-core` |
| CLI command families, exit codes, and refusal codes | `mstar-use-cli` (`mstar-use-cli/references/checks-and-lints.md`) |
| Four-identity permission matrix and delegation boundaries | `mstar-dispatch-gates` |
| Host detection, entry spelling, and skill-root resolution | `mstar-host` |
