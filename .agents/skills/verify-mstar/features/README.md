---
sync_commit: 7fe8a4432b059cd6a6aa1b7174586b8179143ba0
---

# mstar Verification Feature Map

| Feature | Covered paths | Journey scenario | Probe command |
| --- | --- | --- | --- |
| Built CLI, tamper-lock write-gate & journey evidence (`harness init`, `verify lock-tests/unlock-tests/journey/status`, `mstar-write-gate.mjs`) | `packages/cli/test/verify-mstar-hermetic.test.ts`, `hooks/mstar-write-gate.mjs`, `hooks/src/mstar-write-gate.ts`, `hooks/src/_shared.ts`, `packages/commands/src/families/local.ts`, `packages/commands/src/families/verify.ts`, `packages/engine/src/application/scaffold.ts`, `packages/engine/src/domains/run/verification.ts`, `packages/engine/src/domains/run/verification-scorecard.ts`, `packages/engine/src/domains/run/verification-lock.ts`, `packages/engine/src/domains/run/verification-journey.ts`, `packages/engine/src/domains/run/verification-shared.ts`, `packages/engine/src/domains/run/verification-probe.ts` | `cli-store-tamper-lock` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 1"` |
| `mstar lint` ratchets (`test-hygiene`, `locked-paths`, `arch-boundary`) | `packages/cli/test/verify-mstar-hermetic.test.ts`, `packages/commands/src/families/validation.ts`, `packages/engine/src/domains/lint/test-hygiene.ts`, `packages/engine/src/domains/lint/locked-paths-diff.ts`, `packages/engine/src/domains/lint/arch-boundary.ts` | `lint-ratchet-suite` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 2"` |
| `mstar view serve` loopback workbench HTTP shell & JSON API | `packages/cli/test/verify-mstar-hermetic.test.ts`, `packages/commands/src/families/view.ts`, `packages/commands/src/view/server.ts`, `packages/commands/src/view/security.ts`, `packages/commands/src/view/decisions.ts`, `packages/commands/src/view/network.ts`, `packages/cli/web-view`, `design-system/tokens.css`, `packages/engine/src/domains/view/packets.ts`, `packages/engine/src/domains/view/decisions.ts` | `view-serve-loopback` | `bun test packages/cli/test/verify-mstar-hermetic.test.ts -t "Journey 3"` |
