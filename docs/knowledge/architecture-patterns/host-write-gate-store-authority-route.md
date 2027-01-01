---
module: host write gates (engine host-write-gate, dsh, omp, OpenCode, PreToolUse hook)
date: 2026-09-21
last_updated: 2027-01-02
problem_type: architecture_pattern
category: architecture-patterns
severity: high
plan_id: <plan-id>
applies_when:
  - "protecting runtime-owned databases, run ledgers or verification evidence from direct host-level writes"
  - "adding a host entry that must enforce or disclose write-gate refusals"
  - "reviewing a host gate change for classification bypasses (case, symlink, sidecar, post-edit gaps)"
tags:
  - store-authority
  - host-gates
  - write-gate
  - fail-closed
  - symlink
  - single-verdict
sync_commit: 383d0e0de034aba1dd61affa5290587af78dd70b
affected_paths:
  - packages/engine/src/domains/run/host-write-gate.ts
  - packages/engine/src/domains/run/host-gate-paths.ts
  - packages/engine/src/domains/run/gates.ts
  - packages/engine/src/domains/run/harness-status.ts
  - packages/opencode-v2/src/gates/write.ts
  - packages/dsh/src/gates/adapter.ts
  - packages/dsh/src/gates/status.ts
  - packages/omp/src/hooks/pre/mstar-gates.ts
  - hooks/src/mstar-write-gate.ts
related_components:
  - packages/engine/src/domains/run/host-write-gate.ts
  - packages/engine/src/domains/run/host-gate-paths.ts
  - packages/opencode-v2/src/gates/write.ts
---

# Host write gates: classify the landed authority route before any document judgment

## Context

Runtime-owned state — collaboration/execution database files and their SQLite sidecars, file-native run ledgers, verification manifests and Steering Memo evidence, and harness coordination documents — must not be rewritten by an agent's raw file write. The reusable defense is one shared engine evaluator, `evaluateHostWriteGate` in `packages/engine/src/domains/run/host-write-gate.ts`, called by every host adapter: hosts supply write facts and map its decision onto their own refusal channel instead of each host re-implementing path classification. Retired execution-store cutover machinery (the old `store.db` staged apply/activate flow and its DB-execution-authority read guard) is gone; what survives is direct-write protection, verification-state protection, tamper locks, and coordination-document validation.

## Guidance

- **One evaluator, host-specific refusal channels.** `evaluateHostWriteGate` returns a `HostWriteGateDecision` union — either `{ blocked: true, code, message, violations, logs }` or `{ blocked: false, logs }` — and never throws for a refused target. Callers map decision.blocked to their transport refusal:
  - OpenCode: `packages/opencode-v2/src/gates/write.ts` hooks `tool.execute.before` for `write` and `edit` and throws a Tool.Error (`write.gate-failed` if evaluation itself fails). This is a **blocking** refusal channel — earlier notes claiming OpenCode's `tool.execute.before` can only warn and let the write proceed are obsolete. Coverage is still bounded by the hook surface: patch, shell and Code Mode writes are outside that native hook.
  - dsh: `packages/dsh/src/gates/adapter.ts` and `packages/dsh/src/gates/status.ts` call the same evaluator.
  - omp: `packages/omp/src/hooks/pre/mstar-gates.ts` calls it in the pre-tool hook.
  - PreToolUse hook: `hooks/src/mstar-write-gate.ts` calls it and translates blocks into the hook's refusal output.
- **Resolve the landed path and refuse symlink loops before classification.** `landedPathOf` in `packages/engine/src/domains/run/host-gate-paths.ts` walks symlink hops hop by hop (following dangling links and canonicalizing the nearest existing ancestor) and throws `SymlinkResolutionError` after `MAX_SYMLINK_HOPS` (8) hops; the evaluator turns that into a `write.symlink-resolution-refused` block. Never classify only the caller's lexical spelling.
- **Check both requested and landed paths for protected targets.** The evaluator tests `isStoreAuthorityTarget` against the requested path or its landed path, and checks protected verification state under `relativeHarnessPath` for both. A write routed through a symlinked ancestor into a protected database or ledger is refused just like a direct spelling.
- **Classify runtime databases by role and location, case-insensitively.** `isStoreAuthorityTarget` refuses collaboration.db (plus `-wal`, `-shm`, `-journal` suffixes — plain basenames here, not repo paths) by reserved basename anywhere, and store.db (plus sidecars) at a harness root or the supplied harness directory; `isStoreAuthorityName` case-folds basenames so Store.db or COLLABORATION.DB-WAL cannot slip past on a case-insensitive filesystem. Refusal code: `store.direct-write-refused`. Path classification only — it never opens the database. Current recovery text directs schema changes to `mstar store upgrade` or `mstar store backup` rather than the retired `mstar store init` route.
- **Protect file-native run and verification state explicitly.** `protectedVerificationStateKind` refuses direct writes to `{HARNESS_DIR}/runs/{RUN_ID}/ledger.json` run ledgers (matched as 3 segments relative to the harness root) and `{HARNESS_DIR}/evidence/` manifests and Steering Memo markdown files with `write.verification-state-protected`, naming the owning command family (`mstar run` or `mstar verify`) in the recovery text.
- **Tamper locks run before store and document checks.** Locked paths come from the `MSTAR_LOCKED_PATHS` environment variable (split on the OS path delimiter) and the harness-root locked-paths manifest; comparisons canonicalize via `landedPathOf` and fold case only on Darwin/Windows (`comparisonKey`). An invalid locked-paths manifest refuses closed rather than failing open, and blocked writes name `mstar verify unlock-tests --paths <path> --reason "<why>"` as the supported unlock route.
- **Classify coordination documents case-folded and validate post-state, not pre-state.** `classify` combines `harnessDocKindOfTarget` (`packages/engine/src/domains/run/gates.ts`) with `caseFoldedDocKind` so case variants like STATUS.json are classified against the nearest ancestor harness root. For `edit` requests without supplied post-edit `content`, `provisionalEdit` synthesizes the post-edit text from the disk file plus `oldString`/`newString`/`replaceAll`; document lint (`validateStatusWriteDoc`) runs on that post-state, and `applyEnforcement` with `resolveRepoEnforcement` decides `hardBlocked` inside the engine. If post-state synthesis fails, the evaluator logs a warning and validates pre-edit disk content — it never silently skips validation.

