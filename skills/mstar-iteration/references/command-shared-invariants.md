# Iteration entry 共享 invariants + preflight

`pm-iteration` 各模式共享副本；模式路由 → `skills/pm-iteration/SKILL.md`，细节 → `skills/pm-iteration/references/entry-modes.md`。

## PM invariants

| 禁止（PM 线程） | 必须 |
|-----------------|------|
| Stay-in-lead 条件外改产品代码/测试/QC | 按 `skills/pm/SKILL.md` § PM Execution Boundary 派发；PM Acceptance 仅限有界核验 → `skills/pm/references/acceptance.md` |
| 多 task plan 用 inline 大包派发 | 按 `mstar-sdd` 切片派发 fresh implementer |
| 只写 Assignment 就进下一 gate | 同轮发出 invoke（`mstar-host` § 1） |
| 跳过 iteration-close / 整链证明即宣称完成 | 全 Done 后对账未发布范围 → close → close-delta → `mstar-delivery/references/pr-delivery.md` → Workflow Close Out |
| 不满足 bounded-lead 的 PR 修复 | dispatch `fullstack-dev` / `ops-engineer` |

恢复/origin 披露 → `mstar-harness-core/references/run-outcome.md`；派发 → `mstar-dispatch-gates` + `mstar-host`。

## Assignment preflight

派发前按 compass `enforcement` 校验最新 Assignment（路径加引号）：

- 默认（warn-only）：`command -v mstar-harness >/dev/null 2>&1 && mstar-harness roles dispatch "<assignment-file>"`
- `enforcement: hard`（fail-fast）：`if command -v mstar-harness >/dev/null 2>&1; then mstar-harness roles dispatch "<assignment-file>" || exit 1; fi`

## Progress tracking

全程记在 `{HARNESS_DIR}/store.db`、`{PLAN_DIR}`、`{SDD_DIR}/progress.md` 与 compass `PR stack`，不调宿主 Todo 工具：

| Milestone | 记录 | 关闭 |
|-----------|------|------|
| plan-wave | 进入 Phase 2 | 各 plan `Done` |
| `phase-3-iteration-close` | 仅剩 1 个非 `Done` plan | §3.5 全 `[x]` |
| `delivery-chain` | 首个 layer PR 发布 | 全层 merge + 整链证明 |
| `workflow-close` | 整链证明后 | `mstar workflow close --workflow <id>` exit 0 + 投影一致 |

## Continuous execution STOP list

执行 **`mstar-iteration` §2.6**（连续编排，不做例行 yes/no check-in）。仅以下情况升级用户：

- 缺少 `iteration_base_branch` / `target_branch`
- 某层「Merge authorization」未满足（`mstar-delivery/references/pr-delivery.md`）
- tracker 报无法解决的 blocker（`pr-stack.md`）
- `Blocked`：真冲突、secrets、不可逆范围缺口、多轮无法 merge-ready
- 用户显式打断

execute→close 回合收尾须发出 invoke 或指名下一 Assignment。Phase 1 仅在 UI/交互式目标按 §1.2.5 确认原型；非 UI / backend / refactor / doc 迭代跳过原型（`phase-1-prepare.md` §1.2.5）。
