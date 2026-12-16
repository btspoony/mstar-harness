# Playbook vs hotfix（phase gates）

> **Load when:** choosing the Spec-Driven playbook path versus the Hotfix exception, or reading Execute-only playbook supplements.

## Hotfix exception (under Spec-Driven)

压缩路径与事后补记见下文 **§ Hotfix 例外**（Playbook 末尾）。

## Phase Gate Playbook

执行动作与最小产物见上文 **§ Spec-Driven 双阶段门禁**。本节仅 **Playbook 补充**（不重复 Prepare/Execute 长文）。

### Execute 补充（Playbook 专有）

- **`plan locked`**
  - 最小动作：在 plan 或 notes 记录当前锁定版本（日期或 hash）。
  - **Plan 质量门**（新 plan / 大改）：无 placeholder（`...`、`TBD`、`etc.`）—— 该判定在 **`plan(locked)`** 时点执行。Prepare 期间**唯一**被认可的未完成形态是带 owner 的 `TODO(owner: …)` marker（语法、owner 词汇与清除口径 → **`mstar-iteration/references/phase-1-prepare.md`** §1.3；清除期限按路线取：迭代初稿 = compass `status: locked`（**不是**该 plan 的 `plan(locked)` 时点）；独立 plan（无 compass）= 本节 `plan(locked)` 时点）；无 owner 的 placeholder 在任何阶段都不被接受。含 **Global Constraints** 与 per-task **Interfaces**；PM self-review 四问（每 task 可独立验证？依赖顺序清晰？无隐含假设？每 task 可单轮闭合其 Files 与验证门 — Task shape / session fit？→ **`mstar-artifacts/references/plan-quality-bar.md`** item 7）— 见 `mstar-artifacts/templates/plan.main.md` + **`mstar-artifacts/references/plan-quality-bar.md`**（自包含/验证门/STOP 条件/drift check/done criteria）。
- **`implement`**
  - 最小产物：实现 diff、自检证据、回报与 handoff；实现方（`fullstack-dev*` / `frontend-dev` / `ops-engineer`）的行为准则 → **`mstar-coding-behavior`**；编辑纪律 → 上文「可验证编辑与上下文纪律」。
  - **知识库 / 迭代 compass**：**默认**开工前扫 `{KNOWLEDGE_DIR}/README.md` 索引（若存在）并阅读与当轮相关的 **Active** 行（**即使 metadata 无 knowledge 链接**）；若 `plans[].metadata` 登记了 `primary_spec` / `spec_refs` / `iteration_compass` / `iteration_refs`，所链接文档**仍须**阅读；两类阅读均须在回报中说明已对齐 → **`mstar-conventions`**（路径与 metadata）· **`mstar-doc-corpus`**（文档形状与层间边界）。该 implement 时阅读是输入变化时的 re-alignment，不替代 Prepare 的锁前 recall receipt（见上文 Prepare `plan` 节）。

## Hotfix 例外（full）

通道选择与注册时机的唯一陈述在 **`mstar-phase-gates`** § Hotfix 例外；本节只给该通道的边界：

- **gets**：先做一次最小的 workflow/plan 注册（`specify(min) -> plan(min)`），随后修复 commit 落盘、其 draft PR 立即开出（开出不等于进入 PR delivery；合并门禁不变，见 `plan-management.md` § Stage Transitions）——base 按路线：standalone 的 head 是登记的修复分支、base 是登记的 target 分支；iteration 的修复并入该迭代的 layer ref，按 **`mstar-iteration/references/pr-stack.md`** 随层交付，不另开面向 target 的独立 hotfix PR。
- **skips**：PR 前的完整仪式（任务分解、plan QC），不是注册；压缩路径的其余门禁不变。
- **owed**：plan 细节与事后补记最迟在该行进入 `InReview` 时落地，任何情况下都在 `Done` 之前；QC / review 义务不变（`QC mode: single`）。PR bot 的 review 时序不设定这个截止点 —— **延后，从不豁免**。
- **`verification_surface: visual` + `verification_cadence: final`**：owner 确认的 visual + final 前端 hotfix **不进入**压缩路径，也不按本节 gets 立即开 draft；standalone 修复按普通发布顺序（accepted source head 取证 → 验收 → `Done` → compound → publisher head reconciliation → 自己的 target PR，创建后在其上发布证据、读回校验）；iteration 修复**不另开 target PR**，按 **`mstar-iteration/references/pr-stack.md`** 并入该迭代 layer ref 随层交付，本地取证记录与保留产物须在该 layer 发布前就绪，发布到该 layer PR 与读回校验须在其 merge-ready 前完成，publisher handoff 作用于该 layer head。立即开 draft 仅属压缩路径。顺序与证据 → **`references/verification.md`** § Hotfix。

**必须补记**：事后 `clarify/RCA`；触发条件、影响范围、修复与回滚摘要。

**示例**：既有分支上出现几行的 CI 修复（例如一处 lint 失败）。先登记 workflow/plan 行，再落修复 commit 并立即开出 draft PR（standalone：登记的修复分支 → 登记的 target 分支；iteration：修复并入该迭代的 layer ref，随层开出，不另开独立 PR），无需预 PR 的任务分解与 plan QC；随后补记 `clarify/RCA` 与触发条件 / 影响范围 / 修复 / 回滚摘要，最迟在该行进入 `InReview` 前完成；QC 与 `Done` 前义务照常。

