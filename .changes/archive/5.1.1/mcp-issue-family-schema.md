---
category: Fixed
packages: commands, cli
---

- **Issue family MCP schema**: folded `mstar_issue` now withholds `disposition` and `payload` when sibling actions disagree, instead of advertising values a selected action refuses. Runtime admission still returns the existing domain-coded refusals.

<!-- CN -->
- **Issue family MCP schema**：折叠后的 `mstar_issue` 在兄弟 action 契约不一致时不再发布 `disposition` 与 `payload`，避免向调用方宣传所选 action 会拒绝的值；运行时准入仍返回既有领域错误码。
