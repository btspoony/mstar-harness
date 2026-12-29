# Iteration entry invariants and preflight

`pm-iteration` 各模式共享；模式路由归 `skills/pm-iteration/SKILL.md`。

## PM invariants

| 禁止 | 必须 |
|------|------|
| Stay-in-lead 条件外改产品代码/测试 | 按 `skills/pm/SKILL.md` § PM Execution Boundary 派发；PM Acceptance 仅限有界核验 |
| 多 task plan 用 inline 大包派发 | 按 `mstar-sdd` 切片，fresh implementer |
| 只写 Assignment 就进下一 gate | 同轮发出 invoke（`mstar-host`） |
| 跳 close / 整链证明即宣称完成 | 全 Done → close → 非空 close-delta → `mstar-delivery/references/pr-delivery.md` → Workflow Close Out |
| PM 顶替不满足 bounded-lead 的 PR 修复 | dispatch `fullstack-dev` / `ops-engineer` |

## Assignment preflight

派发前按 compass `enforcement` 校验最新 Assignment（路径加引号）：

- warn-only：`command -v mstar >/dev/null 2>&1 && mstar roles dispatch "<assignment-file>"`
- hard：`if command -v mstar >/dev/null 2>&1; then mstar roles dispatch "<assignment-file>" || exit 1; fi`

## Progress and STOP

进度写 compass `## Plans`、plan frontmatter 与 `mstar run track` 的 head/PR；不使用宿主 Todo。仅剩一个非 Done plan 时准备 `phase-3-iteration-close`；首个 layer PR 后跟踪 delivery chain；整链证明后进入 Workflow Close Out。

连续执行，不例行问「是否继续」。仅以下升级：缺 base/target、merge authorization 未满足、tracker 不可解 blocker、`Blocked`（真实冲突/secrets/不可逆范围缺口/多轮无法 merge-ready）、用户显式打断。非 UI 目标按 Phase 1 §1.2.5 记 `N/A`，不造原型仪式。
