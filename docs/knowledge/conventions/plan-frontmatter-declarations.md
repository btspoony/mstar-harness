---
module: plan documents and their frontmatter readers (engine run, kernel plan-quality, lint)
date: 2026-11-26
last_updated: 2027-01-02
problem_type: convention
category: conventions
severity: medium
applies_when:
  - "a plan document declares plan_id, main_worktree_branch, working_branch, Goal Contract or prototype revisions"
  - "migrating plan fixtures or a template from body labels to front matter"
  - "a consumer compares a plan declaration with a CLI argument or a Git ref"
tags:
  - frontmatter
  - plan
  - plan-path
  - goal-contract
  - fixtures
related_components:
  - packages/engine/src/domains/run/plan-path.ts
  - packages/engine/src/kernel/plan-quality.ts
  - packages/engine/src/kernel/document-frontmatter.ts
  - packages/engine/src/domains/run/verification.ts
sync_commit: 383d0e0de034aba1dd61affa5290587af78dd70b
affected_paths:
  - packages/engine/src/domains/run/plan-path.ts
  - packages/engine/src/kernel/plan-quality.ts
  - packages/engine/src/kernel/document-frontmatter.ts
  - packages/engine/src/domains/run/verification.ts
  - packages/engine/src/domains/run/dispatch.ts
---

# Plan declarations live in front matter and visible contract sections

## Context

Machine-read plan fields are declared in YAML front matter, never as body labels (`**plan_id:**` prose). Two live consumers anchor this convention at `df2acb771`: `packages/engine/src/domains/run/plan-path.ts` (plan pointer + identity resolution via `planDeclaredHeaders` / `planDeclaredHeadersFromContent`) and `packages/engine/src/kernel/plan-quality.ts` (Goal Contract, criterion trace and evidence baselines, also consumed by report lint in `packages/engine/src/domains/lint/lint.ts` and verification manifest logic in `packages/engine/src/domains/run/verification.ts`). The execution-store `plan run` / `workflow.register` machinery that older versions of this note referenced is retired; points 6 and 9 below replace those retired examples with the current pointer-identity and verification-baseline contracts.

## Guidance

1. **Declarations live in the front-matter fence; identity resolution requires an explicit `plan_id`.** `planDeclaredHeadersFromContent` parses only the front-matter fence through `extractFrontmatterAndBody` and `parseDocumentFrontmatterEntries` — a body `plan_id` label is never consulted. `resolveRegisteredPlanFile` (`packages/engine/src/domains/run/plan-path.ts`) goes further: a canonical target file that declares no `plan_id` refuses (`plan-path.identity-mismatch` with details naming `plan_id`), and a declared `plan_id` that differs from the requested pointer's `planId` refuses with `plan-path.identity-mismatch` naming both `plan_id` (expected) and `actual` (declared). An unterminated opening `---` fence or a UTF-8 BOM / leading blank lines before the fence are also refused as invalid declarations, not treated as "no front matter".

2. **Read the raw lexeme (`rawText`), never the typed scalar.** The parser types numbers, booleans and `null`, but a branch or plan id is text. `main_worktree_branch: 5.0` must reach Git as `5.0`; `entry.rawText` preserves that spelling (stripping at most one surrounding pair of matching quotes). Never `String(entry.value)`. Consumers in `packages/engine/src/domains/run/dispatch.ts` rely on this exact rule.

3. **Decide by entry kind before the lexeme.** In `planDeclaredHeadersFromContent`, a `scalar` entry with `rawText` equal to `""`, `"null"` or `"~"` means absent. A non-scalar entry (map or list) is absent **only** when it is a bare `key:` with an empty tentative container (`rawText === ""` and empty object/array). A present but non-scalar declaration — a populated map/list or an explicit `[]` / `{}` — throws `plan-path.identity-mismatch` with `key`, `kind` and `line`.

