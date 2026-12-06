---
category: Changed
packages: root
---

- `visual-e2e` now routes each scenario by evidence kind: `ego-browser` owns authorized interaction and stills, an independent Playwright Chromium context records a flow clip, and Recordly stays an optional GUI-only recorder/editor with no official CLI or agent skill. The verified `ego-browser` runtime has no stable continuous-recording API, so it is never attached to Playwright over CDP and never presented as a video recorder.
- Each run probes its helper's actual capability and records the tool and version behind every artifact; an incapable or missing helper is repaired or the scenario is `Blocked`, never downgraded to `unit-lint` and never replaced by a screenshot where a flow video was declared.

<!-- CN -->
- `visual-e2e` 现按证据类型分派场景：`ego-browser` 负责授权交互与截图，独立 Playwright Chromium 上下文录制流程视频，Recordly 仅为可选的 GUI 录制/编辑工具（无官方 CLI，也无官方 agent skill）。已核实的 `ego-browser` 运行时没有稳定的连续录制 API，因此绝不经 CDP 挂接 Playwright，也绝不当作录屏工具描述。
- 每次运行先探测所选 helper 的真实能力，并记录每件产物背后的工具与版本；helper 能力不足或缺失时修复该 helper，或把该场景记为 `Blocked`——不降级为 `unit-lint`，也不以截图冒充已声明的流程视频。
