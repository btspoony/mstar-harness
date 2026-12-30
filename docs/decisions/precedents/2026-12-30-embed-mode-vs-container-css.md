---
status: active
principles: [P6]
subsystems: [design-system, cli]
reconsider_trigger: "Host embedding no longer changes CSP security headers or chrome semantics relative to standalone rendering."
source_type: owner-decision
---

# Embed Mode Flag vs. CSS Container Queries

`@container` and CSS media queries own **viewport layout responsiveness only** — they do **not** own host trust boundaries (such as `frame-ancestors` CSP headers) or distinct embedded chrome contracts.

When host identity changes security headers or chrome semantics, prefer an **explicit mode flag** (such as an embed mode option) rather than overloading responsive CSS queries or collapsing standalone and embedded contracts into a single implicit path.
