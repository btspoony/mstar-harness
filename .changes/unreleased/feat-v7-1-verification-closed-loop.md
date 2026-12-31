---
category: Fixed
packages: root, engine, commands, omp, opencode-v2, dsh
---

- **Restored the Steering Memo hard gate.** `mstar run land`, `mstar run archive`, and `mstar pr merge-gate` refuse with `coordination.steering-unresolved` while an open Steering Memo exists, include an executable recovery path, and `mstar run status` now surfaces disk-scanned open memos and pending steering decisions.
- **Closed resolve-memo and attempt-validity bypasses.** `fixed-and-reverified` requires a post-failure recovery attempt on the same checkpoint, `owner-waived` requires a non-empty reason and matching Owner receipt, `plan-reopened` no longer permanently waives checkpoints, latest-attempt freshness applies, and verification evidence/ledger writes plus leaf-seat actions are protected.
- **Hardened blind packets and `verify record`.** Packet provenance and contamination checks apply on record, visual/behavioral `on-track` records require canonical packets, prior-verdict text is rejected in observations, expanded source and diff markers are hard contamination, packet copies redact secrets, and verifier shells are strictly read-only.
- **Propagated Anchor Bundle revisions and lightweight runs.** `VerificationAttempt` records goal-contract/prototype revisions, forward revision advances invalidate stale attempts, blind-packet headers match the live plan, checkpoint parsing is unified, `--run <slug>` works without a ledger, and `run init --plan` runs the plan-quality bar.
- **Unified multi-plan views and Steering decisions.** `mstar view list`, `mstar view decisions`, and `mstar view serve` discover nested evidence bundles and steering memos, while `mstar view decide` resolves steering memos and preserves append-only receipts.
- **Propagated tamper-lock to every host write gate.** OMP, OpenCode, and DSH now enforce `.mstar/locked-paths.json` through the shared host write gate with the same `write.tamper-lock` refusal and `mstar verify unlock-tests` recovery.
- **Hardened `verify doctor` and `verify bootstrap`.** Doctor reports missing declared covered paths, and bootstrap emits a verify-kind `SKILL.md` with starter `covered_paths` and refreshes the root `AGENTS.md` repo-skills index when its markers exist.

<!-- CN -->
- **恢复 Steering Memo 硬门禁。** 存在未关闭 Steering Memo 时，`mstar run land`、`mstar run archive` 与 `mstar pr merge-gate` 以 `coordination.steering-unresolved` 拒绝并给出可执行恢复路径；`mstar run status` 同时展示磁盘扫描的未关闭 memo 与待处理 steering 决策。
- **封堵 resolve-memo 与尝试有效性绕过。** `fixed-and-reverified` 必须绑定失败后同 checkpoint 的恢复尝试，`owner-waived` 必须带非空原因和匹配的 Owner receipt，`plan-reopened` 不再永久豁免 checkpoint，最新尝试 freshness 生效，并保护验证证据/ledger 写入及叶席位操作。
- **加固盲包与 `verify record`。** 记录时复检 packet 出处与污染，visual/behavioral 的 `on-track` 记录要求 canonical packet，observation 命中先验 verdict 文本即拒绝，扩展源码与 diff 标记纳入硬污染，packet 副本脱敏，verifier 壳层严格只读。
- **传播 Anchor Bundle 修订并支持轻量运行。** `VerificationAttempt` 记录目标契约与原型修订，向前推进修订会使旧尝试失效，盲包头部与实时计划一致，统一 checkpoint 解析，`--run <slug>` 无 ledger 也可用，`run init --plan` 运行计划质量门禁。
- **统一多计划视图与 Steering 决策。** `mstar view list`、`mstar view decisions` 与 `mstar view serve` 发现嵌套证据包和 steering memo；`mstar view decide` 关闭 steering memo 并保留 append-only receipt。
- **向所有宿主写入闸门传播 tamper-lock。** OMP、OpenCode 与 DSH 通过共享宿主写入闸门执行 `.mstar/locked-paths.json`，返回一致的 `write.tamper-lock` 拒绝与 `mstar verify unlock-tests` 恢复命令。
- **加固 `verify doctor` 与 `verify bootstrap`。** doctor 报告声明但缺失的 covered path；bootstrap 生成带 `kind: "verify"` 与 starter `covered_paths` 的 `SKILL.md`，并在根 `AGENTS.md` 存在标记时刷新 repo-skills 索引。
