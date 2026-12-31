# ADR: Restore and physically harden the frontend visual delivery chain

Status: implemented — restores default core design skills and enforces rendered visual evidence in verify and view.
Date: 2026-12-29
Scope: `@mstar-harness/engine` verification runtime, `packages/commands` verify family, `packages/cli` web-view evidence comparison, core skill tiering, and the shipped visual delivery skill corpus.

## Problem

The `v7.0` core slimming and Direct Contract cleanup removed the default visual delivery chain that frontend work depended on:

1. **Design skills disappeared from default `core`.** `mstar-design-md` and `mstar-design-system` moved to `TOPIC_SKILLS`, so default installs could not discover `DESIGN.md` or prototype-to-fixture handoff rules.
2. **Prototype handoff wiring broke.** `mstar-prepare` lost its link to `mstar-design-system/references/prototype-handoff.md` and did not require prototype → fixture → `DESIGN.md` sync, visual surface declaration, or rendered capture collection under Direct Contract.
3. **Verifier passed without visual evidence.** `mstar-verification` and `verifier.md` did not hard-refuse missing rendered captures, so a read-only verifier could pass UI work from source reading or unit tests.
4. **Engine did not enforce captures.** `mstar verify` accepted `verification_surface: visual` packets without rendered CP or prototype baseline images, had no fixture tracking check, and did not surface capture paths in blind packets.
5. **Owner review lacked native Prototype vs CP comparison.** `mstar view` only paired Base against CP captures and could not show the confirmed prototype baseline against the implementation.

Without a physical gate, visibly drifted implementations reached `on-track` because comparison evidence only showed Base vs CP or was absent entirely.

## Decision

- **Restore the visual delivery skills to default `core`.** `CORE_ENTRY_SKILLS` includes `mstar-design-md` and `mstar-design-system` alongside the method-core skills (with the curated companion skills, default `core` exposes 15 skills); both leave `TOPIC_SKILLS`. Tiering tests derive expectations from the SSOT instead of literal counts, and `omp` / `opencode-v2` bundles are rebuilt.
- **Re-wire the chain in skills, including Direct Contract.** `mstar-prepare/SKILL.md` and the new `references/visual-delivery.md` require, for UI/visual work in Steps 4–5, one-way sync prototype → machine fixture (`prototype-handoff.md`) → `DESIGN.md` (`mstar-design-md`), declaration of `verification_surface: visual`, `prototype_revision`, `prototype_file`, and rendered prototype/base/CP capture collection before `verifier`. `mstar-verification`, `browser.md`, `visual.md`, and `verifier.md` define the sequential Execution → Evaluation loop and the hard visual refusal rule: missing paired rendered captures return `evidence-missing` / `Prototype result: missing`; unattested structural deviation is `impl-drift` / `Prototype result: mismatch`. `mstar-coding-behavior/SKILL.md` requires reading `DESIGN.md` tokens and derived fixtures before styled UI edits. `pm/SKILL.md` restores its route table and References index. No existing skill budget ceiling is raised; one manifest entry is added for `visual-delivery.md`.
- **Enforce visual evidence in `mstar verify`.** `verify init` / `verify packet` accept `--surface <visual|behavioral|none>` persisted on the manifest, refuse conflicts with plan frontmatter, and default ad-hoc workspaces to `unspecified`. On `visual`, the packet builder requires at least one rendered CP capture image (`.png`/`.jpg`/`.jpeg`/`.webp`) and, whenever `prototype_file` is set regardless of `base_status`, at least one rendered prototype baseline image; absence refuses `verify.visual-captures-missing` with the exact missing side, directory and recovery. `--fixture-file` on `init|packet|record` rejects untracked `{HARNESS_DIR}` / `.mstar/` paths (`verify.fixture-not-tracked`) and emits a non-silent `verify.fixture-untracked` warning plus `tracked_fixture: missing (mstar-design-system Rule 1/2 unverified)` when absent. Prototype waiver claims in `--in-slice` require an active (non-superseded) Owner receipt from `owner-decisions.md`, otherwise `verify.prototype-waiver-unattested`. Blind packets include a deterministic `## Visual Captures` section, and successful visual packets generate a self-contained offline `<evidenceRoot>/visual-compare/index.html` linked from `digest.md`.
- **Make `mstar view` compare Prototype against CP natively.** Evidence capture parsing recognizes the five Prototype capture path shapes as `"Prototype"`; `pairEvidenceCaptures` returns `prototype` and `prototypeAttempts`; `stage-evidence.ts` adds `"Prototype"` to left options, defaults the left slot to `Prototype` when present, shows the left-slot toggle when at least two options exist, and localizes labels in EN/ZH. `visual-compare/index.html` is excluded from prototype classification.
- **Record the decision and release note.** This ADR and the bilingual `.changes/unreleased/v7-frontend-visual-delivery-chain.md` fragment travel with the change.

