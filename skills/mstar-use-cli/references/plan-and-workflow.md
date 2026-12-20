# Plan and workflow transport

This reference owns coordinator command address/parameter shapes, token discipline and recovery. Fields/lifecycle belong to `mstar-artifacts`; iteration procedure to `mstar-iteration`; checkout safety to `mstar-branch-worktree`.

## Normal route

One primary coordinator operates every row in its selected workflow. Start with the intended ordinary action, supply only missing facts and inspect its applied/partial/replay receipt; never insert a bind/claim/repair ladder before progress. Leaves receive task scope/path/evidence only, never coordinator state authority. `plan run`/`iteration run` auto-bind and auto-prepare; direct progress defaults `evidence_paths` to `[]` and allows direct Done; fresh-bind `workflow resume --reason` records rather than refuses. Standalone examples: `mstar verify init --workflow <id> --goal-file <abs>` (or `--goal <text>`) then `packet`/`record`/`status` with no `store.db`/plan; `packet`/`record` lazy-auto-init missing manifests. `mstar roles direct --role <id>|--request-kind <kind>` resolves inline with no temporary Assignment file (`--assignment <file>` stays authoritative). `mstar plan done --plan <id> --evidence <json>` soft-lands Yellow gaps, hard-refusing only open Steering Memos; `mstar workflow close --workflow <id> --session-ref <wire> --operation <id> --reason <text>` warns on squash landings.

ACTIVE writes derive the caller's own coordinator reference, scope token and fresh operation id when unambiguous; explicit values remain checked constraints. Ambiguous workflow selection needs a supported explicit selector, never the latest/sole session. New registration derives the root token internally; workflow/row actions derive their tokens when omitted.

## Transports

`mstar status validate` reports execution authority; operations run on the ACTIVE store under an independently acquired caller identity, with DB transactions, CAS and receipts, and derived token/operation defaults. Explicit `--session-ref`, `--expect`, `--operation`, `--harness` and `--session-id` constrain that context. Execution state is active-only: a legacy/unsupported store is never upgraded or repaired by in-place `store init` — preserve its bytes/evidence and recover in a fresh same-repository clone: create `<clone>/.mstar`, `mstar store collaboration adopt --harness <clone>/.mstar --expect-store <id>`, `mstar harness init <clone>`, `mstar store init --harness <clone>/.mstar`. Never edit live store/config/credentials.

A reference is a lookup, not bearer authorization. Copying another reference never acquires its identity. Row scope comes from explicit `--plan` and the coordinator's selected workflow, not prepared Assignment bytes.

`--harness` supplies the explicit control root when workspace discovery conflicts with a nonstandard harness; it never changes the bound workflow or opens a different store.

## Public parameter shapes

The same coordinator owns all retained plan verbs:

```text
mstar workflow resume --workflow <id> [--operation <id>] [--harness <path>] [--session-id <id>]
mstar workflow resume --resume-ref <ref> [--harness <path>] [--session-id <id>]
mstar plan status --plan <id> [--session-ref <ref>] [--workflow <id>] [--harness <path>] [--session-id <id>]
mstar plan prepare --plan <id> [--worktree-path <absolute-path>] [--working-branch <branch>] [--findings-cleanup zero-residual|allow-residual]
mstar plan progress --plan <id> (--progress <json> | --file <json>)
mstar plan issue-add --plan <id> (--entries <json-array> | --file <json>)
mstar plan issue-close --plan <id> --issue <id> --disposition resolved|waived|duplicate|superseded (--evidence <json> | --file <json>) --expect-issue <revision>
mstar plan done --plan <id> (--evidence <json> | --file <json>) [--delivery-base-sha <full-sha> --delivery-result-sha <full-sha> --delivery-layer-ref <ref>]
```

Mutation lines accept the transport context above, including explicit workflow selection. `bind` takes `--workflow` (creates/renews the coordinator seat) or `--resume-ref` alone (read-only resume deriving the workflow). Source-built verb help owns the option set; no retired verbs/flags or aliases exist.

`show` needs no preliminary bind when the caller already has a live coordinator binding. `prepare` is revisable configuration/source metadata, not admission sealing (acceptance defaults to pm-acceptance, cleanup to allow-residual); an existing valid source/default needs no prepare record, and changes while InProgress/InReview do not reset status or seal plan/Assignment bytes. A missing/corrected source checkout/branch uses ordinary prepare validated against Git. `progress` records start/review/block; direct Done transitions are allowed. Red hard gates: safety/merge/store locks, `verify.packet-contaminated`, `coordination.steering-unresolved` (open Steering Memo blocks `plan done` until `mstar verify resolve-memo`). Yellow (`recovery.warnings[]`, success): QC/PM Acceptance reports, plan-quality lints, compass headers, missing CPs/`manifest.json`, and squashed `workflow close` (`delivery.merge-unverified-locally`).

