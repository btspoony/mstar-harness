# Plan and workflow transport

This reference owns coordinator command address/parameter shapes, token discipline and recovery. Fields/lifecycle belong to `mstar-artifacts`; iteration procedure to `mstar-iteration`; checkout safety to `mstar-branch-worktree`.

## Normal route

One primary coordinator operates every row in its explicitly selected workflow. Choose the intended ordinary action, supply only genuinely missing facts and inspect its applied/partial/replay receipt. Do not insert a bind/claim/repair ladder before normal progress. Leaves receive task scope/path/evidence instructions, never coordinator state authority.

ACTIVE writes derive the caller's current own coordinator reference, scope token and a fresh operation id where unambiguous. Explicit values remain checked constraints. Ambiguous workflow selection needs a supported explicit selector, never the latest/sole stored session. New registration uses the root creation token; workflow and row actions use their respective tokens.

## Transports

`mstar status validate` reports execution authority; operations run on the ACTIVE store under an independently acquired caller identity, with DB transactions, CAS and receipts, and token/operation defaults derived where unambiguous. Explicit `--session-ref`, `--expect`, `--operation`, `--harness` and `--session-id` constrain that context instead. Store upgrade remains the supported operator transition from legacy file state; never edit live store/config/credentials to change authority.

A reference is a lookup, not bearer authorization. Copying another reference never acquires its identity. Row scope comes from explicit `--plan` and the coordinator's selected workflow, not prepared Assignment bytes.

`--harness` supplies the explicit control root when workspace discovery conflicts with a nonstandard harness; it never changes the bound workflow or opens a different store.

## Public parameter shapes

The same coordinator owns all retained plan verbs:

```text
mstar plan bind --workflow <id> [--expect <token>] [--operation <id>] [--harness <path>] [--session-id <id>]
mstar plan bind --resume-ref <ref> [--harness <path>] [--session-id <id>]
mstar plan show --plan <id> [--session-ref <ref>] [--workflow <id>] [--harness <path>] [--session-id <id>]
mstar plan prepare --plan <id> [--worktree-path <absolute-path>] [--working-branch <branch>] [--acceptance-gate pm-acceptance] [--findings-cleanup zero-residual|allow-residual]
mstar plan progress --plan <id> (--progress <json> | --file <json>)
mstar plan issue-add --plan <id> (--entries <json-array> | --file <json>)
mstar plan issue-close --plan <id> --issue <id> --disposition resolved|waived|duplicate|superseded (--evidence <json> | --file <json>) --expect-issue <revision>
mstar plan complete --plan <id> (--evidence <json> | --file <json>) [--delivery-base-sha <full-sha> --delivery-result-sha <full-sha> --delivery-layer-ref <ref>]
```

Mutation lines also accept their applicable transport context described above, including explicit workflow selection. `bind` is addressed either by `--workflow`, which creates or renews the workflow's coordinator seat, or by `--resume-ref` alone, which selects the read-only resume and derives the workflow from the reference. On the `--workflow` form, `--execution` and `--coordinator` carry no input: that form already binds, both are accepted only so older spellings still run, and either supplied as `false` refuses — omit them; the resume form returns before those checks. Consult current source-built verb help for the complete transport option set. No retired verbs/flags or compatibility aliases are supported.

`show` needs no preliminary bind when the acquired caller already has a live coordinator binding. `prepare` is revisable configuration and source metadata, not admission sealing: acceptance defaults to pm-acceptance, cleanup to allow-residual; an existing valid source/default configuration needs no ceremonial prepare record. Changes while InProgress/InReview do not reset status or seal plan/Assignment bytes. A missing or corrected source checkout/branch uses ordinary prepare, validated against actual Git. `progress` records start/review/block states; Done is complete-only.

Acceptance procedure and historical evidence duties → `mstar-roles/references/project-manager/acceptance.md`. The optional `acceptanceGate` / `--acceptance-gate` is a fixed-value constraint, never a route selector. Retired `mandatory` input retries with `pm-acceptance`. An existing active row still configured as `mandatory` uses ordinary `plan prepare` for the same workflow/plan with `--acceptance-gate pm-acceptance`, then retries completion with PM evidence; progress, issues, source metadata and unrelated rows remain intact. Completed historical acceptance records keep their stored `qa` member and are not rewritten.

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

Use actual reports/source facts, not placeholders. Source and review head are derived from the recorded checkout when omitted; supplied values are checked, and review base is optional. The three delivery flags are one group — supply all three or none — and the document may instead carry `delivery: {base_sha,result_sha,layer_ref}`. Evidence paths are existing absolute files; hashes are informational provenance, not resealing requirements.

