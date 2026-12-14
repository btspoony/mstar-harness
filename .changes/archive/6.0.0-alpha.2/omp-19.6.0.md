---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent 19.6.0 in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.6.0 so the packaged-plugin smoke test validates against the host range the package declares. bun.lock re-resolves the @oh-my-pi/* stack to 19.6.0. No adapter change was required. 19.6.0 removes the `read` tool's `rev` parameter; this package does not use it.

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.6.0（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.6.0，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.6.0。无需适配层改动。19.6.0 移除了 `read` 工具的 `rev` 参数；本包未使用该参数。
