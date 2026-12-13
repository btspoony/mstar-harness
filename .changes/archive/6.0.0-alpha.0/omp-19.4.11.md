---
category: Changed
packages: root,omp
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent **19.4.11** in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.4.11 so the packaged-plugin smoke test validates against the host range the package declares. bun.lock re-resolves the @oh-my-pi/* stack to 19.4.11. No adapter change was required. 19.4.11 lists coding-agent breaking changes around `disabledExtensions` merging across config layers and the SDK `cfgDisabledExtensions` getter; this package does not use them. dsh-llm-fallbacks stays 0.9.0-alpha.1 in both hand-written literals already on main; npm's stable latest remains 0.8.11, and this bump does not downgrade that prerelease pin.

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent **19.4.11**（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.4.11，使打包插件冒烟测试校验的宿主版本范围与包声明一致。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.4.11。无需适配层改动。19.4.11 的 coding-agent 破坏性变更涉及 `disabledExtensions` 跨配置层合并，以及 SDK 的 `cfgDisabledExtensions` 只读 getter；本包未使用。dsh-llm-fallbacks 两处手写字面量保持 main 上已有的 0.9.0-alpha.1；npm 稳定版 latest 仍是 0.8.11，本次不把该预发布 pin 降级。
