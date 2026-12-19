---
category: Changed
packages: root
---

- **Recommended `orche` entry** — README recommends driving non-trivial work through `orche`; feature/requirement prompts produce a read-only Wish Report first and stop for the Owner's decision, with no literal `wish` keyword required.
- **Semantic wish-first routing** — `orche` classifies requests semantically: feature/change/requirement/goal prompts run `wish` first and stop after the Wish Report; requests asking `orche` to implement or plan are refused to their owner route, while approval/acceptance requests are not refused.
- **Generalized `mstar-wish` description** — the method can trigger on feature/requirement/goal-analysis prompts globally, not only inside `orche`.
- **Routing-eval coverage** — skills-routing-eval cases cover the no-keyword wish-first path, coordination requests skipping wish, and preserved refusal semantics.

<!-- CN -->
- **推荐 `orche` 入口** —— README 推荐用 `orche` 驱动非平凡工作；功能/需求类提示先产出只读 Wish Report 并停下等待 Owner 决定，无需字面 `wish` 关键字。
- **语义化 wish 优先路由** —— `orche` 按语义分类请求：功能/变更/需求/目标类提示先执行 `wish` 并在 Wish Report 后停下；要求 `orche` 实现或规划的请求被拒绝并路由到相应归属；批准/验收类请求不拒绝。
- **泛化 `mstar-wish` 描述** —— 该方法可全局匹配功能/需求/目标分析类提示，不限于 `orche` 内。
- **路由评测覆盖** —— skills-routing-eval 用例覆盖无关键字 wish 优先路径、协调类请求跳过 wish，以及既有拒绝语义。
