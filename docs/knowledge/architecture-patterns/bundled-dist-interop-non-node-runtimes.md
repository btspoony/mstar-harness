---
module: packages/engine dist build (published bundle)
date: 2026-10-16
problem_type: architecture_pattern
category: architecture-patterns
severity: high
applies_when:
  - "A bundled dist must load where import.meta.url is undefined (workerd/edge, or a browser-platform bundler that strips import.meta)"
  - "Choosing the build guard for a published artifact whose failure mode is 'does not start', not 'returns wrong data'"
  - "One package exposes multiple subpath bundles that must share singleton state"
last_updated: 2026-12-07
plan_id: <plan-id>
tags:
  - engine
  - bundler
  - cjs-interop
  - workerd
  - build-guard
  - dist
  - code-splitting
  - singleton-identity
---

# A bundled dist for Node still has to start on non-Node runtimes (bun CJS interop)


## Problem

@mstar-harness/engine@4.0.0's published dist/engine.js was built with bun build src/index.ts --target node. It contained the module-scope preamble

```js
var __require = /* @__PURE__ */ createRequire(import.meta.url);
```

plus `__commonJS(…)` wrappers whose bodies called `__require("tty")` / `__require("util")` **while the module graph initialized**. A Cloudflare Worker that imported the engine root barrel died during startup (`createRequire` received `undefined`), so every deploy of that consumer was blocked — not one code path, but the whole Worker. `3.11.2` was clean because it had no CommonJS node in its graph.

Two independent causes, either one sufficient:

1. **Any CommonJS package left in the bundle.** The engine's only CJS node was `debug@4.4.3`, reached transitively (`mdast-util-from-markdown` / `micromark-extension-gfm` → `micromark@4.0.2` → `debug`), arriving through micromark's `development` export condition. `--external debug` and `NODE_ENV=production` remove the wrappers but **still emit the preamble**; bun 1.4.0 ignores `--conditions`.
2. **A literal `import("node:sqlite")` in our own ESM source.** Bundling a literal dynamic import of a `node:` builtin emits the same banner. Four acquisition sites in the pre-v7 store modules — now-deleted historical files store-db.ts, store-activation.ts and execution-recovery.ts (two call sites in the last) — were affected; ablation showed each conversion was load-bearing.

## Decision (pattern)

- Remove every CommonJS node from the graph instead of guarding the preamble: bun 1.4.0's Bun.build has **no `alias` option**, so an `onResolve` plugin redirects the CJS package to an engine-owned ESM stand-in (the engine once shipped such a stand-in for `debug`; it was retired when the engine stopped depending on `mdast-util-from-markdown` / `micromark-extension-gfm`, leaving no CommonJS node in the graph). The stand-in is inert (`enabled: false`) and implements only the member surface its consumer touches — not a reimplementation of the dependency.
- Acquire Node-only drivers through a **function-scoped** `createRequire(import.meta.url)("node:sqlite")`, never a module-scope binding and never a literal dynamic import of the builtin. The lazy contract is observable: instrumenting Module._load during import(dist/engine.js) shows `node:sqlite` is not loaded at import.
- Guard the **property**, not the call shape: after writing each artifact, the build copies it with every `import.meta.url` forced to `undefined` and `import()`s it. A throw is a violation; a missing artifact or an unrunnable probe is a failure, never a skip. That is what a non-Node bundler does to import.meta, and `createRequire(undefined)` throws identically under Node and Bun.
- A text rule ("`createRequire(import.meta.url)` that is not immediately invoked") is **insufficient and measured false-positive**: bun hoists a module-scope binding into an indented `__esm(…)` init body (so a column-0 scan misses it), while a legitimate function-scoped bind-first form matches it. Property check, not regex.

### Multiple subpaths must share one runtime graph

When one package exposes independent subpath bundles, build every entry in **one** `Bun.build({ splitting: true })` pass with a shared chunks/ output. Separate builds can each embed their own `AsyncLocalStorage`, store singleton, or error constructor; imports then typecheck and load, but transaction context and `instanceof` checks diverge at runtime. The invariant is observable: import two subpaths in one fresh process and assert they share the same `UnitOfWork` / `AsyncLocalStorage` identity and error constructors.

The non-Node probe must cover the **whole emitted tree**, not only entry files. Shared chunks can contain the CommonJS preamble or `import.meta.url` access even when every entry looks clean, so scan and import entries plus `chunks/*.js` with `import.meta.url` rewritten to `undefined`. A subpath isolation test should also trace a fresh subprocess and reject initialization of unrelated domains; a green root-barrel import does not prove lazy domain boundaries.

### Single-file CLI isolation needs implementation-owner evidence

A CLI bundled into one file hides domain module paths, and shared chunks can initialize a domain implementation without evaluating that domain's public index.js facade. Marking only facade files therefore under-reports initialization. Instrument emitted modules by the domain-owned declarations they contain, and pair the negative `issue list` trace with a positive control that reaches a forbidden domain indirectly through the full application entry. Keep the probe on the published Node runtime, with a test-owned temporary home for any collaboration database. Discovery and MCP may still load the complete canonical catalogue; the isolation claim belongs to the specific invoked command path that was measured.

## Where this bites again

- Any host/plugin bundle that must load where `import.meta.url` is undefined (workerd, some edge runtimes, import.meta stripped by a browser-platform bundler). Node-only bundles (the CLI, host plugins running under Node) do not fail at startup, but the same banner still means a builtin `require` at init.
- `wrangler deploy --dry-run` does **not** reproduce this class: it skips module evaluation. A dry run is not a gate for "does it start".
- Verification is artifact-level: counts plus the probe run inside the engine build, which CI executes (`bun run engine:build`) before the engine tests. Real Workers startup stays externally verified by the consumer's `wrangler dev`; a checkout without `workerd` cannot close that gap and must record it unverified rather than claiming it.

## Process lessons

- An issue report that fixes only the first throw can leave the same defect one frame later: the reporter's shim experiment moved the failure to the call site, and our own second site (store-db.ts) would have thrown next after a `debug`-only fix. Treat "no init-time require **at all**" as the target, and ablate each candidate change to see whether it is load-bearing.
- Measured candidate tables beat prose: `--external debug` / `NODE_ENV=production` looked like fixes and left the banner; a shared table (candidate × `__require(` × `__commonJS(` × init-time `createRequire`) settled it and is what a read-only QC seat could review without re-running anything.
