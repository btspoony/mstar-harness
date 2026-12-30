---
sync_commit: 4aaff66b48fcf31c4cc02693b8ce27991b727c1c
---

# mstar Verification Feature Map

| Feature | Covered paths | Journey scenario | Probe command |
| --- | --- | --- | --- |
| Built CLI, run ledger, tamper-lock write-gate & journey evidence (`mstar run`, `mstar verify`, `mstar store upgrade`) | `packages/engine/src/domains/run/`, `hooks/src/` | `cli-store-tamper-lock` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 1"` |
| `mstar lint` ratchets (`test-hygiene`, `locked-paths`, `arch-boundary`) | `packages/commands/src/families/`, `packages/engine/src/domains/lint/` | `lint-ratchet-suite` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 2"` |
| `mstar view serve` loopback workbench HTTP shell & JSON API | `packages/commands/src/view/` | `view-serve-loopback` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 3"` |
