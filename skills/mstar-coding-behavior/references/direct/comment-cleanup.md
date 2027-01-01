# Direct comment classification

Detail for the `/codebase-comment-cleanup` writable pack. The gate that judges the result is the shipped comment contract; this page adds no rule and changes no threshold.

## Classes

Preservation before classification: a comment with something found nowhere else at HEAD — rationale, tracked defect, public-contract obligation — is never deleted on a `Stale`/`Tautology` match alone, and leaves only once that information has a home. Multiple classes resolve by the heaviest surviving action — Decision Record > Excuse > Stale > Tautology — unless the unique information lives elsewhere. Report findings in gate vocabulary (`Substitute`, `License`, `Drift`).

| Class | Failure mode | Test | Action |
|---|---|---|---|
| Tautology | Substitute | Restates what the code, signature or types already say | Delete |
| Excuse | License | The comment or a bare label (`simplify:`, `temporary`, `TODO`) permits a hack to spread | A confirmed defect: capture it, then delete once the fix's home exists; a failed capture keeps it |
| Stale | Drift | Names a path, symbol, option or behaviour that no longer exists at HEAD, or contradicts the edited line | Delete; correct only when the contract moved and the code is right |
| Decision Record | History | A choice among real alternatives whose rationale no code, test or doc reconstructs | Move the rationale to `{ADR_DIR}`, then leave one contract pointer or delete |

The tie-break is by cause, not wording: `// temporary: keep in sync with the old parser` is an Excuse, because fixing the drift leaves the licence behind.

## Admission and anchors

A Decision Record needs a decision among real alternatives, a rationale with no other home, and a lifetime beyond the change. A mechanical edit, a local rationale the code already shows, and an already recorded decision are exempt.

Every surviving comment carries a machine-resolvable anchor: a bounded marker, a contract pointer resolving at HEAD, `@generated`, or a ticket-opening `TODO`. A comment without one is a deletion target, never kept by a `note:`/`why:` rewrite; the pass adds no prefix.

**Scope.** The gate covers non-documentation comments; the language-scoped declaration doc-block exemption and negative controls (local function/method bodies, plain statements, `.ts` `///`) live in `references/comments.md` § MUST, one authority. A stale docstring is corrected, not deleted.

## Order of operations

1. **Write the home first** — the ADR, or the issue capture an Excuse needs; the capture stands whether or not the fix lands here.
2. **Delete second** — only once information that exists nowhere else has a home; a failed capture keeps the comment.
3. **Verify third** — the changed-lines ratchet reports the batch's lines clean before it is called done.

Never delete a Decision Record whose home does not yet exist. Never edit inside an `@generated` block; report the defect against the generator.

## Batch and measurement

One bounded batch per pass — one subsystem or one path — because a repository-wide diff cannot be reviewed line by line. The batch adds no prefix and leaves the rest of the corpus standing.

Record the whole-tree `unclassified comments: <n>` count per code root before the pass with the repository's canonical lint commands, then after; the per-root difference is the `unclassified-comment net change`, quoted with its command and commit. It mixes deletions with reclassification, so it is not a deletion count. Never estimate from diff size or a sample; a scope the linter cannot count is `unmeasured` with the reason.

## Non-goals

Rewording until it passes while the false content stays; changing gate thresholds or the ratchet range.

## Direct stop path

A direct writable unit cannot capture issues. When an Excuse, Decision Record or other mandatory preservation needs capture, stop that item before any deletion, keep the comment and its evidence, and return a capture handoff — `path:line`, reason, proposed issue text — to the caller. Lead capture is unchanged.
