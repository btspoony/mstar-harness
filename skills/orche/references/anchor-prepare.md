# Anchor and prototype preparation (optional pre-handoff)

Adaptive 3-stage flow: `wish -> [anchor/prototype] -> handoff`. `wish` stays read-only; this stage produces an Owner-confirmed **Anchor Bundle** inside gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}` before `handoff` fans out to `pm`, `pm-iteration`, or `mgr`.

## When to trigger (heuristic recommendation)

| Wish profile | Recommendation | Pre-handoff artifact |
|---|---|---|
| Visual UI, multi-track cross-surface UX, or high-ambiguity experience | Default-recommend `prototyper` + Anchor Bundle before `handoff` | `goal-contract.md` (`rN`) + interactive/visual `prototypes/` (`pN`) |
| Open behavioral contract or CLI UX with competing interaction models | Recommend lightweight Goal Contract + concrete text/transcript trial | `goal-contract.md` (`rN`) + optional `prototypes/` preview (`pN`) |
| Pure docs, narrow fixes, or internal refactors | Skip `prototyper` (zero forced ceremony) | Proceed straight from `wish` to `handoff` |

Owner decides whether to run or skip this stage. Layer 3 method details live in `mstar-prepare`; role craft lives in `mstar-roles/references/prototyper.md`.

## Dual orchestration

1. **Simple single prototype (`orche` -> bounded `drt`):** dispatch one bounded writable `drt` `prototyper` (`mstar roles direct --request-kind prototype --mode writable`). Scope its writes strictly to gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` (zero tracked product edits, zero product branch, zero `store.db` rows, zero Done or merge).
2. **Complex multi-screen prototype + blind `verifier` pre-check (`orche` -> `mgr`):** delegate to `mgr` with the Anchor dir. `mgr` runs `prototyper` drafts in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` plus fresh blind `verifier` pre-checks via standalone `mstar verify` (`--goal-file`, `--prototype-file`, `--prototype-revision`, `## Prototype Baseline` pointer only, no raw source). Record pre-impl prototype issues as `--verdict prototype-drift` (not `impl-drift`), resolving the memo after bumping `pN` and re-verifying; return a digest without editing code or `store.db`.

## Anchor Bundle contract

- `goal-contract.md` — versioned `r1`, `r2`, ... capturing actor, costly moment, observable before/after, exclusions, and falsifiers.
- `prototypes/` — versioned `p1`, `p2`, ... holding the smallest trial (HTML, markdown, transcript, or state model) plus simulation labels and open trade-offs.
- Record the exact confirmed revisions (`rN`, `pN`) and confirmation source (`owner-confirmed`). Silence or approval of an older revision leaves the current revision unconfirmed.

## Feedback loop and mid-flight revision broadcast

- **Pre-handoff loop (`p1 -> p2 -> confirmed pN`):** present the preview and open decision to the Owner; route feedback back to the same `prototyper` (or `mgr`), keep prior decisions, bump the revision, and re-confirm the exact new revision before `handoff`.
- **Mid-flight revision (`r1->r2` / `p1->p2`):** if the Owner changes a goal or prototype after `handoff`, update the Anchor Bundle first, bump `rN`/`pN`, and broadcast the exact new revision pointers and delta to every affected `pm` / `mgr` session over the active channel so dependent plans and verification packets re-bind before resuming affected work.

## Handoff outputs

Pass absolute `anchor_dir`, `goal_contract_path` @ `rN`, and (when present) `prototype_path` @ `pN` into Lead Design and launch prompts (`references/wish-handoff.md`, `references/dispatch.md`). Downstream `pm` / `pm-iteration` inherit confirmed revisions by reference instead of re-interviewing the Owner.
