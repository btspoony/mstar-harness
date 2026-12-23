---
name: mstar-use-cli
description: "Use when choosing, running or interpreting `mstar`/`mstar-harness` CLI commands: family selection, semantic preconditions (control root, cwd, identity, revision/token), exit codes and refusal codes."
---

# CLI contract (`mstar-use-cli`)

The CLI is the harness's machine surface: gates, coordination writes and validators sit behind it. This skill is the index that says **which family answers a task, what must be true before running it, in what order a sequence goes, and how to read the answer**.

It is deliberately silent in one direction. Command help is generated from the same source that parses the arguments, so it is the only non-drifting owner of flags, option wording and argument shapes. Help cannot express cross-command choice, preconditions, sequence order or refusal meaning — those are what this skill owns.

## Load Order

Lifecycle-independent (Layer 3 pure domain method). Load on demand after the owning topical or method skill when running or interpreting `mstar` / `mstar-harness` commands; read `mstar-harness-core` only on demand for lifecycle or authorization conflict. Add `mstar-host` only when host tool shapes decide launch behavior; without a CLI there is no execution route; managed execution needs a reachable engine, so install/bootstrap it and re-run the refused verb instead of reconstructing the write by hand.

## Scope

Load when:

- a CLI command must be run, or output from one must be interpreted;
- a topical skill's engine-check callout pointed here;
- an exit 1 / 2 came back and its meaning is unclear, or a command refused for a reason that looks like a missing precondition;
- a decision is needed between families (read a row, close a lifecycle, register a document, land a report, check a worktree);
- a coordinated action must be written under its current actor/state and numeric revision or execution-token contract.

Do not load for:

- installation, host bootstrap, per-host config — `INSTALL.md` plus `mstar-host`;
- flags, option wording, per-command argument shapes — the CLI help owns them;
- field schemas (`mstar-artifacts`), iteration phase semantics (`mstar-iteration`), checkout rules (`mstar-branch-worktree`), role preset decisions (`mstar-roles`);
- slash commands (`/amazing-audit`, `/amazing-wish`, …). They ship with the host plugin, not the CLI binary; their owning skills (`mstar-audit`, `mstar-wish`, …) hold their contracts.

## Workflow

### 1. Task → command family

Start with the intended ordinary action, not a universal preflight chain. The CLI publishes each command's owning skill (`details.skill` on refusals; `Skill:` in `--help`). Full task→family table, retired-verb map, and notes → **`references/task-family-index.md`**. Validator/lint families → `references/checks-and-lints.md`.


### 2. Conflict diagnostics (not a preflight chain)

Use `references/preconditions.md` when the intended verb refuses for a required fact. The refusal's grouped facts identify the one genuinely missing or conflicting input — ambiguous root/target, foreign live holder, unavailable authorization; supply a real competing choice or the owner's authorization evidence only for those. On plan mutations the derived session binding and token need no separate read, while the caller's independently acquired identity and the caller-owned operation id stay required on every active write; workflow-level active writes and a fresh active bind state the scope's full execution token themselves. A stale explicit token requires a fresh read; recorded byte versions impose no replacement constraint. Do not make `persist` or rebind a routine prerequisite for an ordinary lifecycle action. A refusal's commit state is action-local: read the receipt to learn what committed — the engine's coordinated plan-route refusals are transactional (no row, receipt or counter change), and an action-local partial receipt records its applied components — then replay only the documented remaining action. Repeated refusal is not a diagnostic method — the friction budget and its stop point are owned by **`mstar-harness-core`** § 定向执行与验证边界.

### 3. Lifecycle shape

The primary coordinator's prepare/progress/complete verbs replace ownership-transfer completion, writing Done/evidence/ownership atomically with idempotent replay. Verb shapes, route rules, and recovery → `references/plan-and-workflow.md`.

## Decision Rules

