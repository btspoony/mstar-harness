# ADR: Capability-first host adapter

Status: implemented — static per-host encyclopedias are replaced by a 3-file capability-first adapter and Morning Star owns progress tracking without host Todo tools
Date: 2026-12-06

## Problem

Static per-host reference files under `skills/mstar-host/` grew to 23 Markdown files (2,610 lines, 276,443 bytes — roughly 14.8% of the shipped skill corpus). Those files repeated tool schemas that the host runtime already injects on every turn, duplicated dispatch and lifecycle rules owned by `mstar-harness-core`, `mstar-dispatch-gates`, `mstar-sdd`, and `mstar-branch-worktree`, embedded installation runbooks owned by `INSTALL.md` and package `README.md` files, and drifted whenever a host plugin upgraded its tool names or hook payloads.

In addition, Morning Star skills and rules instructed agents to mirror phase milestones into host Todo tools (`update_steps`, `TodoWrite`, `TodoList`, `TaskCreate`, `update_plan`, composer checklists), adding redundant tool calls and synchronization drift alongside Morning Star's authoritative execution store (`{HARNESS_DIR}/store.db`), main plans (`{PLAN_DIR}`), and SDD ledger (`{SDD_DIR}/progress.md`).

## Decision

`skills/mstar-host/` uses a **3-file capability-first adapter** kept at or below 27,644 bytes:

- **`skills/mstar-host/SKILL.md`** holds the ordered host detection table matching `detectHost` (`packages/engine/src/kernel/host.ts`) plus the six-slot **Runtime Capability Protocol** (`Delegation & Role Binding`, `Clarify`, `Plan & /goal Projections (No Host Todo Tools)`, `Host Hooks (Anchor Contract)`, `Skill Root, Runtime & Install`, and `Native Team / Swarm Coordination` — see [2027-01-02-native-team-swarm-host-capability.md](2027-01-02-native-team-swarm-host-capability.md)). Agents inspect live session tool schemas at runtime rather than reading static tool catalogs.
- **Per-host quirk references (`skills/mstar-host/references/hosts/<host>.md`, `enforcement-matrix.md`, `run-origin-disclosure.md`)** record only non-inferable runtime traps, payload-shape constraints, hook parameters, and delivery restrictions per host (`stepcode`, `qoder`, `devin`, `agy`, `cursor`, `opencode`, `omp`, `dsh`, `claude`, `kimi`, `zcode`, `codex`).
- **`skills/mstar-host/references/plan-mode-bridge.md`** consolidates Plan-mode dual-write SSOT priority, bootstrap sequence, Build/Exit resume, completion gates, Iteration Phase 1 prototype-first rules, and the per-host Plan-control delta table.
- **Heavy-plugin self-description:** Host-specific runtime mechanics that belong to a plugin (`dsh` delegation channels and tool contracts, `omp` coordinator hooks) live with the owning plugin's runtime/system-prompt surface (bounded to at most 2,048 bytes of net new system-prompt injection) rather than inside shared `skills/mstar-host/` encyclopedias.
- **No host Todo tools:** Agents never invoke host Todo tools (`update_steps`, `TodoWrite`, `TodoList`, `TaskCreate`, `update_plan`, composer todos) to project harness state. Execution progress is tracked solely in Morning Star's `{HARNESS_DIR}/store.db`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md`; `update_steps` and `TodoWrite` remain in `detectHost` only as passive signal tokens.

## Alternatives considered

- **Conservative consolidation (2× reduction, ~130 KB):** Deduplicate `_shared/*` boilerplate and strip install guides while keeping one reference file per host. Rejected because per-host files still duplicate live tool schemas, retain host-upgrade drift, and force cross-file loading overhead.
- **Ambitious compression (4–5× reduction, ~55–70 KB):** Merge Plan-mode bridges and condense per-host files while keeping one short reference per host. Rejected because eight separate host files still carry overlapping tool descriptions and fail to shift delegation/clarify discovery onto live schemas.
- **Capability-first 10× reduction (chosen, <= 27,644 bytes across 3 files):** Replace all 22 per-host and `_shared` reference files with live-schema introspection plus a quirk-only catalog and shared Plan-mode bridge, move plugin-owned mechanics to plugin self-description, and drop host Todo-tool projections. Accepted because it eliminates schema duplication, prevents host-plugin drift, and cuts skill corpus bloat by 90%.

## Consequences

- **Context savings and single-owner clarity:** `skills/mstar-host/` drops by ~90% (from 276,443 bytes across 23 files to <= 27,644 bytes across 3 files), and every external skill, rule, Codex agent TOML, and doc points to `SKILL.md`, `references/hosts/<host>.md`, `references/enforcement-matrix.md`, `references/run-origin-disclosure.md`, or `references/plan-mode-bridge.md` without duplicating dispatch or lifecycle rules.
- **Behavioral parity risk:** Compressing host instructions could cause an agent on an unfamiliar host or edge case to miss a non-inferable payload trap or Plan-mode gate. Mitigated by preserving every non-inferable trap in `references/hosts/<host>.md` and `plan-mode-bridge.md`, keeping `dsh` / `omp` plugin self-description accurate, and requiring controlled paired A/B behavioral verification against deterministic decision oracles alongside static lints (`validation:drift`, `lint:dsh-contract`, `lint --type skill`, `roles validate`).
- **System-prompt budget pressure on plugins:** Moving plugin-specific dispatch details into plugin prompts risks inflating every host turn. Mitigated by capping net new system-prompt injection at <= 2,048 bytes and keeping large workflow scripts and details in `packages/dsh/README.md` and `packages/dsh/workflows/`.
- **CI contract coupling:** Existing lint scripts and packaging checks (`scripts/dsh-contract-lint.ts`, `scripts/package-qoder-plugin.ts`, `packages/cli` installers/tests) that previously asserted deleted per-host paths must align with `references/hosts/<host>.md`, `references/enforcement-matrix.md`, `references/run-origin-disclosure.md`, and `plan-mode-bridge.md` so drift and packaging gates remain green.
