# Prepare gates: specify → clarify → plan

正式 `development`（独立 plan 或迭代）在首次准备或实质变更时采用 inherit-or-author：若 `orche` 已交接 Owner 确认的上游 Anchor Bundle，PM 按引用继承 `goal_contract_revision`、`prototype_revision` 与 `prototype_confirmation: owner-confirmed` 并跳过重复 Research/Goal/Prototype 访谈；若无上游 Anchor 直接启动，则内联执行 Layer 3 **`mstar-prepare`**（详细流程归该 skill）。下列门禁检验同一轮工作的产物，不做第二轮访谈；plan 质量 lint 等 Yellow 项失败时写 `recovery.warnings[]` 软着陆，只有 Red 边界阻断。`verification/report-only` 保持原有门禁；热修先按 § Hotfix 例外分流。

- **`specify`** — 问题陈述、用户价值、范围/非目标、DoD 草案。
- **`clarify`** — 关键歧义清单与结论；高影响歧义必须收敛，否则 `Blocked`。
  - **意图核对**：区分**用户字面表述**与**待解决的真正问题**；手段与目标混淆须在此收敛。
  - **结构化澄清**：宿主提供 `question` 工具时优先使用；否则用结构化正文选项。
  - **批量边界**：能查代码库/文档得到的答案先探索、不提问；每个待确认问题带推荐答案；沿设计决策树每轮问满无依赖 frontier，有依赖的串行收敛。风格/惯例分叉单独提问，不并入批量。`clarify` 结束前列出已决事项、open 假设与 **ADR-candidate** 判定（只判定、不落盘）。
  - **方案呈现**：owner-facing 方案与方向重开契约归 **`mstar-solution-options`**。
- **`plan`** — 技术方案、长期目标状态、模块边界/接口契约、风险与回滚点、验证计划。
  - **意图门禁**：锁 plan 前须书面写清**真实目标 / 成功判据 / 非目标**。
  - **Goal Contract**：正文一个 `## Goal Contract` 覆盖 Goal / Target users / Expected behavior change / Non-goals / Success signals / Assumptions 六部分；front matter 写 `goal_contract_revision`、`goal_contract_confirmed_revision`、`goal_contract_confirmation: owner-confirmed` 与 `goal_contract_confirmed_at`。五个 owner 部分任一变即推进 revision 并重新确认；Assumptions 仅作者推断，不改 revision。两个 revision 不等即 `lint.plan.goal-contract.stale`，在注册与 `lint --type plan --profile mstar` 处阻断（仅 `lint.plan-quality.*` 软着陆为 advisory `recovery.warnings[]`）；判据 → **`mstar-artifacts/references/plan-quality-bar.md`** item 1。
  - **Criterion/任务 trace**：`## Acceptance Criteria` 为六列表 `ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition`；每行重复 `goal_contract_revision`、关联 `- G<N>: …`、选单一 `Evidence type`（`hermetic-e2e`、`contract-integration`、`invariant-unit`、`trace`、`screenshot/video`、`manual checklist`）；可选 `rollout_safety`（`feature-flagged` | `reversible-migration` | `irreversible-contract`）；task 在 Files 后写 `Satisfies: <ids>`。缺口触发 `lint.plan.trace.*`（`lint.plan-quality.*` 软着陆 `recovery.warnings[]`）；判据 → **`mstar-artifacts/references/plan-quality-bar.md`** item 1。
  - **Verification declaration**：front matter 声明正交两轴 `verification_surface`（`visual` | `behavioral` | `none`）与 `verification_cadence`（`final` | `sync-checkpoint` | `async-sidecar`；`external-e2e` 仅由独立授权的 `mstar-e2e` workflow 声明）；`visual`/`behavioral` 须 owner-confirmed，只有 `visual` 须带 confirmed `prototype_revision`。`sync-checkpoint` 声明 `## Verification Checkpoints`；`async-sidecar` 声明 `## Async Verification`（`base_sha`、`bootstrap`、`probe`、`scenarios`、`redaction`）；`final`/`none` 省略。矩阵与边界 → **`references/verification.md`**；契约 → **`mstar-verification/references/shared/evidence-contract.md`** § Verification checkpoints。
  - **长期方案优先 / Tracked Follow-up Gate**：先设计目标状态再裁剪本轮切片；部分范围须写明 roadmap（批次、依赖、暂缓项、owner/触发条件、最终完成定义），一句“后续再做”不作数。
  - **Recall receipt**：记录相关 knowledge/research 输入（复用与被否决策一并注明；无适用输入如实记空）。
  - **ADR 落地**：裁决每个 `ADR-candidate`——跨本轮存活的按 `proposed/TEMPLATE.md` 创建 `{ADR_DIR}/proposed/<class>/`；本轮实施的 `Done` 前经 `## Review Gate Summary` 的 `ADR: <path>` 指向 `implemented/`；被裁掉的候选不再记录。判据 → `mstar-doc-corpus/references/adr.md`。
- **开发 AC 审查**：锁 plan 前退回把 live API/provider receipt、具名或已认证 host/account、安装后的 plugin/artifact、真机/已部署环境作为开发任务/验收门禁的条目；改写为隔离 fixtures、`contract-integration`、本地隔离 `hermetic-e2e`、零 mock `invariant-unit` 例外或本地构建 CLI/MCP 证明。另行显式授权的独立 `mstar-e2e` workflow（`external-e2e`）不倒灌开发 plan。
- **Acceptance-Tests-First + Tamper-Lock（默认开启，非平凡行为变更）**：实现前先编写并评审失败的黑盒契约测试（`contract-integration` / `hermetic-e2e`；`invariant-unit` 仅限零 mock 纯核心），默认用 `mstar verify lock-tests` 写入 `.mstar/locked-paths.json`（hook 宿主经 `hooks/mstar-write-gate.mjs` 拦截，无 hook 宿主靠对称 CI diff-gate）；解锁走 `mstar verify unlock-tests --reason <text>`（写入 `unlocked_records`）；trivial 与 docs-only 豁免。
- **Verification confirmation**：声明 `visual` 或 `behavioral` 的 plan 须在 front matter 带 owner 确认的 `verification_surface` 与 `verification_confirmation: owner-confirmed`；`visual` 另带确认的 `prototype_revision`，无取证也无行为探针义务时写 `none` + `final`。声明与边界 → **`references/verification.md`**。
