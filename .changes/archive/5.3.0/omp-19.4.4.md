---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent **19.4.4** in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.4.4 so the packaged-plugin smoke test validates against the host range the package declares. bun.lock re-resolves the @oh-my-pi/* stack to 19.4.4. No adapter change was required: 19.4.4 advertises no new breaking changes over the already-adopted 19.4.2 surface (OpenAI-compatible reasoning-field probe, TLS/EPROTO retry, OpenAI login fallback port, and Claude Code-mode diagnostics omission).

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.4**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.4，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.4。无需适配层改动：19.4.4 相对已采纳的 19.4.2 表面没有新的破坏性变更（OpenAI 兼容推理字段探测、TLS/EPROTO 重试、OpenAI 登录回退端口、以及 Claude Code 模式省略 diagnostics）。