| Engine-selected route | Proof before direct complete | After row Done |
|---|---|---|
| Iteration/non-standalone | QC/PM Acceptance and source/review ancestry plus the already-performed serial two-parent merge in the clean detached delivery checkout at the recorded delivery line. Supply real base/result/layer ref. The engine re-witnesses Git at commit. | Row then runs its own compound; parent still owes specs/ADR promotion/PR/proved merge/terminal close; no child PR. |
| Standalone development, exactly one row | QC/PM Acceptance and clean registered source checkout/ref/commit; the delivery group refuses. | Own compound/PR/proved merge/terminal close; workflow stays running. |
| Standalone verification/report-only, exactly one row | QC/PM Acceptance under the registered completion_policy, a declaration and no payload. Git fields are provenance only, not an invented source or delivery requirement. The delivery group refuses. | Evidence-backed terminal close; no compound, PR or merge. |

Complete may atomically entail InProgress → InReview → Done with sufficient reviewed evidence. It retains source ownership metadata and completion evidence, releases only applicable workflow merge exclusion and preserves completed_at on exact replay. Per-plan execution leases are removed. Completion never runs Git merge: the coordinator explicitly performs it once in the recorded delivery checkout, then submits the actual base/result SHAs and the layer ref. If merge output/state response is lost, retry complete against the real result, never merge again. Resolve or explicitly abort a real conflict in Git; never force state to Done.

## Coordinator identity and recovery

```text
mstar session run --workflow <id> --role coordinator <argv...> [--session-id <id>] [--harness <path>]
mstar session recover --workflow <id> (--prior-session <id> | --unowned) --reason <text> [--attestation <absolute-json>] [--expect <workflow-token>] --operation <id> [--harness <path>] [--session-id <id>]
```

The launcher verifies the caller's session identity (`--session-id` or the inherited identity channel) against the workflow's live coordinator binding and hands that exact identity to the child; an id that is not the running lifecycle's live coordinator is refused (`session.run-unbound`) with the recovery for the observed state. It never mints or derives an id, and it does not bind a workflow. Coordinator bootstrap remains workflow-wide and limited to one owner. Read-only resume reports current own context; it never restarts execution or replaces a stopped owner. Recovery replaces the explicitly stopped workflow coordinator, never a row identity. The stop evidence must name the real prior owner; `--unowned` explicitly means no recorded coordinator. No age/idle/TTL takeover. With no explicit attestation the recovery generates its document from its own recorded facts (operator = the caller session, authorizationRef = the replay id, stops = the named prior holder row); a supplied `--attestation <absolute-json>` overrides that generated document 1:1, and its authorizationRef records the invocation it authorizes.

Public recovery output exposes workflow/public session ids and receipt/replay/token/version facts, never envelope paths/body. Independent caller identity is revalidated within the transaction. A copied session id/reference or repeated launcher is not acquisition of the old identity.

Recovery replaces the authenticated coordinator and removes only that predecessor's interrupted claim; rows and delivery evidence are unchanged. Its stop evidence — generated or supplied — is validated against the recorded holder and claim: a bare stopped-ID list, elapsed time or unrelated historical stop never authorizes release, and the engine does not independently observe host-process liveness.

## Issue writes

Unscoped `mstar issue` remains actor-only: write verbs require `--actor`, `--operation-id` and payload/file; triage/terminal disposition/link require issue CAS `--expect`. Plan issue-add/issue-close compose issue mutations under the workflow coordinator and selected row, preserving closure authority and issue CAS. The legacy residual register is migration history, never a live dual-write target.

## Tokens, receipts and failure

| Value | Meaning/source |
|---|---|
| Root token | `status validate`, new workflow registration only |
| Workflow token | Authoritative workflow read, coordinator bind/workflow transitions/evidence/recovery/close |
| Plan token | `plan show`, selected row mutations |
| Session reference | Stored coordinator lookup `{storeId,epoch,workflowId,role,sessionId}`; no row identity |
| Operation id | Exact-request replay key; changed semantics under the same id refuse |
| Issue revision | Issue read/capture receipt, passed as `--expect-issue` |

| Code | When |
|---|---|
| `execution.direct-write-refused` | ACTIVE root/snapshot/session file mutation is refused; use the owning public workflow/plan verb |
| `execution.consumer-not-ready` | a file-route consumer tries to read ACTIVE execution state; use `status validate` / `plan show`, or update the consumer |
| `execution.not-active` | an execution-store operation has no ACTIVE authority; use the documented store upgrade/activation route, not file repair |
| `execution.token-kind` | an explicit token addresses the wrong scope/kind; read the addressed scope and use its full token |

