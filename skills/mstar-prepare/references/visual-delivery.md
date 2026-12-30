# Visual delivery loop

Use for any UI, frontend or visual change with a confirmed prototype `pN`, under both Upstream Anchor Framing and Standalone Direct Contract.

## Sync before implementation

1. Confirmed `pN` is authority (prototype -> fixture -> `DESIGN.md`). Inject existing tokens; declare density/height/radius/type/pattern changes in `Token & Pattern Delta`; Owner approval covers it once.
2. Derive the tracked fixture (`mstar-design-system/references/prototype-handoff.md`); never hand-edit generated fixtures.
3. Align `DESIGN.md` (`mstar-design-md`) and run `mstar lint --type design-md <dir>`.

## Phased delivery (DS Delta)

- **`CP1` DS-First:** update token SSOT, primitives, generator, `DESIGN.md`; refresh `.agents/skills/design-system/SKILL.md` via `mstar design-md init-skill --force` (no page overrides).
- **`CP2` Consumer Purge:** migrate pages, drop hacks, run `mstar lint --type design-md <dir>`.

## Declare in the contract

- Plan: `verification_surface: visual`, confirmed `prototype_revision: <pN>`; no `prototype_file` / `fixture_file` fields. Pass `--prototype-file <abs>` / `--fixture-file <tracked>` to `mstar verify init|packet` (missing fixture warns `verify.fixture-untracked`).
- `## Live Feature Invariants (Preserve Over Mock Data)`: `R-STYLE` (match prototype/DS; waiver receipt required) vs `R-FUNC` (keep live columns/fields/actions over mock data).

## Capture and pack before the verifier

1. Run `mstar-verification/references/execution/browser.md` before `verifier`.
2. Capture stills + `design-metrics.json` at matching viewport/theme/state under `{HARNESS_DIR}/evidence/<workflow-id>[/<plan-id>]/{prototype,base,cp-<k>}/<attempt>/` (`--base-status feature-absent --base-reason <why>` for greenfield).
3. Run fixture parity checks; record counts.
4. Pack: `mstar verify packet --surface visual --prototype-file <abs> --prototype-revision <pN> --fixture-file <tracked> ...` (OD-003 hard-fails overflow, missing card border, control height `> ±2px`; highlights other deltas in `visual-compare/index.html`); open `mstar view serve`.
5. Deviations need an active `owner-decisions.md` receipt (`mstar view decide`); else `impl-drift`.