Acceptance procedure/evidence duties → `mstar-roles/references/project-manager/acceptance.md`. Acceptance is fixed to `pm-acceptance`; retired `acceptanceGate`/`--acceptance-gate` is an unknown option and `mandatory` input retries with `pm-acceptance`. A `mandatory` active row runs `plan prepare --workflow <id> --plan <id>` (recording `pm-acceptance`), then retries completion with PM evidence; other rows stay intact. Completed historical records keep their stored `qa` member.

## Direct completion

Supply one complete evidence document:

```json
{
  "source_sha": "<optional checked source SHA>",
  "review_base": "<optional review base SHA>",
  "review_head": "<optional checked reviewed head SHA>",
  "qc": {"decision": "Approve", "reports": ["<absolute report path>"], "consolidated": "<absolute summary path>"},
  "acceptance": {"gate": "pm-acceptance", "decision": "pass", "report": "<absolute PM acceptance report path>"}
}
```

Use actual reports/source facts, not placeholders. Source and review head are derived from the recorded checkout when omitted; supplied values are checked, and review base is optional. The three delivery flags are one group — supply all three or none — and the document may instead carry `delivery: {base_sha,result_sha,layer_ref}`. Evidence paths are existing absolute files; hashes are provenance, not resealing requirements.

| Engine-selected route | Proof before direct complete | After row Done |
|---|---|---|
| Iteration/non-standalone | Real source/review ancestry plus the already-performed serial two-parent merge in the clean detached delivery checkout at the recorded delivery line; supply real base/result/layer ref and the engine re-witnesses Git at commit. QC/PM Acceptance advisory if absent/lint-imperfect; non-pass blocks. | Row then runs its own compound; parent still owes specs/ADR promotion/PR/proved merge/terminal close; no child PR. |
| Standalone development, exactly one row | Real clean registered source checkout/ref/commit; the delivery group refuses. QC/PM Acceptance advisory if absent/lint-imperfect; non-pass blocks. | Own compound/PR/proved merge/terminal close; workflow stays running. |
| Standalone verification/report-only, exactly one row | Real review/delivery evidence under the registered completion_policy: a declaration and no payload; Git fields provenance only, never an invented source or delivery requirement; the delivery group refuses. QC/PM Acceptance advisory if absent/lint-imperfect; non-pass blocks. | Evidence-backed terminal close; no compound, PR or merge. |

Complete may atomically entail InProgress → InReview → Done with sufficient reviewed evidence, retaining source metadata/completion evidence, releasing only applicable merge exclusion and preserving completed_at on exact replay; per-plan execution leases are removed. Completion never runs Git merge: the coordinator merges once in the recorded delivery checkout, then submits base/result SHAs and layer ref. If merge output/state is lost, retry complete against the real result, never merge again. Resolve or abort a real conflict in Git; never force Done.

## Coordinator identity and recovery

```text
mstar session run --workflow <id> <argv...> [--session-id <id>] [--harness <path>]
mstar workflow resume --recover --workflow <id> (--prior-session <id> | --unowned) --reason <text> [--attestation <absolute-json>] --operation <id> [--harness <path>] [--session-id <id>]
```

The launcher verifies the caller's session identity (`--session-id` or the inherited identity channel) against the workflow's live coordinator binding and hands that exact identity to the child; an id that is not the running lifecycle's live coordinator is refused (`session.run-unbound`) with the recovery for the observed state. It never mints/derives an id or binds a workflow. Coordinator bootstrap remains workflow-wide and limited to one owner. Read-only resume reports current own context; never restarts execution or replaces a stopped owner. Recovery replaces the explicitly stopped coordinator, never a row identity. The stop evidence must name the real prior owner; `--unowned` means no recorded coordinator. No age/idle/TTL takeover. With no explicit attestation the recovery generates its document from its own recorded facts (operator = the caller session, authorizationRef = the replay id, stops = the named prior holder row); a supplied `--attestation <absolute-json>` replaces it 1:1, and its authorizationRef records the invocation it authorizes.

Public recovery output exposes workflow/public session ids and receipt/replay/token/version facts, never envelope paths/body. Independent caller identity is revalidated within the transaction. A copied session id/reference or repeated launcher is not acquisition of the old identity.

Recovery replaces the authenticated coordinator and removes only that predecessor's interrupted claim; rows and delivery evidence are unchanged. Its stop evidence — generated or supplied — is validated against the recorded holder and claim: a bare stopped-ID list, elapsed time or unrelated historical stop never authorizes release, and the engine does not independently observe whether the host process is still running.

