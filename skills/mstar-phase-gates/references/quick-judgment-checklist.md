# Quick judgment checklist

## 快速判定（PM）

1. `specify` 是否完成？
2. `clarify` 是否完成（高影响歧义是否收敛）？
3. 意图门禁是否满足（真实目标 / 成功判据 / 非目标已写明）？
4. `plan` 是否完成并可引用？
5. 若 plan 涉及 UI 工作：`DESIGN.md` 是否存在且满足声明的 completeness level（见 `mstar-design-md`）？
6. 若分批/暂缓/临时绕行，Tracked Follow-up Gate 是否落在可追踪载体——plan、CreatePlan mirror、store issue、PM Task Board 或含关联证据的 milestone——而不是只在对话里？
7. `tasks` 是否完成？
8. Assignment front matter 是否含 **`task_category`**（实现类任务）并与 Owner 一致？
9. 若中途出现 plan drift，是否先回写再继续？
10. 实现说明中是否体现"最小耐久切片 + 手术式改动 + 可验证检查"？
11. 每个任务是否满足容量判据：声明 Effort band、单轮闭合其 Files 与验证门、写明 split point（Task shape / session fit → `mstar-artifacts/references/plan-quality-bar.md` item 7）？
12. 声明 `visual` / `behavioral` 的 plan 是否带 owner 确认的 `verification_surface` 与一致的 `verification_confirmation`（`visual` 另带确认的 `prototype_revision`；无取证也无行为探针义务时写 `none` + `final`）？
13. plan 是否带完整、owner 已确认且两个 revision 一致的 `## Goal Contract`？
14. 每条 criterion 是否带 contract revision、至少一个 goal item 与单一 evidence type，且每个 task 都写 `Satisfies`？
15. 正式开发（压缩热修除外）是否能从本 plan 找到适用的原型或行为示例、决策依据，并说明每个目标的判据能排除哪种错误结果？若不能，PM 按 `mstar-prepare` 回到缺口处，修订示例或判据再锁定。此项是语义判断，不以字段齐全替代。若 `verification_cadence: sync-checkpoint`，确认 `## Verification Checkpoints` 只声明高风险转折边界（首次检验承重 Assumption、跨 plan 契约交接、不可逆或高代价回退的集成点），且每个 Verification Checkpoint 写明切片边界、首次检验的 `G<N>` 与 Assumptions、一个判别性开发层探针与反证观察、门控依赖、In-slice 声明和 Deferred-to-later-CP 排除（未选 `sync-checkpoint` 时缺该节 = 原连续流程不变，1–2 task plan、热修与纯底层原子重构不欠此节）；契约 → `mstar-verification/references/shared/evidence-contract.md` § Verification checkpoints。
16. 开发 plan 是否完整声明 `verification_surface` × `verification_cadence`：`async-sidecar` 须在正文声明 `## Async Verification`（`base_sha`、`bootstrap`、`probe`、`scenarios`、`redaction`），`sync-checkpoint` 须声明 `## Verification Checkpoints`，`none` 只配 `final`，开发 plan 不得声明 `external-e2e`（缺章、缺字段或非法组合拒绝锁 plan）；契约 → **`references/verification.md`**。

**任一项为「否」时，`Gate decision` 必须是 `blocked`**。

> 迭代级活动（specs/ADR promotion / iteration-close）见 `mstar-iteration`；per-plan compound 见 `mstar-knowledge`。
