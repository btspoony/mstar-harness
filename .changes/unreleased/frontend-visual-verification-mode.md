---
category: Breaking
packages: root
---

- Added the **owner-confirmed UI verification mode**: a plan declares `ui_verification_mode: visual-e2e | unit-lint | N/A`, a frontend plan also records `owner-confirmed`, and `visual-e2e` adds one final local capture task whose screenshot or short video is uploaded to a fresh carrier issue pinned to the PR repository (captures exclude secrets, credentials and personal data) and linked from the PR by verified attachment URLs.
- **Breaking for existing plans:** `ui_verification_mode` is required front matter, so a plan that omits it fails `mstar lint` (`lint.plan.frontmatter.missing`) until it declares the mode — `N/A` for non-frontend work.
- `--attach` is pinned to GitHub CLI 2.104.0 (documented at https://cli.github.com/manual/gh_issue_create); probe `--help` on `gh issue create`, `gh issue edit`, `gh pr edit` and `gh pr comment` before use, and an older CLI upgrades or `Blocked`.
- `visual-e2e` completes on the accepted source head before any PR; the publisher reconciles that capture with the first publishable head (recorded applicability for unchanged inputs, fresh-carrier recapture for changed ones), and the delivery tail verifies links, recaptures affected rows on a surface-changing push before merge-ready, closes used and superseded carriers, then cleans up.
- Owner-confirmed `visual-e2e` work stays out of the compressed hotfix lane: a standalone hotfix publishes through its own PR after task, acceptance, `Done`, compound and publisher handoff, while an iteration-owned hotfix opens no separate target PR and ships through its layer ref once evidence is ready.
- Deployment, device, live-provider and authenticated-account verification stays exclusive to an independently requested `mstar-e2e` workflow; no helper skill is a dependency.

<!-- CN -->
- 新增**owner 确认的 UI 验证模式**：plan 声明 `ui_verification_mode: visual-e2e | unit-lint | N/A`，前端 plan 另记 `owner-confirmed`；`visual-e2e` 增加一个最终本地取证 task，截图或短视频上传到固定 PR 仓库的全新 carrier issue（取证排除密钥、凭据与个人数据），并以校验过的附件 URL 链接到 PR。
- **对既有 plan 为破坏性变更：** `ui_verification_mode` 成为必填 front matter，缺省时 `mstar lint` 报 `lint.plan.frontmatter.missing`，直到声明该模式（非前端工作写 `N/A`）。
- `--attach` 钉在 GitHub CLI 2.104.0（文档：https://cli.github.com/manual/gh_issue_create）；使用前在 `gh issue create`、`gh issue edit`、`gh pr edit`、`gh pr comment` 上先跑 `--help` 探测，旧版 CLI 升级，否则 `Blocked`。
- `visual-e2e` 在 accepted source head 上、任何 PR 之前完成；publisher 在开 PR 前把该取证与首个可发布 head 对账（输入不变则记录适用性，输入变化则以全新 carrier 重拍受影响场景）；交付尾部校验链接、在 surface-changing 推送后于 merge-ready 前重拍受影响行、关闭已用与已被取代的 carrier，最后清理本地文件。
- owner 确认的 `visual-e2e` 工作不进入压缩热修路径：standalone 修在取证、验收、`Done`、compound 与 publisher handoff 之后通过自己的 PR 发布；iteration 修不另开 target PR，取证就绪后随迭代 layer ref 交付。
- 部署、真机、live provider 与具名/已认证账号的验证仍专属独立请求的 `mstar-e2e` workflow；不依赖任何辅助 skill。
