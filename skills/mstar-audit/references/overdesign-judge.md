# Overdesign Judge Lens

Role-owned review reference. Discovered through `deep-review-lenses.md`; never preset-gated and never delegated.

## Trigger and scope

Required when the assigned review touches engine/store/workflow or CLI/command modules (or repository-designated paths). Required loading does not expand the assigned diff or targeted re-review scope.

The Assignment must declare the module's **operating-model premise**, for example `local, stopped, disposable workspace update`. Do not infer it from filenames, historical issues, or locks. Without an explicit premise outside the default scope below, return exactly:

```text
cannot-judge: no operating-model premise supplied
```

This is an out-of-scope lens result, not an operation refusal, a finding, or a new approval gate. Existing mechanical findings remain valid; it does not claim the unjudged scope is clean.

Use diff/read/grep and supplied implementation evidence only. Do not run lints, tests, builds, installs, or new audits. This lens does not replace mechanical enforcement or authorize implementation or store mutations.

## Frozen rules

- Two-path rule:
  > **Known violation code → a designed resolution** (normalize / re-pin / repair) — never a refusal.
  > **Unknown / unresolvable → archive the exact bytes, record the exclusion, complete the operation** — never a dead end.
  > Every refusal names its actual cause and an operator-executable recovery; generic catch-alls and "rerun" advice are defects.
  > A validation gate may not refuse a state its own documented contract calls importable.
- Four checkable classes:
  > content hash / canonical-serialized equality may RECORD, never GATE or ASSERT — replay exemption only.
  > every `refuse`/`conflict`/`throw` carries (a) a named cause code, (b) a recovery referencing a command/flag that **exists**, (c) a repro test.
  > a parameter may be `required` only with recorded justification; everything else is optional with a safe default or context derivation. Omission errors must name the missing parameter and how to supply it.
  > a verb, flag, or recovery path absent from `--help` or refusal text is treated as absent. Lint fails any recovery string or feature that is not reachable from the help surface.
- Ordering invariant:
  > **any index-by-index comparison of an enumerated filesystem-derived set must be preceded by a canonical sort (or use keyed maps), with a regression that reorders enumeration and proves the identity/hash is unchanged.**
- Fault tolerance and discoverability:
  > All document and content mutations in this system are performed by agents.
  > **Edits are revisable.** Any mutation can be corrected through ordinary public operations — no one-way doors, no states that require hidden or manual repair.
  > A capability that exists but is not discoverable does not exist.

When a gate is prohibited (such as a byte-hash refusal on routine edits), delete it rather than adding a reseal or bypass escape. Examples below illustrate patterns, not current-tree findings or numeric thresholds.

## Default operating-model premise

For local engine/store and CLI/command modules, the default premise is **local, stopped, disposable workspace state**. An explicit Assignment premise overrides it. Do not assume concurrent writers, live services, or irreplaceable process data without evidence. Other repositories or modules need an explicit premise.

## Judgment procedure

1. Read the premise and review range. For each changed gate, trace its refusal path, protected state, documented contract, and producer of rejected input. A lint candidate is a lead, not proof; a clean lint report is not semantic proof.
2. Answer the four criteria with concrete anchors. Distinguish foreign/operator input and authority/security boundaries from the system's own output.
3. Separate proven mechanical violations and catch-all masking from semantic findings. No finding without expected/observed evidence; return an empty finding list when clean.
4. Place findings in the ordinary review report with source `deep-lens: Overdesign Judge Lens`. The owning lead may capture advisory findings; the reviewer never mutates the store.

## Criteria

### OD-J-MODEL — Gate necessity versus the declared operating model

Classify every gate against the actual operating model, not production analogies. Identify the assumed concurrent writer, live service, irreplaceable data, or other hazard and compare it with the declared premise. Evidence must pair the exact premise with the protected hazard and refusal path.

Suggest removal of an unjustified gate or a supported correction; alternatively describe lossless archive, durable exclusion, and completion for genuinely unresolvable material. Never infer authority to discard foreign or protected state.

### OD-J-CONTRACT — Gate versus contract semantic agreement

