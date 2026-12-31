---
sync_commit: df2acb7716f286fb6ae131c306e695099d9d4c15
---

# mstar Verification Feature Map

| Feature | Covered paths | Journey scenario | Probe command |
| --- | --- | --- | --- |
| Built CLI, SQLite store, tamper-lock write-gate & journey evidence (`harness init`, `verify lock-tests/unlock-tests/journey/status`, `mstar-write-gate.mjs`) | `packages/engine/src/domains/run/`, `hooks/src/`, `packages/commands/src/families/validation.impl.ts` | `cli-store-tamper-lock` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 1"` |
| `mstar lint` ratchets (`test-hygiene`, `locked-paths`, `arch-boundary`) | `packages/commands/src/families/`, `packages/engine/src/domains/lint/` | `lint-ratchet-suite` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 2"` |
| `mstar view serve` loopback workbench HTTP shell & JSON API | `packages/commands/src/view/` | `view-serve-loopback` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 3"` |
