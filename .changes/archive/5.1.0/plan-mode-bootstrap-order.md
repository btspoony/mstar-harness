---
category: Changed
packages: root
---

- **Plan-mode bootstrap writes the plan document before registration.** `mirror-plan` precedes `spec-register`, because `mstar workflow register` reads that document.

<!-- CN -->
- **Plan mode 引导先写 plan 文档再登记。** `mirror-plan` 位于 `spec-register` 之前，因为 `mstar workflow register` 会读取该文档。
