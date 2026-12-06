---
category: Added
packages: root
---

- Added the **owner-confirmed UI verification mode**: a plan declares `ui_verification_mode: visual-e2e | unit-lint | N/A`, a frontend plan also records `owner-confirmed`, and `visual-e2e` adds one final local capture task whose screenshot or short video is attached once to the PR.
- Deployment, device, live-provider and authenticated-account verification stays exclusive to an independently requested `mstar-e2e` workflow; no helper skill is a dependency.

<!-- CN -->
- 新增**owner 确认的 UI 验证模式**：plan 声明 `ui_verification_mode: visual-e2e | unit-lint | N/A`，前端 plan 另记 `owner-confirmed`；`visual-e2e` 增加一个最终本地取证 task，截图或短视频一次性附加到 PR。
- 部署、真机、live provider 与具名/已认证账号的验证仍专属独立请求的 `mstar-e2e` workflow；不依赖任何辅助 skill。
