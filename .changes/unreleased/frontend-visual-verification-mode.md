---
category: Added
packages: root
---

- Added the **owner-confirmed UI verification mode**: a plan declares `ui_verification_mode: visual-e2e | unit-lint | N/A`, a frontend plan also records `owner-confirmed`, and `visual-e2e` adds one final local capture task whose screenshot or short video is uploaded once and linked from the PR by a verified attachment URL (a temporary carrier issue while no PR exists).
- `visual-e2e` completes before the PR on verified carrier-issue URLs and a prepared `## Visual evidence` section; link verification, carrier closure and local cleanup belong to the PR delivery tail, so no task waits for a PR.
- Deployment, device, live-provider and authenticated-account verification stays exclusive to an independently requested `mstar-e2e` workflow; no helper skill is a dependency.

<!-- CN -->
- 新增**owner 确认的 UI 验证模式**：plan 声明 `ui_verification_mode: visual-e2e | unit-lint | N/A`，前端 plan 另记 `owner-confirmed`；`visual-e2e` 增加一个最终本地取证 task，截图或短视频一次性上传，并由校验过的附件 URL 链接到 PR（尚无 PR 时先用临时 carrier issue）。
- `visual-e2e` 在 PR 之前即以校验过的 carrier issue URL 与预写的 `## Visual evidence` 段完成任务；链接校验、carrier 关闭与本地清理归 PR 交付尾部，任何 task 都不等待 PR。
- 部署、真机、live provider 与具名/已认证账号的验证仍专属独立请求的 `mstar-e2e` workflow；不依赖任何辅助 skill。
