# mstar-harness CLI Package Guide

This `packages/cli` directory hosts the standalone `@mstar-harness/cli` package (binary: `mstar-harness`).

## Scope

- Implement CLI-only behavior for installer/setup workflows and the stdio MCP server subcommand.
- Keep this package focused on the `mstar-harness` CLI binary and its installer/setup and stdio MCP surfaces; the OpenCode plugin runtime entry lives in `packages/opencode-v2/`.
- Keep MCP startup as a CLI process surface; do not add host-native MCP bridges or per-host server bundles.

## Tech Stack

- Use Bun as the default development/runtime toolchain for this package.
- CLI source lives in `src/`.
- Built artifact for distribution is `dist/mstar-harness.js`.

## Commands

- `bun run dev` -> run CLI from source.
- `bun run build` -> build `packages/engine` declarations, then `packages/commands`, then bundle the distributable CLI entry. The engine step is part of this command: the engine build deletes and rebuilds the engine's declaration output, and the commands build type-checks against those declarations, so a stale ignored engine build otherwise fails there as missing-export errors.
- `bun run check` -> quick help command smoke check.

## Tests

- `bun run test` -> the package test flow: this package's build (which rebuilds the engine), then `bun test`. Prefer it whenever anything under `packages/engine/src` changed.
- Never run a suite beside a concurrent engine build: `bun run --cwd ../engine build` from this package directory, or the standalone CLI build (`bun run build` here / `bun run cli:build` from the repo root, which runs `engine:build` first). The suites resolve `@mstar-harness/engine` through the engine package's built output (spawned CLI subprocesses included), while that build starts by removing it: a build overlapping a run can remove the module the run is loading, and the run dies with `Cannot find module '@mstar-harness/engine'` instead of reporting a test result.

## Command contract (hard requirement)

The CLI is the agent-facing contract; agents drive it from `--help` alone. Treat every point below as a **hard requirement** for any command addition or change, not a style preference:

- **Self-describing payloads.** Every payload-taking command, regardless of whether it accepts a path through `--file`, another option, or a positional argument, must let a caller construct the payload from the CLI alone: list the required and optional fields with their types in `--help`, or expose a machine-readable schema/example for that payload type. Naming only a TypeScript type (`Absolute CaptureInput JSON path`) is **not** sufficient.
- **Aggregated validation.** A refusal must report **every** missing or invalid field in one response. Failing one field per attempt is a defect: it turns a routine call into a guessing loop.
- **Help/implementation parity.** Every documented option must match what the implementation accepts, and every required option must be documented. Review a command's help text and its parser together, in the same change.
- **Regression coverage.** Add or update a check that fails when a payload-taking command stops being self-describing, or when validation stops aggregating.

Background: P0 issue `I-000198` (GitHub #284). An agent capturing three findings could not build a valid payload from the CLI and needed **six** refused invocations for one capture, learning exactly one required field per attempt.

## Safety

- Do not modify user secrets or credential files.
- For config writes, only touch the target-specific install/config file chosen by user input
  (`opencode.json`, Cursor plugin paths, Codex marketplace configuration in `~/.codex/config.toml`, or Kimi plugin install notes), or the selected `dsh`, `omp`, `zcode`, and `agy` installer targets.
- **Cursor plugin paths must be real git checkouts** — not symlinks. Cursor does not load symlinked plugin roots; see `INSTALL.md` § Install path layout.