After a mutation use its new token or derive current own context; an explicitly supplied stale token refuses. Machine output is one JSON object; human summaries go to stderr. Success names operation/scope/fresh token/store/epoch/id/replay and action-local outcome. Failure names stable code plus safe current/expected scope facts, never credential/identity-channel payloads. Consult the refusal instead of inventing a top-down repair sequence. Transactional row refusal changes no row/receipt/counter; where a composed action documents partial application, retain applied components and retry only the remaining action.

Refusals cover absent/ambiguous scope, missing/mismatched independent identity, duplicate coordinator, invalid status/configuration, stopped workflow, foreign real merge exclusion, open critical/findings-cleanup failure and unavailable/mismatched Git facts. No force option or silent scope broadening exists.

## Registration and outer delivery

Standalone `workflow register` is create-only and declares project, plan pointer, delivery kind, anchors and report-only completion policy. `--plan-file` accepts harness-relative `plans/<id>.md` or canonical absolute path, not repository-relative `.mstar/plans/<id>.md`. ACTIVE creation uses root token + operation under independently acquired identity, no pre-existing session reference. Delivery evidence/close use workflow context and token. Source facts are corrected through ordinary prepare, never a legacy repair verb.

Registration is one execution transaction in every collaboration mode: both verbs commit workflow rows, the catalog delta, the execution binding, the catalog pin and the receipt together, with `expectedCatalogRevision` checked against `store_meta.catalog_revision`. The document catalog is execution state in `store.db`, so a `remote` checkout takes the same local path — no composite, split journal, provider intent or remote catalog publication exists. A prepared legacy `execution-register`/`execution-import` reservation from a 5.0.1 store is refused by `mstar store upgrade --operator <name>` (`store.upgrade-composite-open`); release each named operation with `mstar store composite-abandon --harness <abs> --operation <id> --operator <name> --reason <text>`, then retry the upgrade.

Iteration registration uses `mstar iteration register`, not standalone registration: compass ref, explicit base/target anchors and Todo rows; canonical absolute plan pointers and producer-derived metadata. Registration cannot silently overwrite an existing lifecycle, and it commits atomically: a refusal rolls back workflow rows, the catalog delta, the binding, the pin and the receipt together, so there is no partial registration to repair. An identical operation id and request replays its receipt; a different request refuses `execution.operation-conflict`, and a stale catalog expectation refuses `catalog.revision-conflict`. Only a 5.0.1 leftover is settled: a pending journal row with `mstar catalog reconcile --abort --operation-id <id>` (or `mstar catalog purge-registration --workflow <id> --operation <id> --expect <catalog-revision> --actor <role>` for a failed registration journal), and a prepared legacy composite with `store composite-abandon` before `store upgrade`.

A compass ref is admitted, not merely stored. `--compass-ref` accepts the reviewed compass as an absolute path inside the harness root or as its harness-relative pointer (`iterations/<iteration-id>/delivery-compass.md`); the stored value is always that canonical harness-relative form. The document must exist as a regular file inside the harness root, be non-empty, parse as compass frontmatter, validate against the §1.3 field set, and declare `iteration_id:` equal to the registered workflow. A repository-relative `.mstar/...` pointer is refused: every reader joins a compass ref under the harness root, so that spelling can only name `.mstar/.mstar/...` (I-000863). The admission runs before the registration transaction opens, so a refused compass publishes no workflow row, no plan row and no catalog entity.

Correct an already-registered pointer with `mstar workflow compass-ref --workflow <id> --compass <harness-relative-or-absolute-compass> --reason <why> --expect <workflow-token> --operation <id>` — the same revisable repair shape as `workflow delivery-anchors`, for lifecycles already running with a pointer a wrong writer stored. `--compass` passes the same admission gate; `--reason` is required and is part of the operation's intent, so an identical retry replays its receipt and a different reason conflicts. The repair preserves the workflow/session/plan identities, their rows and their history, and it stays repeatable while the lifecycle runs; a closed lifecycle is refused by the existing amend guard.

## Exit codes

- `0`: success, idempotent no-op, exact replay or read-only resume.
- `1`: engine refusal; commit-state is action-local and visible in its receipt.
- `2`: usage, unsupported option/verb, mixed/missing address forms, malformed token/file/path or an incomplete delivery group. Unsupported scoped command arguments refuse before any workflow action; they never start the whole iteration.
