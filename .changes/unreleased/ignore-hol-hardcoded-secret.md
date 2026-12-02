---
category: Changed
packages: root
---

- Baseline-suppressed the HOL scanner rule **`HARDCODED_SECRET`**: every current match is a test assertion (a CLI flag token and a workflow lifecycle token), not a credential. The rule still executes; its findings are filtered via `.plugin-scanner-baseline.txt`, and the plugin-scanner workflow now honors `.plugin-scanner.toml` (`trust_repository_policy: true`).

<!-- CN -->
- 通过基线**抑制** HOL 扫描规则 **`HARDCODED_SECRET`**：当前所有命中都是测试断言（CLI 参数 token 与工作流生命周期 token），并非凭据。该规则仍会执行，仅通过 `.plugin-scanner-baseline.txt` 过滤其命中；plugin-scanner 工作流现会读取 `.plugin-scanner.toml`（`trust_repository_policy: true`）。
