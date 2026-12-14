# ADR: Managed execution requires an engine; the engine-absent skill and fallback corpus is retired

Status: implemented — every managed route reads a reachable engine, so the engine-absent archive skill, its conditional-load exemption and the conversation-tracking fallback are retired while persisted-data migration stays reachable; the matching engine export and lint-rule removal lands in the immediately following 6.0.0 layer of the same cutover, not in this one
Date: 2026-12-14
Supersedes: item 7 of [the 2026-11-10 skill-corpus optimization errata](../process/2026-11-10-skill-corpus-optimization-errata.md) (items 1–6 stand; that record keeps its place in history)
Scope: shipped skill corpus, callout contract, active docs, evaluation policy and the 6.0.0 engine export surface — no change to persisted-data migration

## Problem

The 2026-11-10 errata made `mstar-engine-legacy` the permanent engine-absent boundary: an archive skill loaded only when a host has no engine, holding the full contract prose that thinning moved out of runtime skills. That decision assumed an engine-free host could still execute a lifecycle by reading an archive: state advanced by conversation tracking, paths resolved by hand from `.mstarc`, and every check advisory.

The repository no longer has that mode. `store.db` is the execution authority, `mstar status validate` reads it instead of a file route, coordination writes go through the engine's transaction and token CAS, and the host hooks import the engine to gate writes. On a host with no reachable engine, a lifecycle cannot start, a gate cannot pass and a check cannot run: there is no managed path at all, and the host is left with install/bootstrap guidance because no check can run to raise a refusal. A reachable engine on a control root with no ACTIVE store is a different absence, and that one is refused `store.not-initialized`. The host hook's degraded-authority line reports the engine-unavailable case on its own.

Keeping the archive therefore taught a route nobody can execute or verify. Three concrete costs followed. An agent short on context could read "engine-absent fallback" as permission to run plan-less and report a managed lifecycle it never had. The core skill carried a conditional-load exemption for an exact skill name, so the corpus described two execution modes while only one existed. And the evaluation policy preserved that fallback as a protected decision, so the ablation inventory, the closure gate and a routing fixture each asserted an engine-absent route as correct behavior — a second authority over the same question the docs were answering differently.

The retirement is a policy decision, not an ablation outcome: the errata kept the archive under a maintenance policy, and this record replaces that policy item. It is required now because the surrounding product has already moved, and a stale permission is more dangerous than a stale description: the text is the only thing an agent on an engine-less host can still read.

## Decision

1. **Managed execution requires a reachable engine.** Availability means the built CLI on `PATH` or the engine import inside a host hook. The one owning statement is `mstar-use-cli/references/checks-and-lints.md` § Engine check callouts: an engine is required for managed execution, the owning skill's text stays authoritative about a rule, and no skill text offers an engine-free execution route.
2. **The archive skill is deleted, not demoted.** `skills/mstar-engine-legacy/SKILL.md` is gone; `mstar-harness-core` no longer carries its exact-name load exemption, conditional-load clause or topic index row, and `mstar-conventions` no longer documents manual `.mstarc` path resolution. A workspace with no reachable engine has no managed path and is answered by install/bootstrap guidance, not by a skill; a reachable engine with no ACTIVE store is answered by the `store.not-initialized` refusal and its bootstrap recovery.
3. **Refusal plus recovery replaces the fallback.** An empty workspace runs `mstar harness init` then `mstar store init`; a workspace whose only historical inputs are execution-era retires them with `mstar store init --discard-legacy`; a workspace holding a project register or an `iterations/` index first runs the reviewed register migration (`store migrate --out`, review, `--apply`, `store activate`) and only then retires the remainder. The bootstrap section of `docs/runtime-reference.md` and the `store.not-initialized` paragraph of the callout section state the same ladder.
4. **Evaluation policy follows the same authority.** The two ablation rows that preserved the fallback (`core.engine-legacy-conditional`, `coding.engine-check-fallback`) keep their row identity, provenance and case anchors as freeze history, and record that the engine-absent wording was retired under this record with reintroduction guarded; the closure gate asserts that retirement instead of asserting the old `keep`. User-policy rows and the freeze's observed outcomes are untouched. The routing fixture that asked whether the archive loads on an engine-present host no longer asserts an engine-absent load at all.
5. **6.0.0 removes the exports with the rule, in the next layer.** This release is a major one for the engine surface, and the removal is scoped to the immediately following layer of the same 6.0.0 cutover: there, `LEGACY_ARCHIVE_SKILL`, `mergeLegacyArchiveReferences` and `collectLegacyArchiveReferenceTexts` leave `@mstar-harness/engine/lint`, the exact-name exemption they fed leaves the load-order lint, the archive lint rule retires, and the three in-repo callers migrate so no caller can keep reading a deleted skill. This layer deletes the skill and leaves the exports in place with their callers; until the next layer lands, the exemption is inert because no such skill directory exists.
6. **Persisted-data migration is preserved.** `mstar store init --discard-legacy`, the register migration (`store migrate|activate|retire`), the collaboration lane's `store upgrade`, [`docs/migration-5.0.md`](../../../migration-5.0.md) and the published bridge releases stay exactly as they are: a pre-6.0 project with file-era or combined-store inputs still has a reviewed, evidence-preserving path to an active store.
7. **Historical records are not rewritten.** The 2026-11-10 errata record, `docs/adr/archived/**`, `CHANGELOG.md`, `CHANGELOG_CN.md` and `.changes/archive/**` keep their bytes. This record, a superseded pointer on the skill-thinning convention, the paired public docs, the evaluation policy and the unreleased release fragment are the only surfaces that change.
8. **No measured saving is claimed.** Retiring the archive removes a route, not a measured number of tokens; no efficacy or token-saving measurement supports this record and none is stated.

