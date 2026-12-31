# Visual delivery loop

For UI/visual changes with confirmed `pN` (Direct Contract).

## Sync before implementation

1. Confirmed `pN` is authority (prototype -> fixture -> `DESIGN.md`). Inject tokens; declare density/height/radius/type/pattern changes in `Token & Pattern Delta`; Owner approval covers once.
2. Derive fixture (`mstar-design-system/references/prototype-handoff.md`); never hand-edit.
3. Align `DESIGN.md` (`mstar-design-md`) and run `mstar lint --type design-md [target]`.

## Phased delivery (DS Delta)

- **`CP1` DS-First:** update token SSOT, primitives, generator, `DESIGN.md`; refresh `.agents/skills/design-system/SKILL.md` via `mstar design-md init-skill --force` (no page overrides).
- **`CP2` Consumer Purge:** migrate pages, drop hacks, run `mstar lint --type design-md [target]`.

## Declare in the contract

- Plan: `verification_surface: visual`, confirmed `prototype_revision: <pN>`; no `prototype_file`/`fixture_file`. Pass `--prototype-file <abs>`/`--fixture-file <tracked>` to `mstar verify init|packet` (missing warns `verify.fixture-untracked`).
- `## Live Feature Invariants (Preserve Over Mock Data)`: `R-STYLE` (match prototype/DS; waiver receipt) vs `R-FUNC` (keep live columns/fields/actions).

## Capture and pack before the verifier

1. Run `mstar-verification/references/execution/browser.md` before `verifier`.
2. Capture stills + `design-metrics.json` at matching viewport/theme/state under `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{prototype,base,cp-<k>}/<attempt>/` (`--base-status feature-absent --base-reason <why>` greenfield).
3. Run fixture parity checks; record counts.
4. Pack `mstar verify packet --surface visual --prototype-file <abs> --prototype-revision <pN> --fixture-file <tracked> ...` (OD-003 rejects overflow, missing borders, height `> ±2px`; deltas: `visual-compare/index.html`); open `mstar view serve`. `--bind auto` (default) prefers Tailscale `100.64.0.0/10` else `127.0.0.1`; `--bind tailscale` fails closed (`view.tailscale-unavailable`); `--bind 127.0.0.1` is loopback-only. Waivers need an Owner receipt else `verify.prototype-waiver-unattested`.
5. Deviations need `mstar view decide` receipt; else `impl-drift`.
