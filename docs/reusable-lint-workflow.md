# Reusable CI lint workflow

A consumer repository can run the Morning Star lint checks without installing
the CLI locally. Add one caller job that references
`btspoony/mstar-harness/.github/workflows/lint.yml@v7`. The called workflow
checks out the consumer repository, installs the pinned
`@mstar-harness/cli` release, and runs the selected checks.

The authoritative input and command contract is
[`.github/workflows/lint.yml`](../.github/workflows/lint.yml).

## What the workflow does

- Validates `checks`, `version`, and `profile`, and rejects a blank or `.`
  `skill` target before it installs anything.
- After installation, the `skill` step requires `<target>/SKILL.md` to exist
  and lints exactly that file.
- Checks out the caller with full Git history and sets up Node 24.
- Installs the exact CLI release named by `version`.
- Runs each selected check once, in a fixed order, and fails on the first
  failing check.
- Emits GitHub Actions annotations when `annotations` is enabled and the
  installed CLI supports them.

## What the workflow does not do

- It does not run tests, builds, formatters, or auto-fixes.
- It does not install the consumer project's dependencies.
- It does not choose checks automatically or create missing corpus directories.
- It does not modify or publish the consumer repository.

## Prerequisites

- The consumer repository must be able to call the public reusable workflow.
- The caller must grant `contents: read`; the example below does this at
  workflow level.
- Select only checks whose targets or corpora exist in the consumer checkout.
- Use the exact published CLI release that matches the workflow ref. A
  floating major ref such as `@v7` moves when a new stable release ships.
- The workflow supplies its own Ubuntu runner, checkout, and Node setup. The
  caller does not add a checkout step or install the CLI.

## Complete caller workflow

This example runs on pull requests and pushes. It uses the CLI version shown in
the repository's current documented example. Before copying it, confirm the
exact release currently pointed to by `v7` and use that version if `v7` has
moved.

```yaml
name: Lint

on:
  pull_request:
  push:

permissions:
  contents: read

jobs:
  lint:
    uses: btspoony/mstar-harness/.github/workflows/lint.yml@v7
    with:
      checks: code,markdown
      version: 7.0.0
```

`uses:` belongs on the job, never on a step. `checks` and `version` are the
only required inputs. Add other inputs from the reference below as needed.

## Version and floating-tag contract

`version` is an exact published `@mstar-harness/cli` version: `X.Y.Z` or a
prerelease `X.Y.Z-<ident>`. Do not prefix it with `v`, and do not use `latest`
or a range.

For a foreign caller, the workflow reads the called workflow identity from
`job.workflow_ref` and `job.workflow_sha`. It verifies that `v<version>` exists,
fetches that tag, and fails when the tag's peeled commit differs from
`job.workflow_sha`. The guard does not directly compare version age or
prerelease status. An older version normally fails because its tag points at
another commit, while multiple tags on the same commit can pass.

The release flow creates the exact `vX.Y.Z` tag first and moves `v<major>` only
for stable releases. As a policy, `@v7` should track the current stable
release. To pin a prerelease, use its exact prerelease workflow ref with the
matching `version`.

## Inputs

| Input | Required | Default | Type | Constraint |
|-------|----------|---------|------|------------|
| `checks` | yes | none | string | Non-empty comma-separated subset of `code`, `adr`, `specs`, `knowledge`, `decisions`, `repo-skills`, `design-md`, `skill`, `markdown`, `verify-doctor`. Surrounding whitespace is ignored, duplicates are removed, and physical newlines are rejected. |
| `version` | yes | none | string | Exact published CLI version, `X.Y.Z` or `X.Y.Z-<ident>`, with no `v` prefix or range. `v<version>` must resolve to the called workflow commit. |
| `profile` | no | `generic` | string | Must be `generic` or `mstar`. |
| `target` | no | `.` | string | Used only by `code`, `design-md`, `skill`, and `markdown`. For `skill`, pre-install validation rejects blank or `.`, and the later skill step requires `<target>/SKILL.md` after installation. |
| `strict` | no | `false` | boolean | `false` lints the change against the merge base; `true` lints the whole selected corpus. |
| `annotations` | no | `true` | boolean | Emits one `::error` annotation per violation when the pinned CLI supports `--annotations`. |

## Choosing checks and command shapes

