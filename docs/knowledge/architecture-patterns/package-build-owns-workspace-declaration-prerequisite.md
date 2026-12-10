---
module: packages/cli build chain and cross-package engine declarations
date: 2026-12-10
problem_type: architecture_pattern
category: architecture-patterns
severity: medium
applies_when:
  - A package build step type-checks or bundles code that imports another workspace package
  - Adding or reordering a step in a package build script
  - Diagnosing TS2305 "has no exported member" errors in a workspace consumer
tags:
  - build-order
  - workspace-declarations
  - stale-dist
  - ts2305
  - monorepo
---

# A build step that consumes workspace declarations must build its producer

## Context

`packages/commands` type-checks its sources with `tsc`, and its imports of `@mstar-harness/engine` resolve through the workspace link to `packages/engine`'s published entry points — that is, to the **ignored** `packages/engine/dist` declarations, not to `packages/engine/src`.

Before this pattern was applied, `packages/cli` ran the commands build as its first build step and never built the engine itself. So a checkout with current sources but an older `packages/engine/dist` failed inside `packages/cli`'s build with errors in files the CLI build does not own:

```text
src/families/coordination-checks.impl.ts(3,10): error TS2305: Module '"@mstar-harness/engine/lint"' has no exported member 'lintIterationCompass'.
src/families/validation.impl.ts(7,394): error TS2305: Module '"@mstar-harness/engine/lint"' has no exported member 'lintIterationCompass'.
```

Because `dist` is git-ignored, no checkout is guaranteed to hold a fresh one, and nothing in the failure named the engine build as the missing prerequisite. The recoverable-by-hand step — rebuild the engine, then retry — was invisible from the output.

## Guidance

- **The consuming package's build owns its declaration prerequisite.** Put the producer build inside the build chain that consumes it, ahead of the consuming step, using the repository's existing `bun run --cwd` form:

  ```json
  "build": "bun run --cwd ../engine build && bun run --cwd ../commands build && rm -rf dist && bun build src/index.ts --target node --outfile dist/mstar-harness.js"
  ```

- **A duplicate build in the aggregate root chain is cheaper than an ambiguous failure.** The root `build` already runs `engine:build`; the package owning the same prerequisite repeats it. Accept the repetition rather than teaching every caller the hidden order.
- **Do not express the prerequisite as a test-only step.** A `test` script that builds the engine proves nothing about `build`; the ordering has to live where the consumer runs.

## Why This Matters

- The failure is misattributed: the reported files belong to a package that is correct, and its imports are correct. The stale artifact is outside the failing package, so the error message points away from the cause.
- `dist` is ignored, so the staleness is invisible to `git status` and survives a clean tree, a fresh branch, and a worktree that has never built.
- Time lost is diagnostic, not mechanical: the fix is one command nobody knew was missing.

## When to Apply

- A build step runs a type-checker or bundler against another workspace package's published entry points.
- A package build is composed from sibling package builds and its success depends on their build outputs.
- A consumer reports "missing export" or "cannot find module" for a dependency that exists in source.

## Examples

### Before

```json
"build": "bun run --cwd ../commands build && rm -rf dist && bun build src/index.ts ..."
```

A stale `packages/engine/dist` fails the commands step with TS2305, and the CLI build reports it as its own failure.

### After

```json
"build": "bun run --cwd ../engine build && bun run --cwd ../commands build && rm -rf dist && bun build src/index.ts ..."
```

The engine declarations are regenerated from current source before anything reads them; the same command then succeeds twice in a row, and a suite must still not run beside a concurrent engine build, because that build starts with `rm -rf dist`.