- **The command→skill pointer is published by the CLI.** It is derived from the command definitions (`details.skill` on refusals, a `Skill:` line in CLI help); do not restate the mapping in this skill or any document.
- **Canonical binary is `mstar-harness`.** `mstar` shares its bin namespace with an unrelated npm package: outside harness installs, a package runner resolves `mstar` to that tool, and global co-install overwrites the shim (last install wins). Prefer `mstar-harness` in scripts, CI, and copyable snippets.
- **Review workbench (`view`).** Owner-facing session (never short-lived subagent) with CLI reachable: proactively start `mstar-harness view serve --target <selector>` as default Owner preview/decision surface; never raw prototype URL alone or asking first. `--target` accepts bundle id, relPath, unique title, or view-root file path; `--file <subPath>` opens a file (invalid, `.json`, or missing `--target` refuses `view.file-not-found`). Under `--target`, `serve` prints `/p/<root>/<encoded-relPath>` deeplinks (`302` strips `token`, keeps params) with 6-route isolation (`403 view.target-out-of-scope`) and scoped SSE. Reuse an active listener only if reachable in this session and its target/config includes the requested bundle (target, file, bind, lang, read-only, trust-proxy), else start one; `--bind tailscale` on Tailscale/remote else `127.0.0.1`, `--lang <zh|en>` (or `auto` via prefs); lead with tokenized workbench URL; stop the listener after confirm/close. `serve` reads `notes`/`iterations`/`evidence` (no `store.db`); `view decisions` covers `notes`/`evidence` pending-only `data.decisions` (no `iterations`/`allDecisions`) plus `records` (`receiptId`, `decisionId`) unless `--pending`; `--harness` picks root; Revise supersedes latest receipt; no authority.
- **Exit codes: `0` ok, `1` engine refusal, `2` usage.** `0` includes idempotent no-ops and read-only reads. `1` carries a stable machine code; a refused call's commit state is action-local and stated by its receipt. `2` is a usage error — unknown flag, missing required argument or option, malformed or relative path where an absolute one is required, unreadable payload.
- **Flags come from the CLI help, never from this skill.** Run the group help, or the verb help, before guessing an option; the group help is also the authority for which verbs exist at all.
- **Verification (`verify`).** Pass `--base-status <captured|feature-absent|not-applicable>` and `--base-reason <text>` on Base-first runs. Under `visual`, `verify packet` refuses `verify.base-missing` without Base or `feature-absent`+reason; `verify` refuses `verify.invalid-input` for any observation/report path inside `{SDD_DIR}/` (use `{HARNESS_DIR}/evidence/<workflow-id>/`). Flags live in help.
- **Refusal semantics are action-local.** Read the receipt rather than assuming commit state. Coordinated plan-route writes refuse transactionally (no row/receipt/counter change; recover by reading state, not undoing). On documented partial application, committed components stay committed; replay only the remaining action named in the receipt. Refresh a stale explicit token by re-reading the scope; there is no force/replace/takeover flag.
- Evidence digests record provenance, not immutable report bytes. Explanatory report edits need no hash repair or resealing; semantic QC/PM Acceptance, source proof and evidence-path rules still apply. No ownership-transfer repair action remains.
- **Streams are per command and mode — observe, never infer.** Machine output (`--json`, or machine verbs like `persist get`) writes to **stdout**, including refusals. Human success is usually one stdout line (`<path>: OK`, `host: <id>`), though some verbs use stderr; usage errors and most refusals go to **stderr**, and one command may split stdout rows with a stderr headline. Exit code is the verdict; empty stdout alone is not failure.
- **The CLI you run may lag the source you read.** Global installs run the published build; workspace entries run built output until rebuilt. Install/setup health proves neither — rebuild or re-resolve when results contradict source, and check generated bundles too.
- **Never write a lifecycle state or a lease by editing a document.** Done and lease release go through the completion verb; the protected coordination documents refuse direct writes by design.
- **Never hand coordinator context to a leaf:** session references/envelopes, CAS tokens and operation IDs stay with the primary PM; leaf tasks carry only owned scope/paths/evidence.
- **Never substitute recovery for resume or resume for recovery.** A resume is read-only; a stopped owner is replaced only by the recovery verb that owns the current authority.
- **A validator's `OK` is a statement about its own contract only.** Exit 0 means no violations of that check — not that the content is correct, complete or current.

## Evidence

A CLI claim is proven when:

- the command was actually run, or the result is a machine object a command produced this round — not a recollection of documentation;
- the exit code matches the family contract, and a `1` is reported with its stable code and message;
- preconditions were explicit: absolute paths, an explicit root wherever discovery is ambiguous, the transport's authority stated (an independently acquired identity with a session reference on the active route — on plan mutations the engine derives the caller-owned binding and the current token, while workflow-level writes and a fresh active bind state the scope's full token), and any explicitly supplied token held only as a fresh constraint;
- no refusal was retried with a stale token — a stale explicit token was refreshed by re-reading the addressed scope;
- commands quoted in a plan, report or handoff are re-runnable as written, with real absolute paths or visibly-marked placeholders;
- for a validator, the cited check is the one that covers the claim being made.

## References

| Open | When |
|---|---|
| `references/plan-and-workflow.md` | plan / workflow families: verb and role boundaries, refusal codes, JSON envelopes, the completion sequence, the CAS read-modify-write shape |
| `references/status-and-registers.md` | ACTIVE store authority, lifecycle close, issue store and read-only historical status/snapshot inputs; authorization and native database recovery |
| `references/checks-and-lints.md` | validators, lints, and probes (`pr checks`, `roles dispatch`): scope, owner, exit codes |
| `references/preconditions.md` | harness-root resolution, control root vs feature worktree, neutral cwd, session identity, tokens, and how each missing precondition presents itself |

Command help is the flag reference. Installation and host setup live in `INSTALL.md` and `mstar-host`.
