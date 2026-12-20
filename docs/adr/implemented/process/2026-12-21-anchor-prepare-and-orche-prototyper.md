# ADR: Decouple Layer 3 mstar-prepare and enable upstream orchestrator Anchor Bundles with prototyper

Status: implemented — decouples `mstar-prepare` into a Layer 3 pure domain method, lets `orche` and `mgr` produce Owner-confirmed Anchor Bundles in gitignored `{NOTES_DIR}` before handoff, switches `pm`/`pm-iteration` to inherit-or-author consumers, and adds standalone prototype anchor support to `mstar verify`.
Date: 2026-12-21
Scope: `skills/mstar-prepare`, `skills/orche`, `skills/mgr`, `skills/mstar-dispatch-gates`, `skills/mstar-conventions`, `skills/mstar-roles`, `skills/mstar-phase-gates`, `skills/mstar-iteration`, `skills/mstar-harness-core`, `skills/mstar-use-cli`, `skills/mstar-verification`, `docs/runtime-reference.md`, and `.agents/skills/skills-routing-eval`.

## Problem

Upstream Goal Contract and prototype framing previously lived exclusively inside PM-owned Layer 2 preparation (`pm` and `pm-iteration`). On multi-track or UI-heavy Wishes coordinated through `orche`, this coupling produced three recurring failures:

1. **Duplicate Owner interruptions across tracks.** Every dispatched `pm` track independently ran `mstar-prepare`, forcing the Owner to re-confirm the same Goal Contract and prototype direction once per track instead of locking one shared anchor upstream before fan-out.
2. **No pre-handoff prototype loop under `orche`.** `orche` could run a read-only `wish` and then hand off, but had no authorized path to produce a bounded prototype draft in local ignored notes or delegate complex multi-screen prototyping with blind `verifier` pre-checks to `mgr`.
3. **Incomplete standalone verification anchor.** `mstar verify` supported standalone goal files (`--goal` / `--goal-file`) without `store.db` or a plan file, but had no matching prototype flags (`--prototype-revision` / `--prototype-file`), so upstream `mgr`/`drt` prototype pre-checks could not close the three-axis (`Base` / `Goal` / `Prototype`) blind verification loop.

## Decision

The harness adopts an anchor-first upstream flow while preserving the four execution identities (`orche`, `mgr`, `pm`, `drt`) and `orche`'s zero-product-write boundary:

- **Layer 3 `mstar-prepare`.** `skills/mstar-prepare/SKILL.md` declares `Lifecycle-independent (Layer 3 pure domain method)` and splits its workflow into two distinct halves:
  - **Upstream Anchor Framing** (Steps 1–5: Research, Goal Contract `rN`, Explore, Prototype `pN` via `prototyper`, Pre-impl Falsification) writing an Anchor Bundle under gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`.
  - **Downstream Plan-Lock Binding** (Step 6) where `pm` / `pm-iteration` inherit confirmed revisions by reference or run Steps 1–5 inline.
- **Anchor Bundle layout in `{NOTES_DIR}`.** Anchor Bundles reuse the existing gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/` directory alongside Lead Design notes (`goal-contract.md` @ `rN` + optional `prototypes/` @ `pN`), keeping zero new top-level harness directories and zero tracked product edits before handoff.
- **Adaptive 3-stage `orche` flow with heuristic `prototyper` auto-recommendation.** `skills/orche/references/anchor-prepare.md` adds an optional pre-handoff stage (`wish -> [anchor/prototype] -> handoff`). Visual UI, multi-track cross-surface UX, and high-ambiguity experience Wishes default-recommend `prototyper` + Anchor Bundle before `handoff`; pure docs, narrow fixes, and internal refactors skip `prototyper` with zero forced ceremony. The Owner decides whether to run or skip the stage.
- **Dual orchestration without a new identity.**
  - Simple single prototypes run directly from `orche` as a bounded writable `drt` `prototyper` (`mstar roles direct --request-kind prototype --mode writable`), strictly confined to gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` with zero tracked product edits, zero product branch, zero `store.db` rows, zero `Done`, and zero merge authority.
  - Complex multi-screen prototypes needing blind `verifier` pre-checks delegate to `mgr`, which coordinates writable `prototyper` drafts in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` plus fresh read-only `verifier` checks via standalone `mstar verify`.
