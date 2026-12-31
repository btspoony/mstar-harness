# Anchor and prototype preparation

`wish -> [anchor/prototype] -> handoff`: `wish` yields an Owner-confirmed **Anchor Bundle** in `{NOTES_DIR}/YYYY-MM-DD/<slug>/{goal-contract.md, prototypes/}`; `handoff` targets `pm`/`pm-iteration`/`mgr`. Decisions → `mstar-prepare/references/decision-bundle.md`.

## When to trigger (heuristic)

| Wish profile | Recommendation | Pre-handoff artifact |
|---|---|---|
| Visual UI, multi-track UX, high ambiguity | `prototyper` + Anchor Bundle pre-`handoff` | `goal-contract.md` (`rN`) + interactive/visual `prototypes/` (`pN`) |
| Open behavioral/arch/CLI proposals | Anchor Bundle + decisions | `goal-contract.md` (`rN`, `decisions[]`) + optional `prototypes/` |
| Pure docs, narrow fixes, or internal refactors | Skip `prototyper` | Straight to `handoff` (`goal-contract.md` if Owner decides) |

Owner may run/skip; method `mstar-prepare`, craft `mstar-roles/references/prototyper.md`.

## Dual orchestration

1. **Simple single prototype (`orche` -> bounded `drt`):** one bounded writable `drt` `prototyper` (`mstar roles direct --request-kind prototype --mode writable`) in gitignored `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; no product/branch/run-ledger writes or Done/merge.
2. **Complex multi-screen prototype + blind `verifier` pre-check (`orche` -> `mgr`):** `Mgr` drafts in `{NOTES_DIR}/YYYY-MM-DD/<slug>/prototypes/`; `mgr` runs `mstar verify init --run <id>` / `status --run <id>`; the blind `verifier` judges it (`--goal-file`, `--prototype-file`, `--prototype-revision`, `## Prototype Baseline` pointer only, no raw source). Memos: bump/re-verify; digest, no code/run-ledger edits.
   - Pre-impl issues: `--verdict prototype-drift` (not `impl-drift`); canonical: `on-track`, `goal-or-assumption-break`, `evidence-missing`.

## Anchor Bundle contract

- `goal-contract.md` (`r1`, `r2`, ...) — actor, costly moment, before/after, exclusions, falsifiers; `process_lang`.
- `prototypes/` (`p1`, optional `p2` max) — single-file core journey in the decided model; avoid 95KB+ over-design; label simulations/trade-offs.
- Record confirmed `rN`/`pN`, `process_lang`, source (`owner-confirmed`); silence/older approval unconfirmed.

## Feedback loop and mid-flight revision broadcast

- **Pre-handoff loop (`p1 -> p2 -> confirmed pN`, capped at `p1 -> optional p2`):** preview decisions to Owner; same-seat feedback; keep decisions, bump `pN`, re-confirm before `handoff`. One fix round max; Owner preview/advisory, no `p3`/`p4`. Blocking: broken JS/scripts, blank canvas, missing core journey, external URLs/CDN/fonts, security/`SecurityError`. Cosmetic: untranslated labels, overflow, non-core affordances advisory
- **Mid-flight (`r1->r2` / `p1->p2`):** post-`handoff`, update bundle, bump `rN`/`pN`, broadcast to `pm`/`mgr`; `mstar verify init` allows forward revision advance, refuses backward (`verify.manifest-conflict`), stamping attempts so prior-revision passes invalidate.
- **Owner preview (default).** In an Owner-facing session (never short-lived subagent), proactively author `goal-contract.md` (`decisions[]`) and start `mstar-harness view serve --target <selector>`; reuse an active listener only if reachable in this session and its target/config includes the requested bundle/settings (target, bind, lang, read-only, trust-proxy), else start one.
- `--bind auto` (default) prefers Tailscale `100.64.0.0/10` else `127.0.0.1`; `--bind tailscale` fails closed (`view.tailscale-unavailable`); `--bind 127.0.0.1` loopback-only; `--lang <zh|en>`; lead with tokenized workbench URL. Stop the listener on confirmation or close. Raw path fallback only if CLI or port binding is unavailable.
- Receipts: `mstar-harness view decisions` (`owner-decisions.md` append-only).

## Handoff outputs

Pass `anchor_dir`, `goal_contract_path`@`rN`, `prototype_path`@`pN`, `process_lang` (`zh|en|auto`) to Lead Design/launch prompts (`references/wish-handoff.md`, `references/dispatch.md`); `pm`/`pm-iteration` inherit without re-interviewing.