Use `code` for source comments, `markdown` for Markdown links and structure,
and `adr`, `specs`, `knowledge`, or `decisions` only when the consumer has that
corpus. `checks` has no default: every check is opt-in, including the three
project-corpus and skill checks added after the base set — `decisions` for a
decision corpus, `repo-skills` for `.agents/skills/` plus the root `AGENTS.md`
skill index, and `design-md` for `DESIGN.md` design tokens and design-system
checks. Use `skill` to lint one `SKILL.md`; it is not a directory-of-skills
check, whereas `repo-skills` checks every project-local `.agents/skills/*/SKILL.md`.
Opt-in `verify-doctor` checks the project's discovered `verify-<app>` pack.

Selected checks always run in this order, regardless of their order in
`checks`:

1. `code`
2. `adr`
3. `specs`
4. `knowledge`
5. `decisions`
6. `repo-skills`
7. `design-md`
8. `skill`
9. `markdown`
10. `verify-doctor`

The workflow runs these command shapes:

| Check | Command |
|-------|---------|
| `code` | `mstar-harness lint <target> --type code` |
| `adr` | `mstar-harness lint --type adr` |
| `specs` | `mstar-harness lint --type specs` |
| `knowledge` | `mstar-harness lint --type knowledge` |
| `decisions` | `mstar-harness lint --type decisions` |
| `repo-skills` | `mstar-harness lint --type repo-skills` |
| `design-md` | `mstar-harness lint <target> --type design-md` |
| `skill` | `mstar-harness lint <target>/SKILL.md --type skill` |
| `markdown` | `mstar-harness lint <target> --type markdown` |
| `verify-doctor` | `mstar-harness verify doctor` |

The workflow appends `--profile <profile>` when the installed CLI advertises
it, `--diff-base <base>` when `strict` is `false`, and `--annotations` when
`annotations` is `true` and the CLI advertises it. `decisions` and
`repo-skills` use `--diff-base` to keep findings and markers for rows whose
path is under a touched directory while corpus-wide structural rules always
block; `verify-doctor` receives none of those flags and discovers the pack
under the checkout root. The first failing check fails the job; later checks
do not run.

A corpus the consumer does not have is an ordinary failure, not a skipped
check. Remove that check from `checks` or add the corpus before enabling it.
For `decisions` and `repo-skills`, a stale `sync_commit` (`decisions.sync-commit-stale`,
`repo-skills.sync-commit-stale`) is reported as a non-blocking advisory warning/marker
(exit `0` when nothing else fails), while a missing or unreachable `sync_commit` and
missing core decision files remain hard violations (exit `1`). For `knowledge`, a
missing explicit repository path on a changed line is an advisory
`compound.reference-missing` marker without `--diff-base`, and because the
workflow passes `--diff-base <base>` in non-`strict` mode, a missing explicit
repository path on a changed line escalates to a blocking violation and fails
the `knowledge` check.

## Repository ratchets (direct checks)

These checks are repository-maintainer gates, not reusable `lint.yml` inputs.
Run them directly with the built CLI when the repository adopts the matching
configuration:

| Check | Command |
|-------|---------|
| `test-hygiene` | `mstar-harness lint --type test-hygiene --diff-base <base>` |
| `locked-paths` | `mstar-harness lint --type locked-paths --diff-base <base>` |
| `arch-boundary` | `mstar-harness lint --type arch-boundary --diff-base <base>` |
## Corpus setup

The `adr`, `specs`, `knowledge`, `decisions`, and `repo-skills` workflow steps do
not pass `target` to the CLI (`repo-skills` inspects `.agents/skills/` and root
`AGENTS.md` from the checkout). Corpus checks resolve their directories from the
consumer checkout root, reading `.mstarc` there even when the repository has no
`.mstar` directory.

A `.mstarc` declaration is authoritative and resolves relative to the file
that contains it:

```ini
[config]
adr_dir=docs/adr
specs_dir=docs/specs
knowledge_dir=docs/knowledge
decisions_dir=docs/decisions
```

Declare only the corpora the repository uses. Without a declaration, the CLI
tries these standard directories in order and uses the first non-empty one:

| Check | Candidate directories |
|-------|-----------------------|
| `adr` | `.agents/adr/`, then `docs/adr/` |
| `specs` | `.agents/specs/`, then `docs/specs/`, then `specs/` |
| `knowledge` | `.agents/knowledge/` |
| `decisions` | `.agents/decisions/`, then `docs/decisions/` |

A declared path is not replaced by the fallback chain. If no corpus directory
resolves, or the resolved path is not a directory, the check fails and names
the declaration or candidates it tried. Nothing is created.

