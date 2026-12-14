---
category: Removed
packages: root
---

- Removed the dead bindings `--noUnusedLocals --noUnusedParameters` still reports in the `packages/ui` test tree: the never-read `iteration` fixture helpers (and their `IterationDTO` imports) in `src/screens/landing.test.tsx` and `src/view-model/screens.test.ts`, and the unused per-component loop variable in `primitives.test.tsx`'s viewport-scheme rule, which now asserts once against the single generated component sheet. No production code, public exports or covered behavior change.

<!-- CN -->
- 删除 `packages/ui` 测试树中 `--noUnusedLocals --noUnusedParameters` 仍报告的死绑定：`src/screens/landing.test.tsx` 与 `src/view-model/screens.test.ts` 中从未读取的 `iteration` fixture 辅助函数（连同其 `IterationDTO` 导入），以及 `primitives.test.tsx` 视口配色规则中未使用的逐组件循环变量——该规则现在对唯一一张生成的组件样式表断言一次。未改任何生产代码、公开导出或原有覆盖行为。
