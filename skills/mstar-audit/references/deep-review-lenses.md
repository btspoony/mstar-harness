# Deep Review Lenses

Read this reference when a deep PR review needs structured lenses. Lenses are checks performed by the single assigned reviewer, never subagents or extra dispatch. Answer them with diff/read/grep; do not run tests, builds, or lints for a lens. Lenses never expand the assigned review scope.

## Trigger and selection

Activate relevant lenses when at least two signals hold: at least 200 changed lines or 8 files; sensitive paths (auth, payment, security, permission, migration, schema); an unfamiliar domain; data-structure changes; declared high risk; or coupling across three or more modules. Record the trigger briefly in review notes. Targeted re-review stays limited to its cited findings and fix sites; hotfixes and context constraints may use only the default lenses and must disclose the reduction.

Select only lenses relevant to the observed signals:

| Signal | Additional lenses |
| --- | --- |
| Sensitive paths | Auth, Data Migration, Input Validation |
| New domain | Standards, Testing |
| Data-structure change | Data Migration |
| Declared high risk | Only lenses related to the named risk |

Default coverage is Modularity, Depth, Contract, Spec-Fidelity, Security, Correctness, Bounds, Real-Entry-Path, Performance, Reliability, Enforcement-Path, and Ownership/Derived-State. Tiny mechanical changes may use general review alone. Do not activate every lens mechanically.

## Lens catalog

- **Modularity** — sensible dependency direction, correct layer, one clear public responsibility, no cycles or hidden coupling.
- **Depth** — apply `deep-module-vocabulary.md`; label recommendations Strong, Worth exploring, or Speculative. Speculative never blocks.
- **Spec-Fidelity** — every affected acceptance criterion has a named evidence site; no unauthorized behavior; implemented behavior matches the criterion; claimed checks can support it. Sign-off remains with the acceptance owner.
- **Contract** — no undeclared breaking API change; naming, parameters, return types, docs, config, defaults, errors, wire fields, and events agree. If this diff relaxes a gate, budget, or lint exemption, identify what pays for it.
- **Security** — authentication, authorization, sessions, tokens, permissions, input boundaries, sensitive-data handling, and every access-control call path.
- **Correctness** — recoverable errors, boundaries, consistent transitions, declared return values and side effects.
- **Performance** — no N+1, unbounded loops, unjustified index/write regression, or missing pagination/streaming for large data.
- **Reliability** — resources released on failure, timeouts/retries where needed, correct invalidation, no unbounded retained state.
- **Auth** — middleware covers new endpoints, authorization precedes mutation, session lifetime is correct, privilege elevation is confirmed.
- **Input Validation** — external input has type/range/format checks; no traversal, injection, or XSS; uploads are bounded; errors do not expose internals.
- **Data Migration** — correct rollback, non-blocking large-table strategy, consistency, and safe concurrent writes.
- **Error Handling** — clear error classes, safe user messages, rollback/compensation on partial failure, no silent failure.
- **Standards** — repository conventions, no conflicting duplicate, justified dependency, maintained `AGENTS.md` contract.
- **Testing** — critical, boundary, and failure paths covered; assertions fail on the target regression; external state/logs/events/disposal are observed rather than implementation echoes or agent claims.
- **Lifecycle & Concurrency** — no observable partial publication, cancellation/timeout propagation, explicit ownership across awaits/reentry, complete detach and quiescent disposal.
- **Ownership / Derived-State** — borrowed values do not outlive owners; caches/views/replay trace to a documented success point and authoritative source; invalidation is synchronized.
- **Bounds** — limits cover the complete emitted artifact, empty/minimum/exact/oversized cases are considered, and multibyte text is measured in bytes.
- **Enforcement-Path** — every deny/veto reaches an executed refusal; direct/wrapper/facade/schema-less/listener paths share validation; observers cannot bypass the main path.
- **Real-Entry-Path** — tests exercise shipped entry points and real registration/startup order, not hand-mounted equivalents.
- **Overdesign Judge** — required for engine/store/workflow or CLI/command changes under the declared operating-model premise; load `overdesign-judge.md`. It does not add scope or an approval gate.

## Reporting

Each accepted lens finding carries its lens name, a diff/read/grep anchor, and expected versus observed behavior. Use the active report format and merge classes; do not add a lens-count section or list lenses with no findings.