## Alternatives considered

- **Keep visual checks advisory in skill prose only.** Rejected: prose did not prevent the `v7.0` regression, and a verifier could still pass from source or unit tests without rendered captures.
- **Require prototype captures only for `feature-absent` greenfield UI.** Rejected: redesigns with a captured Base also drift from a confirmed prototype; the gate requires prototype captures whenever `prototype_file` is set.
- **Accept any fixture path, including gitignored `.mstar/` working files.** Rejected: `mstar-design-system` Rule 1/2 requires a tracked fixture read by comparators; an untracked working path is not a baseline.
- **Allow free-text scope waivers without Owner receipts.** Rejected: a coordinator note cannot override a confirmed prototype baseline; waivers must carry an active Owner decision receipt.
- **Rely on external GitHub attachments for comparison.** Rejected: offline hosts lack cookies and cannot upload; the generated `visual-compare/index.html` works with zero external dependencies.

## Consequences

- Default `core` installs expose 15 skills again and can discover `DESIGN.md` and prototype handoff guidance; `full` installs lose nothing.
- Visual `mstar verify packet` calls now fail closed without rendered CP and prototype images, and visual waiver claims fail closed without an active Owner receipt. Existing non-visual flows are unaffected.
- Blind packets carry exact capture image paths, and successful visual packets add a generated `visual-compare/` directory under the evidence root; `mstar view` shows Prototype vs CP side-by-side and via curtain slider out of the box.
- Risk: capture gating depends on directory naming conventions (`cp-<k>/<attempt>/captures/`, `prototype/<attempt>/captures/`); producers must follow `mstar-verification/references/execution/browser.md`, and recovery text names the expected directory.

## Addendum (2026-12-31)

The 15-skill `core` membership (`mstar-design-md` and `mstar-design-system` restored to the six `CORE_ENTRY_SKILLS` alongside the nine `COMPANION_SKILLS`) and the visual-evidence gates remain current. What changed one day later is the default tier: per [Default full skill exposure and native plugin core opt-in](../architecture/2026-12-30-default-full-skill-exposure-and-plugin-core-opt-in.md), default installs expose `full`, and `core` is an explicit opt-in (`skillTier: "core"` plugin setting or `MSTAR_SKILL_LEVEL=core` on omp, `MSTAR_SKILL_LEVEL=core` on opencode-v2, `--level core` on `mstar init` / `mstar setup`). Read "default `core`" in the Decision and Consequences above as referring to the opt-in `core` tier's contents, not the default install exposure.

The visual-evidence gates also hardened after the original Decision:
- **Deferred exclusions are waiver-scanned.** `verify packet` scans both `--in-slice` and `--deferred` for prototype-waiver phrases and refuses `verify.prototype-waiver-unattested` without an active Owner receipt.
- **Packet and record contamination is uniform.** Both `verify packet` and `verify record` hard-refuse `verify.packet-contaminated` on `@@ -`, `QC Verdict:`, and every other `HARD_PRIOR_VERDICT_TEXT_MARKERS` label; `verify record` requires canonical `--packet` provenance (header and metadata markers, run/cp/plan target binding, revision headers) and requires `--packet` for `on-track` on `visual` and `behavioral` surfaces except `verify journey`, while revision drift or backward prototype revision refuses `verify.manifest-conflict`.
- **Coordinated contract changes.** The closed-loop verification contract is recorded in [Verification closed loop and cross-host write gate](../architecture/2026-12-31-verification-closed-loop-and-cross-host-write-gate.md).
