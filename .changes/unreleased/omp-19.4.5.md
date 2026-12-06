---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent **19.4.5** in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.4.5 so the packaged-plugin smoke test validates against the host range the package declares. bun.lock re-resolves the @oh-my-pi/* stack to 19.4.5. No adapter change was required: 19.4.5 advertises no new breaking changes over the already-adopted 19.4.4 surface (usage-reset logging, auth-broker version status, `usage.refreshInterval`, `fallbackImageCountBudget`, resume/tree branch UI, and assorted terminal/browser/Windows fixes).

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.5**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.5，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.5。无需适配层改动：19.4.5 相对已采纳的 19.4.4 表面没有新的破坏性变更（usage reset 日志、auth-broker 版本状态、`usage.refreshInterval`、`fallbackImageCountBudget`、resume/tree 分支 UI，以及若干终端/浏览器/Windows 修复）。
