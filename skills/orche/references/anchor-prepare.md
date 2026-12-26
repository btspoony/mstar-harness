# Anchor and prototype preparation (optional pre-handoff)

`wish -> [anchor/prototype] -> handoff`: read-only `wish` produces an Owner-confirmed **Anchor Bundle** in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`; `handoff` fans out to `pm`/`pm-iteration`/`mgr`.

## When to trigger (heuristic recommendation)

| Wish profile | Recommendation | Pre-handoff artifact |
|---|---|---|
| Visual UI, multi-track cross-surface UX, or high-ambiguity experience | `prototyper` + Anchor Bundle before `handoff` | `goal-contract.md` (`rN`) + interactive/visual `prototypes/` (`pN`) |
| Open behavioral contract or CLI UX with competing interaction models | Lightweight Goal Contract + text/transcript trial | `goal-contract.md` (`rN`) + optional `prototypes/` preview (`pN`) |
| Pure docs, narrow fixes, internal refactors | Skip `prototyper`; zero ceremony | Straight from `wish` to `handoff` |

Owner may run/skip. Method: `mstar-prepare`; role craft: `mstar-roles/references/prototyper.md`.

## Dual orchestration

1. **Simple prototype (`orche` -> `drt`):** one bounded writable `drt` `prototyper` (`mstar roles direct --request-kind prototype --mode writable`) in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; no product/branch/`store.db` writes, Done/merge.
2. **Complex prototype + blind pre-check (`orche` -> `mgr`):** delegate Anchor dir. `mgr` drafts in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; blind `verifier` runs standalone `mstar verify` (`--goal-file`, `--prototype-file`, `--prototype-revision`, `## Prototype Baseline` pointer only, no raw source). Resolve memos after bump/re-verify; digest only, no code/`store.db` edits.
   - Record pre-impl prototype issues as `--verdict prototype-drift` (not `impl-drift`); other canonical verdicts: `on-track`, `goal-or-assumption-break`, `evidence-missing`.

## Anchor Bundle contract

- `goal-contract.md` (`r1`, `r2`, ...) — actor, costly moment, before/after, exclusions, falsifiers; prose in `process_lang`.
- `prototypes/` (`p1`, optional `p2` max) — single-file core journey in the decided interaction model; avoid 95KB+ over-design; label simulations/trade-offs.
- Record confirmed `rN`/`pN`, `process_lang`, source (`owner-confirmed`); silence/older approval leaves it unconfirmed.

## Feedback loop and mid-flight revision broadcast

- **Pre-handoff (`p1 -> optional p2`):** preview/open decisions to Owner; feedback to the same seat; keep decisions, bump `pN`, re-confirm before `handoff`. One fix round max; then Owner preview or advisory residuals, no `p3`/`p4`. Blocking: broken JS/scripts, blank canvas/render failure, missing core journey, external URLs/CDN/remote fonts, security/`SecurityError`. Cosmetic: untranslated labels, small overflow, missing non-core affordances (e.g. pop-out) are advisory only; no preview block or fix round.
- **Mid-flight revision (`r1->r2` / `p1->p2`):** post-`handoff`, update bundle, bump `rN`/`pN`, broadcast pointers + delta to affected `pm`/`mgr` for plan/packet re-binding.
- **Owner preview (default).** In an Owner-facing session (never a short-lived subagent) with CLI reachable, run `mstar-harness view serve --target <selector>` in background. Reuse only a listener reachable this session whose target/config covers bundle/settings (target, bind, lang, read-only, trust-proxy); else start one. `--bind tailscale` on Tailscale `100.64.0.0/10`/remote (else `127.0.0.1`), `--lang <zh|en>` matching Owner; lead with tokenized workbench URL, raw path second.
- Stop after Owner confirmation/close. Raw path only if CLI/port unavailable (state why). Receipts: `mstar-harness view decisions` (`owner-decisions.md` append-only, no `store.db`).

## Handoff outputs

Pass `anchor_dir`, `goal_contract_path`@`rN`, `prototype_path`@`pN` (if any), `process_lang` (`zh|en|auto`) to Lead Design/launch prompts (`references/wish-handoff.md`, `references/dispatch.md`); `pm`/`pm-iteration` inherit without re-interview.
