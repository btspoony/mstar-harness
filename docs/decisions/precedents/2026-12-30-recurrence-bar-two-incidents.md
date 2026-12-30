---
status: active
principles: [P3]
subsystems: [ci-release, engine]
reconsider_trigger: "A second independent occurrence of the same cross-package drift happens, or an unattended upgrade/release path can hit the mismatch silently."
source_type: owner-decision
---

# Recurrence Bar: Two Incidents Before Permanent Drift Machinery

A single historical incident is **not** a recurring failure class. When a trivial cross-package boundary cannot be unified directly at runtime (for example, bundled artifacts that cannot read sibling manifests), wait for a **second occurrence (`>= 2`)** or an **unattended upgrade path** before adding permanent CI script checks or codegen/sync machinery.

Until that bar is met, document the boundary clearly and verify it where real consumers run.
