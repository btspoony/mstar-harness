---
category: Breaking
packages: root
---

- Added the **owner-confirmed UI verification mode**: a plan declares `ui_verification_mode: visual-e2e | unit-lint | N/A`, a frontend plan also records `owner-confirmed`, and `visual-e2e` adds one final local capture task whose screenshot or short video is uploaded to a fresh carrier issue pinned to the PR repository (captures exclude secrets, credentials and personal data) and linked from the PR by verified attachment URLs.
- **Breaking for existing plans:** `ui_verification_mode` is required front matter, so a plan that omits it fails `mstar lint` (`document.frontmatter.missing`) until it declares the mode — `N/A` for non-frontend work.
- `visual-e2e` completes on initial publication without a PR and recaptures affected scenarios in a fresh carrier when a push or the finalized delivery head invalidates them; link verification, carrier closure and local cleanup belong to the PR delivery tail.
- Deployment, device, live-provider and authenticated-account verification stays exclusive to an independently requested `mstar-e2e` workflow; no helper skill is a dependency.

<!-- CN -->
- 新增**owner 确认的 UI 验证模式**：plan 声明 `ui_verification_mode: visual-e2e | unit-lint | N/A`，前端 plan 另记 `owner-confirmed`；`visual-e2e` 增加一个最终本地取证 task，截图或短视频上传到固定 PR 仓库的全新 carrier issue（取证排除密钥、凭据与个人数据），并以校验过的附件 URL 链接到 PR。
- **对既有 plan 为破坏性变更：** `ui_verification_mode` 成为必填 front matter，缺省时 `mstar lint` 报 `document.frontmatter.missing`，直到声明该模式（非前端工作写 `N/A`）。
- `visual-e2e` 在首次发布前无需 PR 即完成；推送或最终交付 head 使受影响场景失效时，在全新 carrier 上重拍。链接校验、carrier 关闭与本地清理归 PR 交付尾部。
- 部署、真机、live provider 与具名/已认证账号的验证仍专属独立请求的 `mstar-e2e` workflow；不依赖任何辅助 skill。
