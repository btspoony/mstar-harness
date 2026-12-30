---
status: active
principles: [P4]
subsystems: [testing-calibration, design-system]
reconsider_trigger: "Font rendering and rasterization become deterministic across all CI and developer platforms, or a secondary visual metric is proven to predict real defects with near-zero false positives."
source_type: owner-decision
---

# Hybrid Structural vs. Render-Jitter Gate

For hybrid visual or runtime gates, **hard-fail unambiguous structural invariants** (such as missing regions, broken DOM/ARIA contracts, layout overflow, or explicit runtime errors) while keeping **font- or render-jitter-prone secondary deltas advisory** (warning/report-only rather than blocking CI).

Avoid turning pixel-level or platform-jitter-sensitive comparisons into hard merge blockers.
