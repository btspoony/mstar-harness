---
category: Added
packages: root
---

- Added the **owner-confirmed UI verification mode**: a plan declares `ui_verification_mode: visual-e2e | unit-lint | N/A`, a frontend plan also records `owner-confirmed`, and `visual-e2e` adds one final local capture task whose screenshot or short video is uploaded once and linked from the PR by a verified attachment URL (a temporary carrier issue, created or extended with `--attach`).
- `visual-e2e` completes on initial publication without a PR (capture, carrier-issue upload and body read-back, prepared `## Visual evidence` section) and recaptures on an invalidating push to an existing PR; link verification, carrier closure and local cleanup belong to the PR delivery tail.
- Deployment, device, live-provider and authenticated-account verification stays exclusive to an independently requested `mstar-e2e` workflow; no helper skill is a dependency.

<!-- CN -->
- 新增**owner 确认的 UI 验证模式**：plan 声明 `ui_verification_mode: visual-e2e | unit-lint | N/A`，前端 plan 另记 `owner-confirmed`；`visual-e2e` 增加一个最终本地取证 task，截图或短视频一次性上传，并由校验过的附件 URL 链接到 PR（临时 carrier issue，创建或续传）。
- `visual-e2e` 在首次发布前无需 PR 即完成（取证、carrier issue 上传并读回 body、预写 `## Visual evidence` 段），已发布 PR 的失效推送则在当前 head 重拍；链接校验、carrier 关闭与本地清理归 PR 交付尾部。
- 部署、真机、live provider 与具名/已认证账号的验证仍专属独立请求的 `mstar-e2e` workflow；不依赖任何辅助 skill。
