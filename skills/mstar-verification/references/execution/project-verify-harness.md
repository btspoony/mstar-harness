# Project Verification Harness

Guidance for bootstrapping and maintaining a project-local app verification skill (`verify-<app>`) and user-POV feature map. Store the skill in the repository's project-local skills directory (never assume a single vendor-specific hidden path).

## Bootstrap (`verify-<app>`)

Interview the repository across five axes before writing any harness script or map:

| Axis | Question to answer from repo evidence |
|---|---|
| `Surface` | Which user-facing surface is verified (web UI, desktop app, CLI, TUI, API)? |
| `Run` | How does the app start from a clean checkout or empty data directory to a usable ready state? |
| `Drive` | Which stable handles drive real flows (ARIA/role locators, CLI flags, IPC commands, API calls)? |
| `Observe` | Where are action results, state transitions, and side effects read (UI, stdout, DB, logs, files)? |
| `Isolate` | Which ports, temp data directories, or env vars keep runs isolated from developer state? |

Author the project-local `verify-<app>` skill with six explicit sections:

1. **Launch**: start the app from an empty or seeded data directory until it reaches a usable ready state, reporting the bound port/PID/data dir.
2. **Doctor**: a read-only health check confirming prerequisites, process readiness, expected versions, and clean isolation before driving.
3. **Drive**: concrete instructions using stable handles to navigate and trigger each user journey.
4. **Evidence**: what to capture for every journey — the action performed, the resulting state, and relevant side effects (logs, DB rows, files, screenshots, or exit codes).
5. **Cleanup**: tear down only processes, sockets, and temp dirs created by this run while preserving captured evidence paths intact.
6. **Helpers**: documented executable helper commands or scripts with exact inputs, outputs, and failure modes.

Pair the harness with a user-POV `features/` map (one short doc per feature area):

- `Sub-features`: observable capabilities inside the area.
- `How to get to it`: exact navigation or command path from initial ready state.
- `Driving`: stable handles and inputs that exercise the main flow and one meaningful edge or failure state.
- `Gotchas`: known quirks, flaky timings, or missing seed preconditions. Record a missing seed precondition honestly in `Gotchas` and stop that journey rather than weakening the flow to make it pass.

Finish bootstrap with one mandatory end-to-end self-proof run: launch, run `Doctor`, drive at least one real journey, run `Cleanup`, and verify the captured evidence files still exist and remain readable afterward.

## Maintain (anti-rot loop)

Run a periodic maintenance pass whenever feature flows or harness scripts change:

1. **Read-only source wave**: inspect source files and tests in parallel per feature area to detect route, handle, flag, or precondition changes against `features/`.
2. **Single live driving pass**: execute the harness sequentially while holding three invariants: run `Doctor` before driving and after any surprise; verify evidence survives `Cleanup`; clean residue left by failed iterations before stopping.
3. **Three-way triage**: classify every mismatch as exactly one of:
   - `doc drift` — product works; update the `features/` map or `verify-<app>` text.
   - `harness gap` — product works; repair the harness helper/launch/selector and re-prove that journey end to end.
   - `product bug` — app behavior fails its contract; capture the repro evidence and report it without editing product code.
4. **Outcome**: close the pass with exactly one state: `clean` (no drift or gaps), `changed` (map or harness updated and re-proved), or `blocked` (missing prerequisite or unconfirmed product bug stopping a journey).

## Freshness and ability to fail

- **Freshness (`sync_commit`)**: record the exact Git commit SHA and list of covered files/symbols in the harness or feature map header. On later runs, check drift with `git diff <sync_commit>..HEAD -- <covered paths>` before trusting stale instructions.
- **Ability to fail**: before trusting a green generated check, assertion, or model, run it once against a deliberately broken scratch variant and confirm it fails for the expected reason. Discard the scratch variant after capturing the failure output.
- **Settling tests**: (a) does `git diff <sync_commit>..HEAD -- <covered paths>` return empty or triaged changes? (b) for producer/verification seats, did a broken scratch variant turn the check red (read-only reviewers inspect that recorded output)? (c) is captured evidence still readable after `Cleanup`?
