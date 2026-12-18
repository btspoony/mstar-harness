---
category: Changed
packages: root,omp,dsh,cli
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent 19.8.0 in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.8.0. bun.lock re-resolves the @oh-my-pi/* stack to 19.8.0 with one copy of each package. No adapter change was required.
- Moved both dsh-llm-fallbacks literals (the packages/dsh devDependency and the CLI's mstar.dshLlmFallbacks) from 0.9.0 to 0.9.2. 0.9.1 and 0.9.2 only move the plugin's @deepseek-ai/dsh-* peer surface to 0.3.0-rc.2 and 0.3.0-rc.3, matching the repo's rc.3 line, with no source change.

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.0（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.0。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.0，每个包只有一份。无需适配层改动。
- 将两处 dsh-llm-fallbacks 字面量（packages/dsh 开发依赖与 CLI 的 mstar.dshLlmFallbacks）从 0.9.0 升至 0.9.2。0.9.1 与 0.9.2 仅把插件的 @deepseek-ai/dsh-* peer 面升到 0.3.0-rc.2 与 0.3.0-rc.3，与本仓库的 rc.3 线一致，无源码改动。
