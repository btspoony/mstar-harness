---
category: Changed
packages: root
---

- **Direct Contract opens `mstar-prepare` and `mstar-verification`:** `mstar-prepare` no longer excludes direct units and triggers before any non-trivial feature, change or fix; `mstar-coding-behavior` and `mstar-verification` trigger descriptions state their implementation and post-implementation verification scope; `pm`, `operating-contract`, `entry-contract` and the omp host reference require opening `mstar-prepare` before the first product edit and dispatching one bounded read-only `verifier` on the host/session default model before commit/PR — same-model locking never skips the verifier.
- **No skill-budget ceilings raised:** all skill files remain within `scripts/skill-budgets.manifest.json`.

<!-- CN -->
- **Direct Contract 打开 `mstar-prepare` 与 `mstar-verification`：** `mstar-prepare` 不再排除 direct units，并在任何非平凡功能、变更或修复前触发；`mstar-coding-behavior` 与 `mstar-verification` 的触发描述明确实现阶段与实现后验证职责；`pm`、`operating-contract`、`entry-contract` 与 omp 宿主参考要求在首次产品编辑前打开 `mstar-prepare`，并在 commit/PR 前在宿主/会话 `default` 模型上派发 1 轮有界只读 `verifier`——同模型锁定绝不跳过 `verifier`。
- **未放宽任何技能预算上限：** 全部技能文件仍处于 `scripts/skill-budgets.manifest.json` 上限内。
