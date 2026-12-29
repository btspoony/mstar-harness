---
name: project-goals
description: "Overall mission, per-subsystem measurable goals, guardrails, and evaluation pointers for Morning Star Harness."
sync_commit: "0ea6eaaf2133ec5fe57d4e64721562fff1e100b1"
kind: "project-goals"
covered_paths:
  - "README.md"
  - "DESIGN.md"
  - ".github/workflows/**"
---

# Project Goals — Morning Star Harness

## Overall Mission

Build a **reliable, low-ceremony, multi-host agent harness** where deterministic guarantees (state authority, idempotency, containment, discoverability) reside in TypeScript/CLI checks, judgment stays concise and calibrated to real agent outcomes, and **persisted history, auditability, and cross-host consistency** remain intact.

## Subsystem Goals & Guardrails

`Status` uses `baseline | tracking | healthy | drifting`; `Target` stays directional until a real baseline is measured.

| Subsystem | Status | Goal | Target | Guardrail / Signal | Gate / Eval Pointer |
| --- | --- | --- | --- | --- | --- |
| **Engine (`packages/engine/`)** | tracking | Deterministic state authority, clean schemas, lossless historical reads | Maintain closed contracts and zero silent state drift | Pure core logic; explicit migrations | Engine tests, `typecheck`, `lint:engine-deps` |
| **Commands & CLI (`packages/commands/`, `packages/cli/`)** | tracking | Shared, discoverable CLI/MCP surface with executable recovery | Every refusal names cause + supported recovery | `--help` reachability; build from source checkout | `lint:refusal-quality`, `lint:help-reachability`, `lint:gate-registry`, `cli:build` |
| **Host Adapters (`opencode-v2/`, `dsh/`, `omp/`)** | tracking | Thin, consistent host bindings over shared semantics | Shared rules stay canonical across hosts | Host-specific differences documented at the adapter | `lint:dsh-contract`, host contract tests |
| **Skills & Docs (`skills/`, `docs/`, `README*`)** | tracking | Concise, high-signal, non-duplicated context across hosts | Stay within budgets with zero leaked local artifacts | Single owner per rule; paired-doc parity | `validation:drift`, `validation:standalone`, `skill-budgets` |
| **Design System (`design-system/`, `DESIGN.md`)** | tracking | Single accessible token authority across standalone & embedded UI | Zero literal colours outside `tokens.css` | Contrast 4.5:1 / 3:1; unnamed `@container` (viewport layout only, not host CSP/embed mode); zero remote assets | `design-system:snapshot:check` |
| **Testing & Calibration (`test/`, `scripts/skill-eval/`)** | baseline | Prove real consumer behavior without brittle pins | Replace proxy/mirror checks with calibrated contracts | No pinned versions/bytes/hashes; negative controls | `lint:ascii-literals`, `lint:hash-gates`, `hermetic-e2e` |
| **CI & Release (`.github/workflows/`, `scripts/`)** | tracking | Auditable, low-noise delivery and versioned releases | Clean CI, bot review, and merge-gate on every PR | Changelog fragment per change; no standalone exemption widening | `ci.yml`, `lint.yml`, `release.yml`, `plugin-scanner.yml` |

## Cross-Cutting North Stars

1. **Outcome over surface metrics**: Measure completed work (retries, defects, round trips, regressions) rather than file counts or byte shrinkage alone.
2. **Prevent recurrence without noise**: Promote recurring failure classes (`>= 2` occurrences or an unattended upgrade path) into deterministic checks; one historical incident is not a recurring class, and judgment-heavy items stay out of brittle automation.
3. **Clean cuts without breaking history**: Retire dead live contracts decisively, while keeping already-persisted records/evidence readable and valid.
4. **Honest measurement boundaries**: Separate static correctness checks from empirical model/runtime claims; state missing evidence explicitly instead of inferring it.
5. **Explicit human authority**: Keep product direction, tradeoff selection, and merge authorization explicitly owned — never silently pre-decided by defaults or scores.
