---
module: iteration-delivery
date: 2026-12-06
problem_type: workflow_issue
category: workflow-patterns
severity: medium
tags:
  - commit-boundary
  - layer-publication
  - squash
  - tree-equivalence
applies_when:
  - A reviewed feature branch contains intermediate commits that do not pass the layer's scoped boundary command.
  - A publication squash changes commit identity without changing reviewed content.
---

# Squash Red Intermediate Commits Without Losing Review Evidence

## Context

`mstar worktree check --commit-boundary` runs one scoped command from a fresh checkout of every commit in a layer range. A branch can therefore have a correct final tree and still fail publication because an intermediate commit temporarily paired a new contract with an old fixture, or introduced tests before the implementation they assert.

Rewriting history solely to make the boundary green must not silently detach the layer from its completed task reviews, plan QC or PM Acceptance.

## Guidance

1. Confirm the failure is an intermediate-commit boundary failure, not a red final tree. Run the same scoped command at the reviewed source head.
2. Create one publication source commit from the registered base containing the reviewed source tree. Do not rewrite the reviewed branch in place.
3. Prove complete tree identity between the reviewed source, the squashed source and the resulting two-parent delivery merge. Matching commit messages or diff statistics is insufficient.
4. Record the boundary failure, the squash reason and the tree-equivalence evidence with the layer's publication gates.
5. Re-run the build probe and per-commit boundary check over the final predecessor-to-layer-head range before publishing the layer ref.

The completion witness remains a real merge whose parents are the recorded base and the squashed source. Existing review evidence stays applicable only because the complete tree is unchanged.

## Why This Matters

A final-tree-only check hides broken intermediate states that bisecting, cherry-picking or partial replay can expose. A squash without equivalence proof hides a different risk: the published commit may no longer be the content that reviewers approved.

Tree identity preserves the reviewed content while giving the publication gate a bounded, green commit range.

## When to Apply

- The boundary check stops on an intermediate commit but the reviewed head passes.
- The fix is a publication-format squash rather than a product change.
- The layer already has task review, plan QC and PM Acceptance evidence.

Do not use this pattern to squash away an actual content change. A changed tree requires the normal review and acceptance path again.

## Examples

### Before

```text
base -> contract change -> fixture update -> reviewed head
       ^ boundary red at the contract commit
```

### After

```text
base -> squashed reviewed tree -> two-parent delivery merge
       ^ one green source commit, tree-identical to reviewed head
```

Record the equivalence as observable evidence:

```text
git rev-parse <reviewed>^{tree} <squashed>^{tree} <merge>^{tree}
# all three tree IDs are equal
```
