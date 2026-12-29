# Evidence selection

Choose the check that proves this change, not the whole tree. The diff decides what must be exercised and whether the result suffices to claim done.

## Selection rule

No universal local baseline. Name the smallest check whose failure means this change is wrong; broaden only for surfaces the diff reaches. Full suites stay CI's job unless the change spans the repo or diagnoses a reported failure.

A check that cannot fail for this regression is not evidence. Green from a path that never exercises the change proves nothing.

## Change type to smallest sufficient evidence

| Change type | Smallest sufficient evidence | Trap |
|---|---|---|
| Executable behavior | pre-written black-box `contract-integration` or local `hermetic-e2e` (ephemeral port, temp state, seed fixtures) + static checks; zero-mock pure-core `invariant-unit` exception only | white-box mock-heavy mirror, or unchecked filter count |
| Host/state → visible output | ≥1 real black-box contract exercising actual entry wiring + real store/state flow → observable rendered/projected UI/CLI/transcript output across (a) multi-event sequences, (b) negative no-op controls, (c) persistence/restore positive & negative controls | deleting entry wiring leaves tests green; single-event happy-path; single-call-site wrapper module/bag or test-only production overrides |
| Bug | reported reproduction failing before, passing after | nearby green test missing the repro |
| Package/script/manifest/build | rebuild artifact and run owning smoke on built output | source checks when generated outputs are stale/partial |
| Public export/build config | rebuild + freshness/hygiene check for committed artifacts inlining it | reusing output from an earlier build |
| Model/CLI/UI/terminal text | owning snapshot/scenario asserting parsed fields, refusal code, exit status or rendered state | source-shape assertion or whole-file literal text compare |
| Docs/agent instructions | scoped static check (presence/absence, line budget, skill lint) with before/after counts | manufacturing tests; claiming static lint proves runtime compliance |
| Perf/measurement | before/after numbers on same machine, dataset, command (`mstar-perf/references/benchmark-checklist.md`) | after-only or mismatched conditions |
| Test/fixture/helper | consuming tests + reliability review when owning a resource | green consumer assumed to prove fixture isolation |

## Focus and coverage are separate decisions

A test filter selects tests; coverage scope selects source those tests must prove. Name both when coverage is evidence; never lower thresholds or hide reachable files.

## Scope discipline

Verify the owning surface, map change to code owner, state mapping; run adjacent suites only when shared contracts change. Regenerate and check committed artifacts inlining changed code as part of this change. Batch local fixes before validating once so results attribute cleanly.

## Single-owner layer & anti-accretion

One test per owning layer (`engine`, `commands`, `cli`, `hosts` — `references/direct/test-rebalance.md`). Avoid duplicate cross-layer copies, twin files (`*-family.test.*`), and `>1500`-line pileups (triggers `.mstarc [testing]` `twin_file`, `bloated_file_growth`, `accretion_ratio`).

## Where the rest is owned

- Concurrency, process, port, clock, temp root, global state, teardown → `references/test-reliability.md`.
