# ADR: Promote recurring drift signals through a read-only miner and generic guards

Status: implemented — read-only drift mining and the confirmed generic prevention guards are active; environment-specific and single-occurrence classes remain excluded.
Date: 2026-12-27

## Problem

The regression-promotion loop covered pull requests but left Steering Memos and repeated issue occurrences outside its 50-PR regression window. Maintainers therefore had to rediscover the same root cause from separate evidence sources, and recurring failures could stay in prose or review comments without reaching a deterministic check. Expanding the loop blindly creates the opposite failure: a single environment-specific incident becomes a permanent rule that other environments must satisfy.

## Decision

### Read-only drift mining

`mstar audit drift` aggregates Steering Memos, repeated issue occurrences by `rootCauseKey`, and optional operator-supplied PR findings. It emits only clusters with at least two occurrences across at least two distinct workflow, PR, or issue sources, maps each candidate to a `remove | test | lint | runtime | prose` carrier, and skips single-occurrence, single-source, or unkeyed clusters with a reason. The command runs with `read` effects only: it makes no writes to the harness or issue lane (the offline issue scan uses an ephemeral temporary snapshot removed on close), no network calls or child processes, and no automatic edits. It is available in the maintenance tool profile, not the default runtime profile.

A read-only run on the control harness scanned 59 Steering Memo files and 1,899 issue occurrences, yielding 5 multi-occurrence cross-source candidates. Source ids shown in examples and documentation use synthetic labels such as `wf-alpha`, `wf-beta`, `issue-synthetic-01`, and `pr-synthetic-101`; no local workflow, issue, or PR ids or repository-local paths are recorded. The candidates included recurring comment-classification lint failures and a generic CLI input-refusal class; single-occurrence clusters were skipped. Candidate discovery is not itself promotion: a class still needs a generic invariant that can be enforced without environment-specific assumptions.

### Promoted classes

- **Multi-bot PR-check settlement:** `mstar pr checks` accepts repeatable `--bot-check` inputs and reports per-bot state plus one aggregate settlement. Every requested bot is evaluated generically: marker-publishing bots require a current-head-bound non-blocking marker, while marker-less bots settle on current-head completed `success` check-run evidence. When no required checks exist, `requiredCi` reports `status: "none"` with an explicit diagnostic instead of implying that required CI passed.
- **Blind-packet contamination:** `mstar verify packet` refuses prior-verdict or score markers with `verify.packet-contaminated`, names the matched marker, and gives an executable recovery to remove the contamination and rebuild the packet. Observations without test-output evidence receive an advisory to confirm a non-executable checkpoint or add the test run; the advisory does not block packet creation.

Both promotions use generic check-state and observation-content rules. The only named bot default is the pre-existing inspector check/marker constant (`DEFAULT_PR_BOT_CHECK` / `DEFAULT_INSPECTOR_MARKER_PREFIX`); no bot-specific score-format parser is added.

### Rejected classes

- Environment-specific bot score formats: they couple the harness to one provider and cannot settle bots generically.
- Host-specific agent or CLI details: they describe a local execution environment rather than a harness invariant.
- One-off UI or viewport incidents: a single observation does not establish a recurring cross-source class.
- Single-occurrence drift: insufficient evidence for automatic promotion; the miner reports the skip reason instead.

## Alternatives considered

- **Extend the existing PR-only loop manually to read memos and issues.** Rejected because manual collection hides recurrence across sources and still leaves promotion dependent on remembering the evidence.
- **Mine automatically and edit rules or code in the same run.** Rejected because clustering cannot judge whether a repeated observation is generic, and automatic edits would turn evidence into unreviewed policy.
- **Promote every multi-occurrence cluster.** Rejected because recurrence across sources does not remove provider, host, or viewport specificity; promotion remains limited to confirmed generic invariants.

## Consequences

- Steering Memos and issue occurrences now feed the same deterministic discovery surface as PR findings, while the existing regression loop gains a read-only entry point rather than a second policy owner.
- Maintainers carry the cost of reviewing candidates and choosing a carrier. The threshold deliberately favors false negatives over encoding local accidents as global rules.
- Multi-bot settlement and blind-packet guards prevent two confirmed recurring failures deterministically, without adding provider-specific parsing or making non-executable observations fail.
- Reconsider the evidence threshold or carrier mapping if repeated generic classes remain invisible, or if promotion starts accepting environment-specific rules despite the exclusion criteria.