4. **Fallback only for absence, never for malformed shapes.** Missing keys and empty/`null`/`~` scalars simply omit that label from the returned `Map` so callers can apply their recorded fallback. Folding a list, nested map or explicit `[]` into "absent" would silently re-point branch resolution to a fallback branch.

5. **Only three plan headers are consulted by the plan-path reader.** `PLAN_CONSULTED_KEYS` maps `plan_id`, `main_worktree_branch` and `working_branch` (exposed under lowercased labels `plan_id`, `main worktree branch`, `working branch`). Other front-matter keys are left to their own readers (for example `planEvidenceBaselines` and Goal Contract checks) rather than every consumer running its own ad-hoc regex over the file. Duplicate keys or malformed front-matter lines surface as `DocumentFrontmatterError`; `resolveRegisteredPlanFile` rethrows `DocumentFrontmatterError` unchanged to keep its `file:line` diagnostic, while `PlanPathError` instances are re-emitted with the pointer context attached. Migrate fixtures through one shared renderer per package instead of hand-copied string literals.

6. **Pointer and identity comparison belong to the plan-path resolver, not caller-supplied titles.** `resolveRegisteredPlanFile` settles pointer spelling before identity: `planId` must be a single safe path component (`assertSafePathComponent`), `file` must be a non-empty string already in normalized form (`normalize(file) === file`, refusing a parent-traversing path spelling spellings even when they land on the target), relative pointers resolve only against canonical `harnessRoot` and must not traverse out of it, and the canonical target must equal `join(planDir, planId + ".md")` where `planDir` is canonicalized `resolvePlanDir(harnessRoot)` (so `.mstarc` plan-dir overrides and external plan roots work). Only then does it read the file and compare front-matter `plan_id` against `planId`. Body H1 titles and caller-supplied title strings are not part of this identity proof.

7. **Goal Contract revision declarations are compared as text and confirmed by owner.** `goalContractRevisionViolations` in `packages/engine/src/kernel/plan-quality.ts` reads `goal_contract_revision` and `goal_contract_confirmed_revision` via `parseDocumentFrontmatter` and refuses non-string coerced matches (only `typeof value === "string"` counts). When declared is nonblank and differs from confirmed, lint emits `lint.plan.goal-contract.stale` with a recovery built by `quoteFrontmatterScalar` — renewal sets `goal_contract_confirmed_revision` to the declared revision and updates `goal_contract_confirmed_at`. Because numeric-looking or boolean-like revision ids must round-trip as strings, quote them in front matter.

8. **The Goal Contract is one visible section with six named parts.** Inside `planQualityBar` (which runs the contract checks only when the document has a front-matter fence), `goalContractSectionViolations` checks visible body lines (fenced, commented and non-visible copies are filtered by the shared `visibleBodyLines` scanner) for exactly one level-2 `## Goal Contract` section carrying exactly `### Goal`, `### Target users`, `### Expected behavior change`, `### Non-goals`, `### Success signals` and `### Assumptions` (`GOAL_CONTRACT_PARTS`), each once and non-empty:
   - missing section → `lint.plan.goal-contract.missing`; second section → `lint.plan.goal-contract.duplicate`;
   - unexpected or duplicate `###` part heading → `lint.plan.goal-contract.heading` / `lint.plan.goal-contract.duplicate`;
   - missing or empty part → `lint.plan.goal-contract.part`.
   Nested headings inside a part do not fill it; only non-empty non-heading prose does. The first five parts are owner-confirmed (editing them advances `goal_contract_revision` and requires re-confirmation); Assumptions records author inferences.

9. **Prototype and Goal Contract baselines come from one front-matter reader, and verification refuses silent baseline regression.** `planEvidenceBaselines(planText)` reads `goal_contract_revision`, `prototype_revision`, confirmation state and declared `verification_surface` / `verification_cadence` from front matter (returning `null` when front matter is unreadable so callers know no baseline exists to compare). `packages/engine/src/domains/run/verification.ts` compares requested `goalContractRevision` / `prototypeRevision` against recorded manifest baselines and refuses regressions (`Goal Contract revision regression refused`, `Requested prototypeRevision conflicts with recorded baseline`) unless an explicit forward/existing update option is granted. Revisions are strings — never coerce them to numbers before comparing.

