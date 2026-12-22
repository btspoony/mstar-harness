---
category: Fixed
packages: root
---

- **Folded suggestion fences follow CommonMark semantics:** `withoutSuggestion()` in `pr review post` matches 3+-backtick suggestion openers, closes at the first bare fence of at least the opening length, and keeps the trailing-only guard so prose after a fence is never swallowed while 4-backtick suggestion blocks wrapping nested triple backticks and blank lines strip cleanly.
- **Reusable lint workflow identity guard verified:** `.github/workflows/lint.yml` retains `job.workflow_ref` / `job.workflow_sha` with empty-identity refusal and same-repository skip (no inspector suppression mechanism exists in `.github/`).
- **Blockquote fence depth normalization:** Guard 10 (`scripts/rule-duplication.ts`) now compares normalized blockquote depth (`>=` inside a fence, `===` to close) instead of raw prefix strings, handling varied quote spacing and nested quotes without exiting fences prematurely.
- **Stricter leaf delegation validation and optional-field wording:** `dispatch.ts` rejects contradictory grant tokens in trailing leaf `delegation` text; `document-schema.ts` reports blank or empty-map `delegation` as `document.frontmatter.invalid` instead of a missing required field (`validation.impl.ts` already returns role-aware `derivedDefaults.delegation`).
- **Explicit empty marker-prefix guard and tighter PR URL validation:** `pr checks` refuses explicit empty `--marker-prefix` for marker-publishing bots (`mstar-inspector review`) with `pr.checks.marker-prefix-required` while preserving marker-less support for custom bots; `evaluatePrChecks` matches the same guard; `PR_URL_PATTERN` is shared across `merge-gate` and `checks` and tightens host, owner, and repo character classes to reject path-traversal and invalid segments.
- **Collaboration UI visual polish:** aligned Milestones timeline dots and divider spacing (dropping redundant mid-dots), wrapped Issues filters in `PanelBody` for horizontal inset, restored the 2-column Overview residual grid, and applied hairline borders and active inset fills to host controls across `packages/ui` (`prototype.html`, stylesheets, and screens; `DESIGN.md` and `snapshot.json` already matched).

<!-- CN -->
- **折叠建议代码块遵循 CommonMark 语义：** `pr review post` 中的 `withoutSuggestion()` 现匹配 3 个及以上反引号的 suggestion 起始围栏，在首个长度不少于起始围栏的裸围栏处闭合，并保留仅移除末尾块的保护，避免吞掉围栏后的正文；使用 4 个反引号包裹嵌套三反引号与空行的建议块仍可干净剥离。
- **核验可复用 lint 工作流身份校验：** `.github/workflows/lint.yml` 保留 `job.workflow_ref` / `job.workflow_sha`、空身份拒绝与同仓库跳过逻辑（`.github/` 中不存在 inspector 抑制机制）。
- **引用块围栏深度归一化：** Guard 10（`scripts/rule-duplication.ts`）改为比较归一化后的引用深度（围栏内 `>=`，闭合时 `===`），而非原始前缀字符串，正确处理不同空格写法与嵌套引用，避免围栏提前退出。
- **收紧叶节点 delegation 校验与可选字段报错：** `dispatch.ts` 拒绝叶节点 `delegation` 尾部自相矛盾的授权词；`document-schema.ts` 将空值或空映射的 `delegation` 报为 `document.frontmatter.invalid`，不再误报为缺失必填字段（`validation.impl.ts` 已按角色返回 `derivedDefaults.delegation`）。
- **显式空 marker-prefix 拒绝与 PR URL 校验收紧：** `pr checks` 对会发布标记的机器人（`mstar-inspector review`）拒绝显式空 `--marker-prefix` 并返回 `pr.checks.marker-prefix-required`，同时保留自定义无标记机器人的支持；`evaluatePrChecks` 保持一致；`merge-gate` 与 `checks` 共用收紧后的 `PR_URL_PATTERN`，拒绝路径穿越与非法 host/owner/repo 字符。
- **协作界面视觉打磨：** 对齐里程碑时间线圆点与分隔间距（去除冗余中点），将问题筛选栏包裹于 `PanelBody` 以补足水平内边距，恢复概览页双列残余网格，并为 `packages/ui` 中的宿主控件应用细线边框与激活态内嵌填充（涉及 `prototype.html`、样式表与页面；`DESIGN.md` 与 `snapshot.json` 已一致）。
