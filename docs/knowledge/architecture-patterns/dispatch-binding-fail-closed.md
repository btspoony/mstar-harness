---
module: "dispatch (engine + host adapters: opencode, dsh)"
date: 2026-08-21
last_updated: 2027-01-02
problem_type: architecture_pattern
category: architecture-patterns
severity: high
applies_when:
  - "a gate's input is host-provided and may be omitted (role binding, subagent type, tool context)"
  - "adding a host adapter that must propagate the calling agent identity to the engine dispatch gate"
  - "auditing a gate for silent fail-open on missing introspection data"
tags:
  - anti-recursion
  - dispatch-gate
  - fail-closed
  - host-binding
  - security
---

# Dispatch binding must fail closed, never skip

## Context

The anti-recursion red line (`mstar-dispatch-gates` § 承接方反递归红线) forbids a leaf executor from re-invoking its own role. The engine enforces it via `composeDispatchGate` → `antiRecursionPrecheck(subagentType, executeAs)`, which compares the **host-reported calling role** against the Assignment's `Execute as`.

Hosts report a binding through different fields, and the CURRENT contract distinguishes two kinds (issue #156): a **caller** binding names the DISPATCHING agent (`composeDispatchGate`'s `caller` + `callerRequired`), while a **spawn-target** field names the role being spawned (args.subagent, `entry.agent`, input.agent). dsh carries a caller binding (Config.dispatchBinding, `callerRequired: true`, derived by `dispatchCallerOf`), OpenCode v2 carries the host-reported event.agent (`packages/opencode-v2/src/gates/dispatch.ts`, `callerRequired: true`), and omp derives its caller from ctx.agent (`callerOf` in `packages/omp/src/hooks/pre/mstar-gates.ts`, `callerRequired: true`); only target-only hosts (e.g. Cursor) skip the leg because target == `execute_as` is the compliant pattern there, so comparing it would self-flag every correct dispatch. Any binding can be **absent**. HEAD (before `684266a`) treated an empty binding as "no self-recursion" and, worse, `composeDispatchGate` had an `if (agent !== "")` skip so the precheck never ran on an empty/omitted binding. Result: a dispatch with no role binding silently passed the anti-recursion gate — fail **open**.

## Guidance

**An empty/omitted host binding means "the host cannot introspect the calling agent" — there is no defensible pass default. Fail closed: emit a critical violation, never skip the precheck.**

Three coordinated rules:

1. **The precheck is the single decision point.** `antiRecursionPrecheck(binding, executeAs, opts?)` resolves `binding` via `resolveDispatchCaller` against `DISPATCH_MATRIX`: empty/whitespace binding → terminal critical `dispatch.anti-recursion.empty-binding`; unknown caller → non-terminal high `dispatch.caller.unknown`; known leaf/`drt` caller → terminal critical `dispatch.anti-recursion.zero-delegation` (even with empty `execute_as`); equal to `execute_as` → terminal `dispatch.anti-recursion.self-type`; disallowed target → terminal `dispatch.target.mgr-unauthorized` / `dispatch.target.invalid`; otherwise ok. Keep the flat `(subagentType: string, executeAs: string, opts?: { envIdentity?: string }) => GateResult` shape.
2. **The composer runs the precheck whenever a caller could exist, and fails closed when the host contract says it must.** `composeDispatchGate` gates the leg on `caller.trim() !== "" || opts.callerRequired === true`, so a *declared* caller binding that arrives empty is `empty-binding` rather than a clean pass. What must never come back is the old `if (agent !== "")` shape where an empty-but-declared binding silently skipped the leg.

```ts
// Before (fail open)
if (opts.agent !== "") {
  violations.push(...antiRecursionPrecheck(opts.agent, executeAs));
}
// empty/omitted agent → precheck skipped → clean pass

// After (fail closed on a declared-but-empty binding)
const caller = opts.caller ?? "";
if (caller.trim() !== "" || opts.callerRequired === true) {
  violations.push(...antiRecursionPrecheck(caller, parseAssignmentFields(text).executeAs ?? "").violations);
}
// callerRequired (dsh/omp/opencode-v2) + empty caller → terminal critical dispatch.anti-recursion.empty-binding
```

3. **omp enforces in-engine anti-recursion from ctx.agent; only target-only hosts lack the leg.** omp's blocking `task` gate (`packages/omp/src/hooks/pre/mstar-gates.ts`) resolves the caller from ctx.agent (`callerOf`): a `sub` agent uses its normalized name without inheriting `MSTAR_SESSION_IDENTITY` (blank, clone, root-alias or root-only names become `""`), a `main` agent resolves `ctx.agent.name` (default `"main"`) against `MSTAR_SESSION_IDENTITY` (`main` defaults to `MSTAR_SESSION_IDENTITY` or `pm`), and absent or unrecognized agent context yields `""`. On omp, dsh and OpenCode v2 the prompt-level NEVER red line is backed by this in-engine gate. Do not "fix" a target-only host (e.g. Cursor) by feeding its spawn-target field into `caller`: that self-flags every compliant dispatch (issue #156).

A **set** binding + **empty `Execute as`** stays `ok` on the anti-recursion leg **for a known non-leaf caller** — missing Execute-as is a field-presence problem (`validateAssignmentFields`), not a host-introspection failure. Leaf/`drt` callers are different: they refuse terminally with `dispatch.anti-recursion.zero-delegation` before shape validation, even when `Execute as` is empty.

## Why This Matters

Fail-open on a safety gate is silent: operators see a clean pass while the documented NEVER red line is bypassed. The `if (agent !== "")` skip *looks* like a harmless optimization (avoid comparing an empty string) but is exactly the fail-open hole. Every host adapter that HAS a caller binding must propagate it into the *same* compose path so the engine — not the adapter — decides; a target-only adapter omits `caller` rather than inventing one.

Consequence that is **intended, not a bug**: `dispatch.anti-recursion.empty-binding` is a **terminal** violation (`terminal: true`) that refuses **terminally before Assignment shape validation in every enforcement mode, including `soft` / warn-only**, on any dispatch prompt (unshaped prompts included when `callerRequired` is true). Known leaf/`drt` callers likewise refuse pre-shape with terminal `dispatch.anti-recursion.zero-delegation`, and other terminal matrix refusals (`dispatch.anti-recursion.self-type`, `dispatch.target.mgr-unauthorized`, `dispatch.target.invalid`) also block under `soft`. Only non-terminal violations such as `dispatch.caller.unknown` stay advisory under `soft` and deny under `hard`. On dsh, a session the gate cannot classify as root therefore refuses terminally on any dispatch prompt rather than merely warning — that is the contract working, and no enforcement mode lifts it. A ROOT session without an explicit `dispatchBinding` is not left empty: `dispatchCallerOf` reads `MSTAR_SESSION_IDENTITY` when it names a dispatch identity (`orche`/`mgr`/`pm`/`drt`/`pm+orche`), else falls back to the coordinator seat (`ROOT_SESSION_DISPATCH_BINDING`, `pm`), because a root session in this harness IS the coordinating agent.

## When to Apply

- A gate's decision input is **host-provided** and may be absent or empty.
- The "safe" reading of an absent input is ambiguous (cannot prove the invariant) rather than definitively "not applicable".
- Adding a host adapter: route the CALLER binding through `composeDispatchGate` / `antiRecursionPrecheck` and set `callerRequired`, never a local reimplementation with its own skip logic. A host whose only field is the spawn target omits `caller` deliberately (issue #156).

## Examples

### Engine (`packages/engine/src/domains/run/dispatch.ts`)

```ts
export function antiRecursionPrecheck(
  subagentType: string,
  executeAs: string,
  opts?: { envIdentity?: string },
): GateResult {
  const rawCaller = subagentType.trim();
  if (rawCaller === "") {
    return { ok: false, violations: [{
      ...violation("critical", "dispatch.anti-recursion.empty-binding", /* ... */),
      terminal: true, // blocks in every mode (hard AND soft), before shape validation
    }] };
  }
  const resolved = resolveDispatchCaller(rawCaller, opts && "envIdentity" in opts ? opts.envIdentity : process.env.MSTAR_SESSION_IDENTITY);
  if (!resolved.known) {
    return { ok: false, violations: [violation("high", "dispatch.caller.unknown", /* ... */)] }; // non-terminal: soft warns
  }
  if (resolved.isLeaf) {
    return { ok: false, violations: [{ ...violation("critical", "dispatch.anti-recursion.zero-delegation", /* ... */), terminal: true }] };
  }
  // resolved.identity === role → terminal dispatch.anti-recursion.self-type;
  // target outside DISPATCH_MATRIX.allowedTargets → terminal dispatch.target.*; empty role → ok.
  return { ok: true, violations: [] };
}
```

### dsh (`packages/dsh/src/gates/dispatch.ts`)

```ts
// dispatchCallerOf: a CHILD (or unreadable) session → '' (or 'mgr' for an
// authorized direct mgr child), whatever the config says; a ROOT session →
// explicit config.dispatchBinding, else MSTAR_SESSION_IDENTITY when a dispatch
// identity, else ROOT_SESSION_DISPATCH_BINDING ('pm').
...composeDispatchGate(header, { caller: dispatchCallerOf(config, callerAgent), callerRequired: true, writable }).violations
```

### OpenCode v2 (`packages/opencode-v2/src/gates/dispatch.ts`)

execute.before receives event.agent as the caller; `packages/engine/src/domains/run/dispatch.ts` passes `caller: typeof event.agent === "string" ? event.agent : ""` with `callerRequired: true` into `composeDispatchGate`, while input.agent stays the spawn TARGET. The field/branch gates and `applyEnforcement` still apply; the gate tests live in packages/opencode-v2/src/gates/dispatch-gate.test.ts.

## Related

- `docs/knowledge/architecture-patterns/dsh-workflow-gate-implementation.md` — per-edge fail-open/fail-closed discipline on dsh workflow gates (same theme, different surface: workflow-gate edges vs dispatch anti-recursion binding).
