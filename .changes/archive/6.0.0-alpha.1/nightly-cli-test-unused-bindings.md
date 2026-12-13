---
category: Removed
packages: cli
---

- Dropped unused imports, helper functions, result bindings and parameter names across the CLI test suite (registration, execution workflow/session, MCP transport/identity, worktree, issue cutover, dispatch and review routes). Calls with side effects are preserved; only dead bindings and signatures are removed.

<!-- CN -->
- 清理 CLI 测试套件中未使用的导入、辅助函数、结果绑定与参数名（注册、执行工作流/会话、MCP 传输/身份、worktree、issue cutover、dispatch 与 review 路由）。保留有副作用的调用，仅删除无用的绑定与签名。