For `skill`, set `target` to one directory that contains `SKILL.md`, for
example `target: skills/my-skill`. The workflow lints exactly that file.

## Documentation-only repositories

A repository that only wants its documentation judged does not need a build
step. Set `checks: adr,specs,markdown`, `profile: mstar`, and a `target` for the
`markdown` check (for example `target: docs`) — `target` is optional for `adr`
and `specs`, which resolve their corpora, but the `markdown` arm walks the
directory it is given:

```yaml
jobs:
  lint:
    uses: btspoony/mstar-harness/.github/workflows/lint.yml@v7
    with:
      checks: adr,specs,markdown
      profile: mstar
      target: docs
      version: 7.0.0
```

The workflow lints the ADR tree, the specs tree, and the Markdown under
`target` with the CLI it installs, and never runs a project build. Add one
`markdown` source per tree only by running the check once per tree yourself;
a single caller job gates the one `target` it names.

The three checks share the `lint.*.version-pin` rule: a narrative document must
not copy a version a manifest owns (an exact pin, a caret/tilde range, a cohort
line, a resolved patch or a toolchain floor), and names the machine source
instead — `package.json#engines` for the JS runtimes, `rust-toolchain.toml` /
`Cargo.toml#rust-version`, `go.mod` or `pyproject.toml` for the others. Four
contexts are excluded deliberately, because the digits there are numbers and not
copied versions: a `§`/clause reference, a standard's own designation (`WCAG`,
`RFC`, `ISO`), a manually numbered heading's leading number, and a document's
own `version` field.

Two exemption classes are reported as notices rather than judged: archived ADR
history — any document inside the resolved ADR tree's `archived/` bucket, found
from the `.mstarc` `adr_dir` (or the resolved default tree) rather than from a
literal path segment, so a renamed ADR directory still exempts it — and a
document carrying the frozen marker `version-pin-exempt: observed-environment`.

There is no silent grandfathering. A repository migrating an existing corpus
commits the explicit legacy set at `scripts/version-pin-baseline.json` — one
row per existing claim, `{ file, line, claim, category }`, with a repo-relative
`file`. The lint reports those rows as `version-pin-migration` notices and
passes them; any claim text and category outside the set fails. The row is an
identity, not a line number, so a moved sentence keeps its status while an
edited claim becomes new — and a document that repeats one of its own recorded
claim texts passes, which is the deliberate cost of not keying on lines.
Migrating a claim deletes its row in the same change, so the set only shrinks.
A row that no longer matches any claim in a document the current target reads is
**stale** and fails with `lint.version-pin-baseline-stale`: a claim that was
migrated and then reintroduced cannot ride an old row. All three checks apply it
— `adr`, `specs`, and the `markdown` arm over every source its target reads —
and a document the run skips (a released changelog, `.changes/**`, a source the
target does not include) is not judged for staleness either. Rows for files
outside the target are therefore still not judged, so per-tree invocations stay
independent and each one passes on its own. A repository without the file has an
empty set, so every pin fails — which is the intended starting state.

Name one directory per `markdown` invocation: the arm takes a single target, so
a repository gating several trees runs it once per tree (this repository runs
`docs`, `skills` and `packages`). Root-level single files are not reachable that
way; either move them into a gated tree or accept that their baseline rows stay
an audit snapshot.

## Rule profiles

| Profile | Behavior |
|---------|----------|
| `generic` | Default for consumer repositories. Runs comment rules, Markdown structure, frontmatter presence, and fence balance without requiring the Morning Star methodology. |
| `mstar` | Adds Morning Star methodology rules for ADR buckets, spec skeletons, plan quality, skill frontmatter contracts, and provenance citations, and enables the mstar-only document types (`plan`, `report`, `finding`, `acceptance`, `iteration`, `provenance`), which are refused or skipped under `generic`. Use it when the repository adopts the harness corpus conventions. |

If the pinned CLI does not advertise `--profile`, the workflow runs without
the flag and emits a notice. In that case a requested `mstar` profile is not
applied; upgrade the CLI and workflow ref together when the profile is
required.

## Diff-base versus strict mode