10. **Admission, brief and trace checks share `planTaskTrace` over visible lines.** `planTaskTrace` (`packages/engine/src/kernel/plan-quality.ts`) strips front matter first, scans `visible` lines (not fenced/commented text) for task headings via `TRACE_TASK_HEADING_RE`, ends each task block at the next task heading at any level (a nested heading inside a task opens no new task), and reads at most the first visible `Satisfies:` line (`TRACE_SATISFIES_RE`) splitting on commas into trimmed non-empty criterion ids. Criterion trace validation (`goalTraceViolations`, also called by `planQualityBar` when `goalContractSectionViolations`/`declaredGoalIdsFromLines` see a contract) requires a six-column `## Acceptance Criteria` table (`TRACE_COLUMN_LIST`), unique criterion ids, enumerated goal references (`declaredGoalIdsFromLines`), every enumerated `G<N>` goal served by at least one criterion row, and every task naming only declared criteria. Never hand-parse task headings or `Satisfies:` lines with a second regex in a brief builder.

11. **Prototype confirmation is a baseline fact, independent of Goal Contract revision equality.** In `planEvidenceBaselines`, `prototypeRevision` and `prototypeConfirmed` come from `prototype_revision` and `prototype_confirmation` (`prototype_confirmation === "owner-confirmed"`) rather than being inferred from `goal_contract_confirmed_revision`. Criterion evidence rows of type screenshot/video require a visual `verification_surface` and a declared `prototype_revision` (reported as `lint.plan.prototype.criterion` violations when missing or mismatched); nonvisual criteria record N/A in the prototype revision column. A `missing` capture result is an outcome, never a valid prototype revision name.

12. **Surface and cadence scope final scenario validation — lint without a plan stays structural.** Report lint in `packages/engine/src/domains/lint/lint.ts` compares concrete scenario prototype revisions against the plan's declared `prototype_revision` and `planEvidenceBaselines`: `visual` + `final` plans owe confirmed prototype evidence, whereas `behavioral` or non-final cadence plans use their own evidence contract. Explicit empty or malformed renderer values are preserved to the gate rather than papered over by truthy fixture defaults; lint invoked without a plan checks structure only and does not invent a baseline to compare against.

13. **Verification-set checks account for scripts available in the repository.** `planQualityBar` accepts an options object carrying the repository's `packageScripts`; lint reads the current repository's `package.json` scripts through `readPackageScripts`. For engine/CLI/hook or skill surfaces, a mapped check may be omitted from plan prose only when the repository does not define that script. Defined checks must still appear in the plan. Root-script Files entries still owe the script's own test or run entry. This avoids requiring commands that the repository does not provide.

## Consequences

- Plan identity, branch and Goal Contract declarations each have one authoritative reader; a consumer that reads body labels or typed YAML scalars disagrees with the resolver.
- Invalid shapes refuse loudly with file and line (`PlanPathError` or `DocumentFrontmatterError`), while true absence flows through documented fallback paths only.
- Fixtures must quote revision/branch strings that look numeric (`5.0`) and put `plan_id` inside the front-matter fence at line 1 (no BOM, no leading blank lines).

## References

- `packages/engine/src/domains/run/plan-path.ts` (`planDeclaredHeaders`, `planDeclaredHeadersFromContent`, `resolveRegisteredPlanFile`, `PLAN_CONSULTED_KEYS`)
- `packages/engine/src/kernel/plan-quality.ts` (`GOAL_CONTRACT_PARTS`, `goalContractRevisionViolations`, `planEvidenceBaselines`, `planTaskTrace`, `declaredGoalIdsFromLines`)
- `packages/engine/src/domains/run/verification.ts` (Goal Contract and prototype revision baseline regression checks)
- Related pattern: `docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md`
