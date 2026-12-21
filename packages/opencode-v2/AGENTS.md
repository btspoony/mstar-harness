# Morning Star - Global Entry

## Morning Star Harness Core

`mstar-harness-core` is the single source of truth for lifecycle gates, routing, authorization, host entry behavior, skill loading order, and execution invariants across all `mstar-*` skills.

Read `mstar-harness-core` (and relevant files in its `references/` directory) before lifecycle, routing, authorization, or non-trivial delivery tasks. Standalone Layer 3 pure domain methods (skills declaring `Lifecycle-independent (Layer 3 pure domain method)`) load on demand without requiring `mstar-harness-core` first; consult `mstar-harness-core` only if a lifecycle or authorization conflict arises.
