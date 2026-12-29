# Visual delivery loop

Use for any UI, frontend or visual change with a confirmed prototype `pN`, under both Upstream Anchor Framing and Standalone Direct Contract.

## Sync before implementation

1. Treat the confirmed prototype `pN` as authority; derive one direction only: prototype → machine fixture → `DESIGN.md`.
2. Derive the tracked machine fixture (snapshot or parity test inputs) per `mstar-design-system/references/prototype-handoff.md`; never hand-edit generated fixtures.
3. Bring `DESIGN.md` in line with `mstar-design-md`; when it exists run `mstar lint --type design-md <dir>`.

## Declare in the contract

- `verification_surface: visual`
- `prototype_revision: <pN>`
- `prototype_file: <abs path to confirmed prototype>`
- `fixture_file: <tracked fixture path>` (or record why absent; `mstar verify` warns `verify.fixture-untracked`)

## Capture and pack before the verifier

1. After implementation and BEFORE invoking `verifier`, run `mstar-verification` § `Execution` (`mstar-verification/references/execution/browser.md`).
2. Capture real rendered screenshots at matching viewport, theme and state under `{HARNESS_DIR}/evidence/<workflow-id>[/<plan-id>]/`: prototype baseline `prototype/<attempt>/captures/<scenario>.png`, base `base/<attempt>/captures/<scenario>.png` (or `--base-status feature-absent --base-reason <why>` for greenfield), and product `cp-<k>/<attempt>/captures/<scenario>.png`.
3. Run the fixture parity checks and record their counts.
4. Pack the blind packet: `mstar verify packet --surface visual --prototype-file <abs> --prototype-revision <pN> --fixture-file <tracked-path> ...`; open `mstar view serve` for Owner visual comparison.
5. Any prototype waiver or deviation needs an active Owner decision receipt in `owner-decisions.md` (`mstar view decide`); unattested deviation is `impl-drift` / `Prototype result: mismatch`.
