---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent **19.4.8** in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.4.8 so the packaged-plugin smoke test validates against the host range the package declares. bun.lock re-resolves the @oh-my-pi/* stack to 19.4.8. No adapter change was required: 19.4.8 advertises no new breaking changes over 19.4.7 (optional additions such as gatewayRoute and continueShortcuts, plus fixes).

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.8**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.8，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.8。无需适配层改动：19.4.8 相对 19.4.7 没有新的破坏性变更（可选增量如 gatewayRoute、continueShortcuts，以及若干修复）。
