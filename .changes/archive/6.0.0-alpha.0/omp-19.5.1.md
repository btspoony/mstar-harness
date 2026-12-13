---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent 19.5.1 in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.5.1 so the packaged-plugin smoke test validates against the host range the package declares. bun.lock re-resolves the @oh-my-pi/* stack to 19.5.1. No adapter change was required. 19.5.0 removes StreamOptions.relocateDemotedReasoning, replaces the prompt-cache-prewarm compatibility axis, and removes getSessionOwnersDir(); this package does not use them. dsh-llm-fallbacks is unchanged by this omp bump; the dsh 0.3.0-rc.1 upgrade in the same release moves it to 0.9.0.

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.5.1（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.5.1，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.5.1。无需适配层改动。19.5.0 移除了 StreamOptions.relocateDemotedReasoning、替换了 prompt-cache-prewarm 兼容轴，并移除了 getSessionOwnersDir()；本包未使用这些接口。dsh-llm-fallbacks 不受本次 omp 升级影响；同一次发布中的 dsh 0.3.0-rc.1 升级会把它升到 0.9.0。
