# Anchor and prototype preparation (optional pre-handoff)

`wish -> [anchor/prototype] -> handoff`: `wish` yields an Owner-confirmed **Anchor Bundle** in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`; `handoff` targets `pm`/`pm-iteration`/`mgr`. Decisions → `mstar-prepare/references/decision-bundle.md`.

## When to trigger (heuristic recommendation)

| Wish profile | Recommendation | Pre-handoff artifact |
|---|---|---|
| Visual UI, multi-track UX, high ambiguity | `prototyper` + Anchor Bundle pre-`handoff` | `goal-contract.md` (`rN`) + interactive/visual `prototypes/` (`pN`) |
| Open behavioral/arch/CLI proposals | Anchor Bundle + decisions | `goal-contract.md` (`rN`, `decisions[]`) + optional `prototypes/` |
| Pure docs, narrow fixes, or internal refactors | Skip `prototyper` | Straight to `handoff` (`goal-contract.md` if Owner decides) |

Owner may run/skip. Method: `mstar-prepare`; craft: `mstar-roles/references/prototyper.md`.

## Dual orchestration

1. **Simple single prototype (`orche` -> bounded `drt`):** one bounded writable `drt` `prototyper` (`mstar roles direct --request-kind prototype --mode writable`) in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; no product/branch/run-ledger writes or Done/merge.
2. **Complex multi-screen prototype + blind `verifier` pre-check (`orche` -> `mgr`):** `Mgr` drafts in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; owning `mgr` runs standalone `mstar verify init --run <id>` and `mstar verify status --run <id>` and the blind `verifier` judges it (`--goal-file`, `--prototype-file`, `--prototype-revision`, `## Prototype Baseline` pointer only, no raw source). Memos: bump/re-verify; digest, no code/run-ledger edits.
   - Pre-impl issues: `--verdict prototype-drift` (not `impl-drift`); canonical: `on-track`, `goal-or-assumption-break`, `evidence-missing`.

## Anchor Bundle contract

- `goal-contract.md` (`r1`, `r2`, ...) — actor, costly moment, before/after, exclusions, falsifiers; `process_lang`.
- `prototypes/` (`p1`, optional `p2` max) — single-file core journey in the decided interaction model; avoid 95KB+ over-design; label simulations/trade-offs.
- Record confirmed `rN`/`pN`, `process_lang`, source (`owner-confirmed`); silence/older approval unconfirmed.

## Feedback loop and mid-flight revision broadcast

- **Pre-handoff loop (`p1 -> p2 -> confirmed pN`, capped at `p1 -> optional p2`):** preview decisions to Owner; same-seat feedback; keep decisions, bump `pN`, re-confirm before `handoff`. One fix round max; then Owner preview/advisory residuals, no `p3`/`p4`. Blocking: broken JS/scripts, blank canvas, missing core journey, external URLs/CDN/fonts, security/`SecurityError`. Cosmetic: untranslated labels, overflow, missing non-core affordances are advisory
- **Mid-flight (`r1->r2` / `p1->p2`):** post-`handoff`, update bundle, bump `rN`/`pN`, broadcast to `pm`/`mgr`; `mstar verify init` permits forward revision advance and refuses backward (`verify.manifest-conflict`), stamping attempts so prior-revision passes invalidate.
- **Owner preview (default).** In any Owner-facing session (never short-lived subagent) with CLI reachable, author `goal-contract.md` (`decisions[]`) and start `mstar-harness view serve --target <selector>` in background; reuse a listener only if reachable this session and its config includes the requested bundle, else start one. Use `--bind tailscale` on Tailscale `100.64.0.0/10`/remote (else `127.0.0.1`), `--lang <zh|en>`; lead with tokenized workbench URL.
- Stop the listener after confirmation or close. Fall back to raw path only when CLI or port binding is unavailable (state why). Receipts: `mstar-harness view decisions` (`owner-decisions.md` append-only).

## Handoff outputs

Pass `anchor_dir`, `goal_contract_path`@`rN`, `prototype_path`@`pN` (if any), `process_lang` (`zh|en|auto`) to Lead Design/launch prompts (`references/wish-handoff.md`, `references/dispatch.md`); `pm`/`pm-iteration` inherit without re-interviewing.
