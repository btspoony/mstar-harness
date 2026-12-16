---
module: plan documents and their consumers (engine, lint, commands)
date: 2026-11-26
last_updated: 2026-12-12
problem_type: convention
category: conventions
severity: medium
applies_when:
  - "a plan document declares plan_id, execution, branches, delivery kind or status"
  - "migrating plan fixtures or a template from body labels to front matter"
  - "a consumer compares a plan declaration with a CLI argument or a Git ref"
tags:
  - frontmatter
  - plan
  - registration
  - residency
  - fixtures
---

# Plan declarations live only in front matter

## Context

A plan's machine-read fields used to be body labels (`**plan_id:**`, `**Main worktree branch**:`), matched with a tolerant scanner that accepted two colon spellings and skipped fenced examples. The label scanner is gone: the plan header reader takes the front matter map, and the plan schema validates it. Everything that migrates a plan or a fixture meets three recurring questions.

## Guidance

1. **One source, no fallback.** A plan without front matter refuses; a body label is never a declaration. Keep a body-label fixture only when it asserts the refusal. When a template or guide still shows a body label, change it in the same change — a reader that ignores it makes the guide worse than silent.

2. **Read the raw lexeme, not the typed value.** The parser types `true`, numbers and `null`, but a branch or an id is text. `main_worktree_branch: 5.0` must reach Git as `5.0`; the typed value is `5`. Read the entry's `rawText`, strip at most one quoted pair, and never `String(value)`.

3. **Decide by entry kind before the lexeme.** A bare `key:` and a key with a map/list child both parse; only the kind and the child presence distinguish them. `key:` alone is absent, a key with children is an invalid declaration, and an explicit `[]` or `{}` is invalid too. Folding an invalid shape into "absent" silently re-points residency at the snapshot branch.

4. **Fallback only for absence.** A missing key, an empty scalar, `null` or `~` means "not recorded" and may fall back to the recorded workflow anchor. A present but malformed declaration is a refusal with the file and line; a fallback there would admit a branch the declaration never named.

5. **Migrate fixtures through one per-package renderer.** Twenty-odd copies of the same seven-field string drift the first time a field is added. Put the renderer in the package's test-support location, import it from every migrated test, and keep a local literal only for a deliberately malformed input or an exact diagnostic line.

6. **The registration comparison is the resolver's job.** Public `plan run` derives the plan id, title and pointer from the selected document and accepts no caller title, so no supplied-title comparison can refuse it. Its internal `plan.run.register` producer does carry a required title: when the selected document has a first level-1 heading, that heading is the only title authority compared with the request (the refusal code remains `workflow.register.title-constraint`). A front-matter `title` does not participate, and a document without an H1 states no title to contradict.
7. **Goal Contract declarations are text.** `goal_contract_revision` and `goal_contract_confirmed_revision` are nonblank strings compared verbatim; numeric-looking, boolean-like or whitespace-bearing ids must be quoted so the reader decodes the same text. The stale-recovery suggestion uses the reader's scalar-quoting helper and round-trips through the real parser.
8. **The contract is one visible section with six parts.** `## Goal Contract` carries Goal, Target users, Expected behavior change, Non-goals, Success signals and Assumptions exactly once. Fenced, commented and four-space indented copies do not count; optional Markdown closing markers do not change heading identity. The first five parts require owner confirmation and revision renewal when changed; Assumptions carries author inferences and may change without renewed confirmation.
9. **Registration replay retains its original intent.** A new registration stores the canonical request beside its receipt. A retry after document deletion compares the caller, workflow kind, selected compass spelling, anchors, policy and row facts through that retained intent, not mutable live workflow anchors or rows. A bare compass selector still selects its own iteration id; only an explicit path may use the receipt-bound workflow. Missing rows use retained facts, while every readable sibling remains part of the comparison.
10. **Admission, brief and resume share one visible task trace.** `planTaskTrace` owns task heading recognition, block boundaries and `Satisfies:` ids. A task number must be unique so every admitted task has one brief and one resume unit. Criterion tables require six actual cells and a width-matching delimiter on the source row; trailing content or an escaped pipe cannot fabricate a column.
11. **Prototype confirmation is a design baseline, not merge authorization.** `visual` plans, and every plan that declares a `prototype_revision` under any surface, owe an owner-confirmed prototype revision independently of the Goal Contract; `behavioral` plans need none unless they declare one. Each scenario records criterion, contract revision, prototype revision, separate results and a local artifact. `missing` is a result, never a revision name. A stale prototype invalidates only the comparison: update the record to the declared baseline with both results `missing`, or recapture and re-judge.
12. **A named plan must be able to perform the comparison it requests.** Only a `visual` + `final` plan supplied with `--plan` owes final Scenario validation: report lint then rejects a concrete scenario prototype revision when the plan declares no `prototype_revision` or declares one the owner has not confirmed. `behavioral`, `none`, and non-final visual cadences (`sync-checkpoint`, `async-sidecar`) use their own evidence contract, so incidental Scenario prose stays prose, and lint without `--plan` remains a structural check. Explicit empty renderer values are preserved so the admission gate, not a truthy fixture default, decides validity.

## Consequences

- A plan has one declaration form and one reader; a consumer cannot disagree with another.
- Fixtures are cheap to update and a field rename is one edit per package.
- The cost is that the parser's type coercion is no longer a convenience: every consumer that needs text must ask for the raw lexeme.
