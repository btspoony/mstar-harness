---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent **19.4.7** in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.4.7 so the packaged-plugin smoke test validates against the host range the package declares. bun.lock re-resolves the @oh-my-pi/* stack to 19.4.7. No adapter change was required: 19.4.6 and 19.4.7 advertise no new breaking changes over the already-adopted 19.4.5 surface (optional extension/API additions, an Exa search default change, and assorted TUI, session, worktree, and memory fixes).

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.7**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.7，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.7。无需适配层改动：19.4.6 与 19.4.7 相对已采纳的 19.4.5 表面没有新的破坏性变更（可选 extension/API 增量、Exa 搜索默认值调整，以及若干 TUI / session / worktree / 内存修复）。