With the default `strict: false`, the workflow takes the first nonempty pull
request base, merge-group base, or push `before`. An absent, all-zero, or
unreachable candidate falls back to `origin/<default branch>` (`main` when the
default-branch field is empty). That branch point determines what a new-branch
push is judged against. The workflow passes the resulting merge base as
`--diff-base` to every selected lint check. Code findings are line-level;
document findings are file-level. `knowledge` and `design-md` scope
changed-line checks by the diff; `decisions` and `repo-skills` keep findings
and markers for rows whose path is under a touched directory, drop findings
and markers for other rows, and always retain structural corpus rules.
`verify-doctor` is not diff-scoped. The repository's own `ci.yml` passes
`--diff-base` only to `design-md` and `knowledge`; its `decisions` and
`repo-skills` jobs therefore run whole-corpus validation, while the reusable
`lint.yml` passes the flag to both in non-strict mode.

With `strict: true`, the workflow does not resolve a base and does not pass
`--diff-base`. Each selected check judges its whole target or corpus, so
pre-existing findings can fail the job.

The called workflow always checks out with `fetch-depth: 0`. Diff mode needs
that full history to resolve the merge base; strict mode does not need a merge
base but uses the same checkout. If diff mode cannot resolve a base, restore
the required history and default branch, or choose `strict: true` only when a
whole-corpus check is intended.

## Annotations and older CLIs

`annotations` defaults to `true` in this workflow, although the CLI's own
`--annotations` flag is opt-in. When supported, the flag emits one
`::error file=<path>,line=<n>::<code> - <message>` workflow command per
violation. A violation without a line does not get an invented line number.
Set `annotations: false` to restore the CLI's plain output.

During installation, the workflow probes `mstar-harness lint --help`. If the
pinned CLI does not advertise `--annotations` or `--profile`, it emits a
`::notice` and runs without that flag. The lint still runs, but the missing
annotation or profile behavior is downgraded. Upgrade `version` and the
workflow ref together to a release that advertises the needed capability.

## Troubleshooting

| Symptom | Cause | Recovery |
|---------|-------|----------|
| `lint.yml was called at ... but v<version> is tagged at ...` | The caller ref and `version` do not resolve to the same commit. | Set `version` to the exact release currently pointed to by the referenced tag. For `@v7`, update it when `v7` moves. |
| `v<version> is not a published tag` | The exact CLI release tag does not exist. | Use a published exact version; do not use `latest`, a range, or an unpublished release. |
| A corpus check cannot resolve its directory | The selected corpus is missing or `.mstarc` points at a missing path. | Add the corpus, declare the correct `adr_dir`, `specs_dir`, `knowledge_dir`, or `decisions_dir`, or remove that check from `checks`. |
| `checks must be a subset of ...` | A name is unsupported, the list is empty, or it contains a physical newline. | Use a non-empty comma-separated subset of `code`, `adr`, `specs`, `knowledge`, `decisions`, `repo-skills`, `design-md`, `skill`, `markdown`, `verify-doctor`. |
| A notice says the CLI does not advertise `--profile` or `--annotations` | The pinned CLI predates that capability. | Upgrade the CLI version and workflow ref together, or accept the documented downgrade. |
| `the called workflow identity is empty` | `job.workflow_ref` or `job.workflow_sha` was unavailable. | Check GitHub runner/context compatibility. Do not substitute `github.workflow_*` or `GITHUB_WORKFLOW_*`; those name the caller. |
| A same-repository call says the version/ref check is skipped | The self-test calls `./.github/workflows/lint.yml` at an unpublished PR head. | This is expected for the repository's self-test. It is not evidence that a foreign caller has been runtime-proven. |
| `no merge base resolves for lint` | Diff mode could not find a reachable comparison base. | Ensure the checkout has full history and the default branch is available, or intentionally use `strict: true` for a whole-corpus run. |
| `skill needs a target naming one skill directory that contains SKILL.md` | `target` is `.`, blank, or does not point at one skill directory. | Set `target` to the concrete directory containing the `SKILL.md` to lint. |
| Lint output has no GitHub annotations | `annotations` is false, or the pinned CLI lacks `--annotations`. | Enable `annotations` and use a CLI release that advertises the flag. |

## Maintainer and release note

The distribution and version/tag decision is recorded in the
[reusable lint workflow ADR](adr/implemented/feature/2026-12-01-reusable-lint-workflow.md).
The release flow creates the exact `v<version>` tag first, then moves the
floating major tag for stable releases under a lease; prereleases do not move
the major tag.

The same-repository CI self-test proves only that `job.workflow_ref` and
`job.workflow_sha` are nonempty and that the same-repository branch skips the
version/ref comparison. The foreign-caller tag lookup, fetch, and SHA comparison
remain unverified pending post-release external-caller verification.