- **Inherit-or-author downstream preparation.** `pm` and `pm-iteration` inherit an Owner-confirmed upstream Anchor Bundle (`goal_contract_revision`, `prototype_revision`, `prototype_confirmation: owner-confirmed`) by reference in Lead Design / launch prompts and skip duplicate Research, Goal, and Prototype interviews. When invoked standalone without an upstream Anchor Bundle, they run Layer 3 `mstar-prepare` inline unchanged. Mid-flight `rN`/`pN` revisions update the Anchor Bundle first and broadcast new revision pointers to affected `pm`/`mgr` sessions.
- **Standalone `mstar verify` prototype anchor.** `mstar verify init|packet|record` (and MCP `mstar_verify`) add optional `--prototype-revision <rev>` and `--prototype-file <abs-path>` (validated symmetrically with `--goal-file`), persisting `prototype_file` alongside `prototype_revision`. Ad-hoc mode defaults `prototype_revision` to `"ad-hoc"` when `--prototype-file` is supplied else `"N/A"`. Plan-backed runs refuse `verify.manifest-conflict` when an explicit revision conflicts with non-`"N/A"` plan frontmatter. Blind packets render `## Prototype Baseline` pointing to the revision and absolute path without inlining raw prototype source (avoiding false `verify.packet-contaminated`), and `status`/`digest.md` surface both fields.

## Alternatives considered

- **Keep `mstar-prepare` PM-only and re-interview per track.** Rejected because it multiplies Owner interruptions by the number of parallel `pm` tracks and allows divergent Goal Contracts or prototype assumptions across tracks working on the same Wish.
- **Add a 5th execution identity for upstream preparation/prototyping.** Rejected because it complicates the Layer 0 permission matrix, dispatch gates, anti-recursion rules, and host adapters when `orche` (bounded `drt` `prototyper`) and `mgr` (multi-screen prototype + blind `verifier` pre-check) already express the exact privilege boundaries.
- **Create a new top-level harness directory (such as `anchors/`) for Anchor Bundles.** Rejected because it adds another path symbol, `.gitignore` rule, and discovery contract for disposable pre-handoff notes that already fit cleanly inside gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/`.
- **Mandate `prototyper` on every Wish.** Rejected because pure-documentation edits, narrow bug fixes, and internal refactors gain nothing from a prototype draft and forcing one reintroduces unnecessary ceremony.

## Consequences

- `orche` gains one narrow write-delegation carve-out for bounded `drt` `prototyper` drafts targeting gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` only; tracked product files, branches, `store.db`, `Done`, and merge execution remain strictly outside `orche` and `mgr`.
- `skills/orche/SKILL.md` adds the disjoint closure token `anchor -> references/anchor-prepare.md`, tracked within `scripts/skill-budgets.manifest.json` while keeping all existing skill budget ceilings untouched.
- Downstream `pm`/`pm-iteration` runs handed a confirmed Anchor Bundle eliminate per-track Goal/Prototype re-interviews while standalone runs keep full inline preparation.
- Mid-flight Anchor changes require updating `{NOTES_DIR}/YYYY-MM-DD/<slug>/` and broadcasting revised `rN`/`pN` pointers so dependent plans and verification packets do not verify against stale anchors.
- Standalone `mstar verify` closes the three-axis blind verification loop for upstream prototype pre-checks and surfaces `prototype_file` consistently in manifests, packets, `status`, and `digest.md` (older manifests omit the field and read `prototype_file: null`).
- Routing behavior is regressed by four cases in `.agents/skills/skills-routing-eval/assets/routing-evals.json` (UI/multi-track `orche` recommends `prototyper`; pure-docs/refactor `orche` skips it; `pm` inherits confirmed Anchor; standalone `pm` runs inline `mstar-prepare`), replacing four redundant `pm-iteration` variants to keep the corpus at 40 cases.
