# Anchor and prototype preparation (optional pre-handoff)

`wish -> [anchor/prototype] -> handoff`: read-only `wish` yields an Owner-confirmed **Anchor Bundle** in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`; `handoff` targets `pm`/`pm-iteration`/`mgr`.

## When to trigger (heuristic recommendation)

| Wish profile | Recommendation | Pre-handoff artifact |
|---|---|---|
| Visual UI, multi-track UX, high ambiguity | `prototyper` + Anchor Bundle pre-`handoff` | `goal-contract.md` (`rN`) + interactive/visual `prototypes/` (`pN`) |
| Open behavioral/CLI UX, competing models | Lightweight Goal Contract + text/transcript | `goal-contract.md` (`rN`) + optional `prototypes/` preview (`pN`) |
| Pure docs, narrow fixes, or internal refactors | Skip `prototyper` (zero forced ceremony) | Proceed straight from `wish` to `handoff` |

Owner may run/skip. Method: `mstar-prepare`; craft: `mstar-roles/references/prototyper.md`.

## Dual orchestration

1. **Simple single prototype (`orche` -> bounded `drt`):** one bounded writable `drt` `prototyper` (`mstar roles direct --request-kind prototype --mode writable`) in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; no product/branch/`store.db` writes or Done/merge.
2. **Complex multi-screen prototype + blind `verifier` pre-check (`orche` -> `mgr`):** Delegate Anchor dir. `Mgr` drafts in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; blind `verifier` runs standalone `mstar verify` (`--goal-file`, `--prototype-file`, `--prototype-revision`, `## Prototype Baseline` pointer only, no raw source). Memos: bump/re-verify; digest, no code/`store.db` edits.
   - Pre-impl issues: `--verdict prototype-drift` (not `impl-drift`); canonical: `on-track`, `goal-or-assumption-break`, `evidence-missing`.

## Anchor Bundle contract

- `goal-contract.md` (`r1`, `r2`, ...) — actor, costly moment, before/after, exclusions, falsifiers; `process_lang`.
- `prototypes/` (`p1`, optional `p2` max) — single-file core journey in the decided interaction model; avoid 95KB+ over-design; label simulations/trade-offs.
- Record confirmed `rN`/`pN`, `process_lang`, source (`owner-confirmed`); silence/older approval unconfirmed.

## Feedback loop and mid-flight revision broadcast

- **Pre-handoff loop (`p1 -> p2 -> confirmed pN`, capped at `p1 -> optional p2`):** preview/open decisions to Owner; feedback to same seat; keep decisions, bump `pN`, re-confirm before `handoff`. One fix round max; then Owner preview or advisory residuals, no `p3`/`p4`. Blocking: broken JS/scripts, blank canvas/render failure, missing core journey, external URLs/CDN/remote fonts, security/`SecurityError`. Cosmetic: untranslated labels, small overflow, missing non-core affordances (e.g. pop-out) are advisory only; no preview block/fix round.
- **Mid-flight (`r1->r2` / `p1->p2`):** post-`handoff`, update bundle, bump `rN`/`pN`, broadcast pointers/delta to `pm`/`mgr`.
- **Owner preview (default).** In an Owner-facing session (never short-lived subagent) with CLI reachable, proactively start `mstar-harness view serve --target <selector>` in the background for review; reuse an active listener only if reachable this session and its target/config includes the requested bundle and needed settings (target, bind, lang, read-only, trust-proxy), else start one. Use `--bind tailscale` on Tailscale `100.64.0.0/10`/remote (else loopback `127.0.0.1`), `--lang <zh|en>` matching Owner language; lead with the tokenized workbench URL, raw path second.
- Stop the listener after Owner confirmation or close. Fall back to raw path only when CLI or port binding is unavailable (state why). Receipts via `mstar-harness view decisions` (`owner-decisions.md` append-only, no `store.db`).

## Handoff outputs

Pass `anchor_dir`, `goal_contract_path`@`rN`, `prototype_path`@`pN` (if any), `process_lang` (`zh|en|auto`) to Lead Design/launch prompts (`references/wish-handoff.md`, `references/dispatch.md`); `pm`/`pm-iteration` inherit without re-interviewing.
