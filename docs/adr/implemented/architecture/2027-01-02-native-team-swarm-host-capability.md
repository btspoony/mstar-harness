# ADR: Native team and swarm coordination host capability

Status: implemented — host-native in-session team/swarm surfaces share Slot 6 of the Runtime Capability Protocol with explicit activation, visibility, recursion, and workspace invariants.
Date: 2027-01-02
Scope: skills/mstar-host/, packages/engine/src/kernel/host.ts, skills/orche/references/channel.md, skills/mstar-branch-worktree/, scripts/package-qoder-plugin.ts, README*.md

## Problem

Three supported hosts now expose native in-session team or swarm coordination primitives (`dsh` Agent Teams, `kimi` `AgentSwarm`, and `agy` `/swarm`). Without a shared protocol slot, each host adapter invents ad-hoc rules, leaving four recurring failure modes unresolved:

- **Silent quota burn:** coordinators may auto-start quota-heavy swarms without explicit user opt-in.
- **Public board leakage:** single public team/swarm boards expose coordinator metadata and compromise blind `verifier` independence when verification seats share the board.
- **Unbounded recursion and orphan helpers:** hosts without native spawn hooks rely on prompt rules, and workers can spawn writable leaves or leave orphaned read-only helpers behind.
- **Worktree and carrier conflation:** host-managed linked worktrees outside `../<repo>.worktrees/` look invalid under a strict path-location assumption, and in-session team/swarm boards risk being shimmed as cross-session `mux` carriers even though they cannot supervise separate sessions.

## Decision

Add **Slot 6 (`Native Team / Swarm Coordination`)** to the Runtime Capability Protocol (`skills/mstar-host/SKILL.md`, `skills/mstar-host/references/capability-protocol.md`, and the Qoder package projection in `scripts/package-qoder-plugin.ts`), and align `detectHost`, per-host quirk references, `skills/orche/references/channel.md`, and `skills/mstar-branch-worktree/`.

Slot 6 standardizes four invariants across all native team/swarm hosts:

- **`activation` (`user-swarm-only` for quota-heavy swarms):** require explicit user opt-in or host team toggle. Morning Star skills never silently auto-start quota-heavy swarms; when a user explicitly starts one, the adapter governs it under Slot 6.
- **`visibility`:** assume single public boards expose all briefs and posts unless the live tool schema provides private channels. Keep sensitive coordinator metadata and blind `verifier` seats off public boards, routing blind `verifier` through isolated Slot 1 subagent calls.
- **`recursion_control` (`allow-scoped-helpers`):** `mstar-dispatch-gates` (`DISPATCH_MATRIX` / `antiRecursionPrecheck`) remains authoritative with zero delegation for all Morning Star leaf seats on every host (terminal refusal on gated hosts). Scoped read-only helper spawning on hook-less native swarms is restricted strictly to authorized non-leaf / `mgr` read-only swarm workers (never Morning Star leaf seats, never writable leaves, with mandatory orphan cleanup when termination does not cascade).
- **`workspace_ownership`:** treat host-managed linked worktrees as valid writable checkouts while keeping the primary checkout (`main`) as the sole Git-resolved control-root SSOT (`{HARNESS_DIR}` is never bootstrapped inside a linked worktree). `../<repo>.worktrees/` remains the recommended default for self-created worktrees. Non-main worktrees are deleted only after their commits land or merge. Team/swarm boards are non-SSOT coordination views; `{RUNS_DIR}/<run-id>/ledger.json` and `{PLAN_DIR}` remain authoritative.

Additional alignment:

- **Detection:** `detectHost` (`packages/engine/src/kernel/host.ts`) recognizes `swarm`, `post_message`, `read_board`, `swarm_wait`, and `run_workflow` on the `agy` row while preserving row ordering.
- **Carrier separation (no shim):** in-session Slot 6 boards stay strictly separate from cross-session `mux` carriers (`skills/orche/references/channel.md`). No compatibility layer or shim exposes an in-session team/swarm board as a cross-session carrier; cross-session supervision continues to require a `mux` carrier (else `sync-checkpoint`).

## Alternatives considered

- **Per-host quirk patches only:** keep the five-slot protocol and append one-off notes inside individual host files. Rejected because three hosts already share the same activation, visibility, recursion, and worktree hazards, so rules drift and packaging projections lose a single shared contract.
- **Guardrails-only without a protocol slot or host-detection signals:** add warning prose for `agy` without extending `detectHost` or the capability protocol. Rejected because session detection would miss swarm/workflow-only tool surfaces and Qoder/dsh/kimi would have no unified invariant contract to test against.
- **Shim in-session boards as cross-session `mux` carriers:** treat team/swarm boards as a stand-in for terminal mux channels. Rejected because in-session boards lack cross-session lifecycle ownership, remote addressing, and persistent supervision semantics, and adding a shim would blur authority boundaries.

## Consequences

- **Unified contract across hosts:** `dsh`, `kimi`, and `agy` map their native coordination surfaces onto Slot 6, while hosts without a native team/swarm board (such as the Qoder projection) state that explicitly and fall back to Slot 1 subagents or external carriers.
- **Prompt-level enforcement where hooks are absent:** `mstar-dispatch-gates` (`DISPATCH_MATRIX` / `antiRecursionPrecheck`) remains authoritative with zero delegation for all Morning Star leaf seats on every host (terminal refusal on gated hosts); hosts without native spawn hooks rely on Slot 6 prompt rules for `user-swarm-only` and to restrict scoped read-only helper spawning strictly to authorized non-leaf / `mgr` read-only swarm workers (never Morning Star leaf seats, never writable leaves, with mandatory orphan cleanup), mitigated by host quirk docs and contract tests.
- **Worktree flexibility without losing SSOT:** host-managed linked worktrees work seamlessly with Git-resolved control-root discovery, at the cost of requiring every host adapter to remind operators to land or merge commits before permanent workspace deletion.
- **Documentation and budget coupling:** adding Slot 6 updates `skills/mstar-host/`, `skills/orche/references/channel.md`, `skills/mstar-branch-worktree/`, `scripts/package-qoder-plugin.ts`, `scripts/skill-budgets.manifest.json`, and the README host tables together under drift and packaging gates.