## Extension: what survives from the retired read-authority era

The v5/v6 execution-store cutover also taught read-side lessons (authority route before file read, classify landed targets, never fall back to retired bytes on an unreadable store). With `store.db` execution authority retired in favor of file-native run ledgers and collaboration.db, carry forward only the parts that still apply to today's surfaces:

- **Never rebuild a file fallback for a runtime-owned authority.** Consumers of run state read file-native ledgers (`packages/engine/src/domains/run/ledger.ts`) and consumers of collaboration state use the store/collaboration read APIs — they do not fall back to legacy JSON coordination files.
- **A synchronous seam uses the shared synchronous helpers, not a second regex.** Path canonicalization (`landedPathOf`), authority naming (`isStoreAuthorityTarget`, `isStoreAuthorityName`) and case-folded doc classification (`caseFoldedDocKind`) are synchronous and live in `packages/engine/src/domains/run/host-gate-paths.ts` so sync host seams and the async gate share one implementation.
- **Enumerate every host seam, including partial coverage.** OpenCode's native hook covers only `write`/`edit` — a doc or design review must state that boundary plainly rather than claiming all OpenCode writes are gated.

## Why This Matters

Direct-write protection lives at the host seam because the engine cannot intercept a raw filesystem write inside an agent process. The historical failure modes — early returns before the authority check, exact-case basename matches, symlink aliases, uncanonicalized paths, per-host rule copies, and documentation that claims a host can or cannot refuse — recur whenever a new host adapter is added.

## When to Apply

Any change in `packages/engine/src/domains/run/host-write-gate.ts`, `packages/engine/src/domains/run/host-gate-paths.ts`, `packages/opencode-v2/src/gates/write.ts`, `packages/dsh/src/gates/adapter.ts`, `packages/dsh/src/gates/status.ts`, `packages/omp/src/hooks/pre/mstar-gates.ts`, or `hooks/src/mstar-write-gate.ts`; any new host adapter that exposes file writes.

## Examples

- `evaluateHostWriteGate` unit tests (`packages/engine/src/domains/run/host-write-gate.test.ts`) contain three tests: direct `store.db` write refusal (`store.direct-write-refused`), invalid status.json content blocked under hard enforcement vs. warning logs (`blocked: false`) under soft enforcement, and unrelated-path/valid-document allow cases.
- Case-folded DB basenames (`STORE.DB-WAL` and `COLLABORATION.DB-WAL`, plus mixed-case Store.db / Collaboration.db), `landedPathOf` symlink resolution/loop refusal and `caseFoldedDocKind` classification are tested directly in `packages/engine/src/domains/run/host-gate-paths.test.ts` (path helpers, not via `evaluateHostWriteGate`).
- Verification-state protection (`write.verification-state-protected` on run ledger and evidence targets) is tested in `packages/dsh/tests/write-intent-protection.spec.ts` through the dsh fs/write-intent waterfall.
- Tamper locks (`write.tamper-lock` block with unlock recovery, and non-locked allow) are tested in `packages/opencode-v2/test/tamper-lock-gate.test.ts` (via OpenCode `writeBefore` calling `evaluateHostWriteGate`) and `packages/dsh/tests/tamper-lock-gate.spec.ts`.
- OpenCode refusal mapping (`packages/opencode-v2/src/gates/write.ts`): `refusalFor` maps `STORE_DIRECT_WRITE_CODE` and other block codes onto Tool.Error messages carrying `[code]` and recovery text, while `writeBefore` wraps unexpected evaluator failures as `write.gate-failed` so an evaluator error never authorizes a write.