## Issue writes

Unscoped `mstar issue` remains actor-only: write verbs require `--actor`, `--operation-id` and payload/file; triage/terminal disposition/link require issue CAS `--expect`. Plan issue-add/issue-close compose issue mutations under the workflow coordinator and selected row, preserving closure authority and issue CAS. The legacy residual register is migration history, never a live dual-write target.

## Tokens, receipts and failure

| Value | Meaning/source |
|---|---|
| Root token | Derived internally for new workflow registration; not published by `status validate` |
| Workflow token | Authoritative workflow read, coordinator bind/workflow transitions/evidence/recovery/close |
| Plan token | `plan status`, selected row mutations |
| Session reference | Stored coordinator lookup `{storeId,epoch,workflowId,role,sessionId}`; no row identity |
| Operation id | Exact-request replay key; changed semantics under the same id refuse |
| Issue revision | Issue read/capture receipt, passed as `--expect-issue` |

| Code | When |
|---|---|
| `execution.direct-write-refused` | ACTIVE root/snapshot/session file mutation is refused; use the owning public workflow/plan verb |
| `execution.consumer-not-ready` | a file-route consumer tries to read ACTIVE execution state; use `status validate` / `plan status`, or update the consumer |
| `execution.not-active` | an execution-store operation has no ACTIVE authority; create a fresh store with `mstar store init` (execution is never upgraded), not file repair |
| `execution.token-kind` | an explicit token addresses the wrong scope/kind; read the addressed scope and use its full token |

After a mutation use its new token or derive current own context; an explicitly supplied stale token refuses. Machine output is one JSON object; human summaries go to stderr. Success names operation/scope/fresh token/store/epoch/id/replay and action-local outcome. Failure names stable code plus safe current/expected scope facts, never credential/identity-channel payloads. Consult the refusal instead of inventing a repair sequence. Transactional row refusal changes no row/receipt/counter; where a composed action documents partial application, retain applied components and retry the remaining action.

Refusals cover absent/ambiguous scope, missing/mismatched independent identity, duplicate coordinator, invalid status/configuration, stopped workflow, foreign real merge exclusion, open critical/findings-cleanup failure and unavailable/mismatched Git facts. No force option or silent scope broadening.

## Registration and outer delivery

Standalone `plan run` is create-only and declares project, plan pointer, delivery kind, anchors and report-only policy. `--plan-file` takes harness-relative `plans/<id>.md` or canonical absolute path, not `.mstar/plans/<id>.md`. ACTIVE creation derives the root token internally under acquired identity, with no pre-existing session reference; delivery evidence/close use workflow context/token. Source facts use ordinary prepare, never a legacy verb. A terminal workflow's execution rows drop via `mstar workflow cleanup --workflow <id> --reason <text>` after close proved promotion; Git documents and collaboration items stay.

Registration is one execution transaction in every collaboration mode: both verbs commit workflow rows, the sealed registration input and the receipt together. Execution state is local and disposable, so a `remote` checkout takes the same local path — no composite, split journal or provider intent.

Iteration registration uses `mstar iteration run`, not standalone registration: compass ref, explicit base/target anchors and Todo rows; canonical absolute plan pointers and producer-derived metadata. Registration cannot silently overwrite an existing lifecycle, and commits atomically: a refusal rolls back workflow rows, the selected input and the receipt together, so there is no partial registration to repair. An identical operation id and request replays its receipt; a different request refuses `execution.operation-conflict`.

A compass ref is admitted, not merely stored: `--compass` on `mstar iteration run` takes an absolute path inside the harness root or harness-relative pointer (`iterations/<iteration-id>/delivery-compass.md`); the stored value is that canonical harness-relative form. The document must be a regular non-empty file inside the harness root, parse as compass frontmatter, validate against §1.3 and declare `iteration_id:` equal to the workflow. Repository-relative `.mstar/...` is refused (readers join under harness root, naming `.mstar/.mstar/...`). Admission precedes registration, so refusal publishes no row.

Correct a registered pointer with `mstar workflow config --workflow <id> --compass <harness-relative-or-absolute-compass> --reason <why> --expect <workflow-token> --operation <id>`: same admission gate and revisable repair shape while running; `--reason` is part of operation intent (identical retry replays, different reason conflicts). Identities, rows and history stay intact; a closed lifecycle hits the amend guard.

## Exit codes

- `0`: success, idempotent no-op, exact replay or read-only resume.
- `1`: engine refusal; commit-state is action-local and visible in its receipt.
- `2`: usage, unsupported option/verb, mixed/missing address forms, malformed token/file/path or an incomplete delivery group. Unsupported scoped command arguments refuse before any workflow action; they never start the whole iteration.
