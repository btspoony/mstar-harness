# Hotfix exception and minimum evidence

## Hotfix 例外

**热修通道（hotfix lane）**：既有分支上的几行修复走既有压缩路径 —— 先做一次最小的 workflow/plan 注册，再落修复与 PR；预 PR 的完整仪式（任务分解、plan QC）不欠。owner 确认的 `verification_surface: visual` + `verification_cadence: final` 前端修复**不进入**此压缩路径（立即开 draft 仅属压缩路径）：standalone 修复按普通 standalone 发布顺序执行（accepted source head 取证 → 验收 → `Done` → compound → publisher head reconciliation → 自己的 target PR，创建后在其上发布证据并读回校验）；iteration 修复**不另开 target PR**，并入该迭代 layer ref 随层交付，本地取证须在该 layer 发布前就绪，证据发布与读回校验须在其进入 merge-ready 前完成。gets / skips / owed 与证据要求 → **`references/playbook-vs-hotfix.md`** § Hotfix 例外（full）；模式契约 → **`references/verification.md`** § Phase 1 / Hotfix。

## 最小证据要求

- Prepare：问题定义、歧义结论、plan 链接；开发的设计与反例见 `mstar-prepare` § Evidence。Execute：tasks 清单、实现自检、审查与验证证据。每个结论须有可复核的命令、输出、截图或复现步骤。
- **证据与变更同层。** 单测/集成测试是 plan task 的默认证据；**开发 plan** 中，真机、部署 E2E、live provider、具名/已认证账号、安装产物 **不写成 task，也不构成任何 gate 的证据义务**——各层自行测试，缺环境如实记为未验证。这类验证的**唯一**落点是用户显式请求的独立 `mstar-e2e` workflow（`verification_cadence: external-e2e`）：该 workflow 自身以 plan 注册并承载命名场景，是此边界的合法例外（授权来源见 `mstar-harness-core` § 定向执行与验证边界）。issue/需求/验收文本中出现的端到端场景**不构成**在开发 plan 中加 task 的授权；前端 plan 的 `verification_surface: visual` 本地取证 task 由该 plan 的声明授权，**不是**这类验证 → **`references/verification.md`**。
