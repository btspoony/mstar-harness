---
category: Changed
packages: root
---

- **`visual-e2e` evidence is captured locally and published on the PR itself.** The final task now owes local records and retained artifacts on the accepted source head — capture head, command, tool and environment, viewport/theme, steps, expected versus actual, outcome, before state or its absence, coverage and artifact path — and completes without a PR, issue or URL. A temporary carrier issue is no longer required or expected for transport; an issue carries durable context or follow-up only.
- **Publication is the publisher's own phase, after the PR exists.** The publisher keeps each capture head, reconciles it with the publishable head, publishes the scenario summary and key screenshots in `## Visual evidence` with video, logs, reproduction and environment in linked PR comments, discovers the CLI attachment capability instead of assuming `--attach`, reads the body and comments back, and confirms every link resolves and is reachable before merge-ready. Oversized media is trimmed, re-encoded or compressed without changing the observed result; an artifact that still cannot publish gets an owner-approved accessible host whose access and retention are disclosed, or `Blocked`.
- Updated the canonical policy (`mstar-phase-gates/references/ui-verification-mode.md`), PM `pr-description` / `plan-management` / `acceptance` / `pr-delivery`, SDD task-report blocks, the plan template, the hotfix playbook, the frontend verification ADR and the browser-harness knowledge note. Mode enum, plan schema and capture tooling are unchanged.

<!-- CN -->
- **`visual-e2e` 证据改为本地捕获并在 PR 上直接发布。** 最终任务在验收源码 head 上只欠本地记录与保留产物（捕获 head、命令、工具与环境、视口/主题、步骤、预期与实际、结论、之前状态或其缺失原因、覆盖说明、产物路径），无需 PR、issue 或 URL 即可完成。临时 carrier issue 不再是必需的传输通道；issue 仅承载持久上下文或后续事项。
- **发布归发行方阶段，发生在 PR 存在之后。** 发行方保留每个捕获 head 并与可发布 head 对账，把场景摘要与关键截图发布在 `## Visual evidence`，视频、日志、复现步骤与环境放在 PR 评论并链接，附件能力通过 CLI 发现而非假定 `--attach`，随后回读正文与评论、确认每个链接在 merge-ready 前可解析且可访问。超限素材在不改变观测结果的前提下裁剪、重编码或压缩；仍无法发布的产物改由 owner 明确批准的、披露访问与保留条件的可访问托管，或 `Blocked`。
- 已同步更新规范文件（`mstar-phase-gates/references/ui-verification-mode.md`）、PM `pr-description` / `plan-management` / `acceptance` / `pr-delivery`、SDD 任务报告块、plan 模板、hotfix playbook、前端验证 ADR 与浏览器 harness 知识条目。模式枚举、plan schema 与捕获工具链不变。
