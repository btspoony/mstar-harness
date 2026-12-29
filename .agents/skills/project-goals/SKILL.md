---
name: project-goals
description: "Overall mission, per-subsystem measurable goals, guardrails, and evaluation pointers for Morning Star Harness."
sync_commit: "67bd009e2a47d0b881307086f022b2ec5b5de62a"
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

| Subsystem | Goal | Guardrail / Signal | Gate / Eval Pointer |
| --- | --- | --- | --- |
| **Engine (`packages/engine/`)** | Deterministic state authority, clean schemas, lossless historical reads | Pure core logic; closed contracts; explicit migrations; zero silent state drift | Engine tests, `typecheck`, `lint:engine-deps` |
| **Commands & CLI (`packages/commands/`, `packages/cli/`)** | Shared, discoverable CLI/MCP surface with executable recovery | Every refusal names cause + supported recovery; `--help` reachability; build from source checkout | `lint:refusal-quality`, `lint:help-reachability`, `lint:gate-registry`, `cli:build` |
| **Host Adapters (`opencode-v2/`, `dsh/`, `omp/`)** | Thin, consistent host bindings over shared semantics | Shared rules stay canonical; host-specific differences documented at the adapter | `lint:dsh-contract`, host contract tests |
| **Skills & Docs (`skills/`, `docs/`, `README*`)** | Concise, high-signal, non-duplicated context across hosts | Single owner per rule; line ceilings respected; paired-doc parity; no leaked local artifacts | `validation:drift`, `validation:standalone`, `skill-budgets` |
| **Design System (`design-system/`, `DESIGN.md`)** | Single accessible token authority across standalone & embedded UI | Zero literal colours outside `tokens.css`; contrast 4.5:1 / 3:1; unnamed `@container`; zero remote assets | `design-system:snapshot:check` |
| **Testing & Calibration (`test/`, `scripts/skill-eval/`)** | Prove real consumer behavior without brittle pins | Black-box contract & hermetic E2E over mirror units; no pinned versions/bytes/hashes; negative controls | `lint:ascii-literals`, `lint:hash-gates`, `hermetic-e2e` |
| **CI & Release (`.github/workflows/`, `scripts/`)** | Auditable, low-noise delivery and versioned releases | Required CI + review bot + merge-gate before merge; changelog fragment per change; no standalone exemption widening | `ci.yml`, `lint.yml`, `release.yml`, `plugin-scanner.yml` |

## Cross-Cutting North Stars

1. **Outcome over surface metrics**: Measure completed work (retries, defects, round trips, regressions) rather than file counts or byte shrinkage alone.
2. **Prevent recurrence without noise**: Promote repeated, generic failure classes into deterministic checks while keeping one-off or judgment-heavy items out of brittle automation.
3. **Clean cuts without breaking history**: Retire dead live contracts decisively, while keeping already-persisted records/evidence readable and valid.
4. **Honest measurement boundaries**: Separate static correctness checks from empirical model/runtime claims; state missing evidence explicitly instead of inferring it.
5. **Explicit human authority**: Keep product direction, tradeoff selection, and merge authorization explicitly owned — never silently pre-decided by defaults or scores.
