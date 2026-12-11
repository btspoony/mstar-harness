---
module: iteration-delivery
date: 2026-12-07
problem_type: workflow_issue
category: workflow-patterns
severity: medium
tags:
  - delivery-tree
  - layer-publication
  - squash
  - tree-equivalence
applies_when:
  - A reviewed layer is published as one final PR tree after a source or delivery merge changes commit identity.
  - A publication squash changes commit identity without changing reviewed content.
---

# Prove Final-Tree Equivalence Without Gating Intermediate Commits

## Context

`mstar worktree verify --delivery-check` validates only the delivered PR head. It creates one temporary detached checkout and runs the caller's dependency install, build and scoped tests there. Intermediate commits are not publication gates: a commit that temporarily pairs a new contract with an old fixture does not block a green final tree.

Per-commit validation remains an explicit local diagnostic for bisect or release investigation. It is never a mandatory publication step.

Rewriting history or replacing the publication source must not detach the layer from its completed task reviews, plan QC or PM Acceptance.

## Guidance

1. Run the final-tree install/build/test command on the reviewed head before creating or advancing the layer ref.
2. When publication uses a squash or a delivery merge, create the publication source from the registered base without rewriting the reviewed branch in place.
3. Prove complete tree identity between the reviewed source, the publication source and the resulting two-parent delivery merge. Matching commit messages or diff statistics is insufficient.
4. Record the final-tree command result and tree-equivalence evidence with the layer's publication gates.
5. Re-run the build probe and final-tree check on the final delivery head before publishing the layer ref.

The completion witness remains a real merge whose parents are the recorded base and the publication source. Existing review evidence stays applicable only because the complete tree is unchanged.

## Why This Matters

The final tree is the content the PR delivers and reviewers approve. Tree identity preserves that content while avoiding redundant checkout/install/test runs for intermediate commits. A squash without equivalence proof hides a different risk: the published tree may no longer be the content that reviewers approved.

## When to Apply

- The publication source is squashed or merged while preserving the reviewed tree.
- The layer already has task review, plan QC and PM Acceptance evidence.
- A local per-commit diagnostic finds a broken intermediate state but the final tree is green.

Do not use this pattern to squash away an actual content change. A changed tree requires the normal review and acceptance path again.

## Examples

### Equivalent publication source

```text
base -> contract change -> fixture update -> reviewed head
                                      |
                                      v
base -> squashed reviewed tree -> two-parent delivery merge
```

Record the equivalence as observable evidence:

```text
git rev-parse <reviewed>^{tree} <squashed>^{tree} <merge>^{tree}
# all three tree IDs are equal
```
