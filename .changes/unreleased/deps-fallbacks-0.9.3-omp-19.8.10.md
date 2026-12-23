---
category: Changed
packages: root,omp,dsh,cli
---

- Raised the omp host baseline to @oh-my-pi/pi-coding-agent 19.8.10 in the root and @mstar-harness/omp devDependencies, and moved the optional omp peer to ^19.8.10. bun.lock re-resolves the @oh-my-pi/* stack to 19.8.10. No adapter change was required.
- Moved both dsh-llm-fallbacks literals (the packages/dsh devDependency and the CLI's mstar.dshLlmFallbacks) from 0.9.2 to 0.9.3.

<!-- CN -->
- 将 omp 宿主基线升至 @oh-my-pi/pi-coding-agent 19.8.10（根与 @mstar-harness/omp 开发依赖），并把可选 omp peer 升至 ^19.8.10。bun.lock 将 @oh-my-pi/* 栈重新解析到 19.8.10。无需适配层改动。
- 将两处 dsh-llm-fallbacks 字面量（packages/dsh 开发依赖与 CLI 的 mstar.dshLlmFallbacks）从 0.9.2 升至 0.9.3。