A validation gate may not refuse a state its own documented contract calls importable. Compare the accepted-state statement with the rejecting predicate: does the code demand equality, ownership, freshness, or registration the contract does not require? A suspicious name alone is insufficient.

Suggest deletion of the contradictory predicate or a resolution consistent with the contract, not a comment rewritten to bless the refusal. Describe archive/exclusion/completion for genuinely unknown material. If the contradiction also proves a mechanical hash-gate violation, report the mechanical defect as blocking rather than downgrading it to advice.

### OD-J-SELF-OUTPUT — Classification of self-written persisted output

Flag refusals that re-validate the system's own manifests, bindings, envelopes, or journals. Trace producer and consumer plus the actual classification. Local storage alone does not prove self-written or disposable.

Not every throw is misclassification. Preserve foreign ownership, path escape, and authority checks without evidence. Suggest normalization/repair for known violations; archive exact bytes, durably exclude, and complete for unknown self-written material only when the contract permits.

### OD-J-PROTOCOL — Protocol sized for a nonexistent problem

Inspect the protocol as a whole: do attestations, coverage closure, canonical hash chains, evidence barriers, or staged graphs solve a demonstrated problem within the premise, or merely cross-confirm one another? Distinguish this architectural mismatch from OD-J-MODEL's individual gate; do not duplicate a finding.

Connect the protocol and dependencies to the assumed hazard and actual premise. Suggest the smallest complete operation, not another declaration or repair protocol. Neither protocol size nor gate count alone proves overdesign.

## Severity and structured output

**Mechanical-rule violations and catch-all masking are blocking Critical; semantic findings are advisory Suggestions. The judge must not become a new over-gate.**

- Proven hash gates/assertions outside the replay exception, dead-end refusal requirements, unjustified required parameters, undiscoverable capabilities, or unordered index-based set comparison are **Critical**. Cite the rule and lint finding or concrete source evidence; `allowlisted` does not prove a new violation.
- A generic catch-all masking identifiable causes is **Critical** even with a cause-code string and recovery command. Trace the recovery in the failing state.
- OD-J-MODEL / OD-J-CONTRACT / OD-J-SELF-OUTPUT / OD-J-PROTOCOL without a separately proven mechanical or masking violation is **Suggestion (advisory)**. Never promote semantic disagreement to a blocking verdict; independently established defects keep their normal class.

```text
rule-id: OD-J-* criterion, OD-M-HASH, OD-M-REFUSAL, OD-M-REQUIRED,
         OD-M-HELP, OD-M-ORDER, or OD-CATCH-ALL
severity: Critical (blocking) | Suggestion (advisory)
evidence: declared premise; diff/read/grep file:line anchors and excerpts;
          expected versus observed, including producer/consumer or
          cause/recovery reachability where applicable
disposition suggestion:
  designed resolution: specific deletion/normalization/repair or public
                       recovery consistent with the frozen rule
  archive-and-complete: exact bytes to preserve, durable exclusion to
                        record, and operation to complete; if inapplicable,
                        state why and select designed resolution
```

These IDs do not replace mechanical lint classifications. Neither disposition authorizes mutation or archiving. Archive-and-complete must not fabricate success for an unresolved security, ownership, or authority violation. Prohibited gates are deleted, not bypassed.

## Worked judgments (historical, not current defects)

- **OD-M-HASH — Critical.** `plan prepare` pinned Assignment/plan bytes and refused `coordination.assignment-stale` after a routine row edit. Expected: hashes record reviewed bytes, never gate edits. Resolution: delete the hash predicates; keep record-only provenance. No reseal route.
- **OD-J-PROTOCOL — Suggestion.** A stopped local disposable update used attestations, coverage closure, canonical digests, evidence barriers, and staged graphs for an assumed live-production migration. Resolution: remove the cutover machinery and use the minimal supported operation. A live/non-disposable premise needs a different judgment.
- **OD-CATCH-ALL — Critical.** A generic upgrade-blocked refusal hid specific causes and its "rerun" recovery failed identically. Resolution: preserve the structured cause and supported, discoverable recovery; archive unknown import material only when lossless exclusion fits.