## Alternatives considered

**Keep the archive as an inbound-only boundary (the 2026-11-10 item 7 policy).** The cheapest option, and it stayed correct for as long as an engine-free lifecycle genuinely worked. It loses now because the archive describes state advanced by conversation tracking, a file route no verb reads, and advisory-only checks — none of which any shipped surface implements. A reader cannot tell the archive is unexecutable, so the text functions as permission. Rejected: an unverifiable route stated as supported is worse than no route.

**Delete the skill but keep the fallback sentences in the runtime skills.** This removes the archive's cost while leaving the meaning in the places agents actually load. Rejected: it recreates a second home for the same contract and lets the wording outlive the rule; the callout section would then contradict the skills it points at.

**Keep an engine-free fallback for offline hosts.** Useful only if some offline workflow still needs a managed lifecycle. Every offline input the product preserves is read-only migration material (`status.json`, workflow snapshots, session envelopes), and the supported offline outcome is to install the engine and initialize a store, which the refusal already names. Rejected: it preserves a capability the product no longer has, and the exception would have to be re-verified on every host.

**Retire the migration guidance along with the skill.** Symmetrical and simpler to explain. Rejected: pre-6.0 projects would lose the only reviewed path from execution-era and combined-store inputs to an active store, and `AGENTS.md`'s versioned-migration requirement would be unmet without evidence.

**Keep the evaluation rows as `keep` and leave the closure gate alone.** No test would change. Rejected: the closure gate is the one surface that would then assert an engine-absent fallback as current policy, which is the drift this record exists to stop.

## Consequences

- **The corpus has one execution mode.** Every active skill, callout and public doc describes a managed route that needs a reachable engine; a host without one has no managed path and gets install/bootstrap guidance, while a reachable engine with no ACTIVE store gets the `store.not-initialized` refusal and the same ladder.
- **The archive skill and its documented exemption are gone.** `mstar-harness-core` lists no conditional load, and a reader looking for `mstar-engine-legacy` finds the refusal contract instead of an archive. The engine's exact-name lint exemption survives this layer without effect, since the directory it names no longer exists.
- **6.0.0 is a major engine release.** `LEGACY_ARCHIVE_SKILL`, `mergeLegacyArchiveReferences` and `collectLegacyArchiveReferenceTexts` leave `@mstar-harness/engine/lint` with the exact-name lint exemption in the release's next layer, so a consumer importing them fails at build time rather than silently reading a deleted skill.
- **Migration keeps its authority.** Discard, the register migration, the collaboration lane's upgrade, the 5.0 runbook and the bridge releases are unchanged, so pre-6.0 projects keep their reviewed path and no execution state is imported.
- **Evaluation policy records a supersession, not an ablation.** The freeze inventory keeps its row identity, provenance and observed outcomes; what changes is the current disposition statement and the one closure assertion that read it.
- **Bilingual docs stay paired.** The public READMEs and the dsh README pair carry the same change, and the dsh recorded blob hashes are re-confirmed in the same change.
- **Historical evidence still reads the old way.** The errata record, archived ADRs and assembled changelogs still describe the archive as live; that is the audit trail working as intended, and each is reachable only through an explicit historical citation.
- **Residual risk — a reader may still trust a cached copy.** A host mirror, installed plugin or old checkout that was built before this change keeps shipping the archive. Mitigation: mirrors regenerate from `skills/` at build time and the release fragment names the removal; the export removal in the next layer then makes the stale code fail loudly instead of loading the skill.
- **Residual risk — an engine-less host is now plainly unusable.** Accepted deliberately: the alternative is a documented route that no check, store or hook can verify.

## Non-goals

- Changing persisted-data migration, the collaboration lane, or the 5.0 bridge releases.
- Deleting `drt` direct bounded units, host crash-inertness tests, or any historical record.
- Claiming a measured token or efficacy saving for the retirement.
- Introducing a replacement engine-free entry or a compatibility alias for the removed exports.
