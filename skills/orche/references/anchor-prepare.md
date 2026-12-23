# Anchor and prototype preparation (optional pre-handoff)

Adaptive 3-stage flow: `wish -> [anchor/prototype] -> handoff`. `wish` stays read-only; produces an Owner-confirmed **Anchor Bundle** in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}` before `handoff` fans out to `pm`/`pm-iteration`/`mgr`.

## When to trigger (heuristic recommendation)

| Wish profile | Recommendation | Pre-handoff artifact |
|---|---|---|
| Visual UI, multi-track cross-surface UX, or high-ambiguity experience | Default-recommend `prototyper` + Anchor Bundle before `handoff` | `goal-contract.md` (`rN`) + interactive/visual `prototypes/` (`pN`) |
| Open behavioral contract or CLI UX with competing interaction models | Recommend lightweight Goal Contract + concrete text/transcript trial | `goal-contract.md` (`rN`) + optional `prototypes/` preview (`pN`) |
| Pure docs, narrow fixes, or internal refactors | Skip `prototyper` (zero forced ceremony) | Proceed straight from `wish` to `handoff` |

Owner decides whether to run or skip this stage. Layer 3 method details in `mstar-prepare`; role craft in `mstar-roles/references/prototyper.md`.

## Dual orchestration

1. **Simple single prototype (`orche` -> bounded `drt`):** dispatch one bounded writable `drt` `prototyper` (`mstar roles direct --request-kind prototype --mode writable`) scoped to gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` (zero product edits, branch, `store.db` rows, Done/merge).
2. **Complex multi-screen prototype + blind `verifier` pre-check (`orche` -> `mgr`):** delegate with the Anchor dir. `mgr` runs `prototyper` drafts in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/` and blind `verifier` pre-checks via standalone `mstar verify` (`--goal-file`, `--prototype-file`, `--prototype-revision`, `## Prototype Baseline` pointer only, no raw source), resolving memos after bumping `pN` and re-verifying; return a digest without editing code or `store.db`.
   - Record pre-impl prototype issues as `--verdict prototype-drift` (not `impl-drift`); other canonical verdicts: `on-track`, `goal-or-assumption-break`, `evidence-missing`.

## Anchor Bundle contract

- `goal-contract.md` — versioned `r1`, `r2`, ... capturing actor, costly moment, observable before/after, exclusions, and falsifiers.
- `prototypes/` — versioned `p1`, `p2`, ... holding the smallest trial (HTML, markdown, transcript, or state model) plus simulation labels and trade-offs.
- Record exact confirmed revisions (`rN`, `pN`) and source (`owner-confirmed`). Silence or older-revision approval leaves the current unconfirmed.

## Feedback loop and mid-flight revision broadcast

- **Pre-handoff loop (`p1 -> p2 -> confirmed pN`):** present preview and open decisions to the Owner; route feedback to the same seat, keep decisions, bump `pN`, re-confirm before `handoff`.
- **Mid-flight revision (`r1->r2` / `p1->p2`):** on post-`handoff` changes, update the bundle, bump `rN`/`pN`, and broadcast revision pointers + delta to affected `pm`/`mgr` sessions so plans and packets re-bind.
- **Owner preview (default).** In an Owner-facing session (never a short-lived subagent) with CLI reachable, proactively start `mstar-harness view serve --target <selector>` in the background for Owner review; reuse an active listener for the harness root when reachable in the current session, else start one. Use `--bind tailscale` on Tailscale `100.64.0.0/10`/remote sessions (else loopback `127.0.0.1`), `--lang <zh|en>` matching Owner language; lead with the tokenized workbench URL, raw path second.
- Stop the listener after Owner confirmation or close. Fall back to raw path only when CLI or port binding is unavailable (state why). Read receipts via `mstar-harness view decisions` (`owner-decisions.md` append-only, no `store.db`).

## Handoff outputs

Pass absolute `anchor_dir`, `goal_contract_path` @ `rN`, and (when present) `prototype_path` @ `pN` to Lead Design and launch prompts (`references/wish-handoff.md`, `references/dispatch.md`). `pm` / `pm-iteration` inherit confirmed revisions instead of re-interviewing Owner.
