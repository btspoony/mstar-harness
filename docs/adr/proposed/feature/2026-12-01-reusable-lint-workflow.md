# ADR: Reusable lint workflow for consumer repositories

Status: proposed — the capability is designed but no CLI wiring or workflow exists yet
Date: 2026-12-01
Scope: `mstar lint`, `.github/workflows/lint.yml`, rule profiles

## Problem

The lint covers code comments and eight document layers, and the engine already
resolves `{ADR_DIR}`, `{SPECS_DIR}` and `{KNOWLEDGE_DIR}` from `.mstarc` or a
candidate chain. None of that reaches a repository that is not this one.

- `mstar lint` requires an explicit target and never consults the directory
  resolvers, so `--type adr` over a caller directory treats that directory as
  the ADR root (measured: `.git` and `docs` reported as unknown buckets).
- Knowledge documents have no lint type. Schema validation lives behind
  `compound validate`, whose completeness arm needs `store.db`.
- Dead links, anchors and paragraph wrapping exist only in unpublished
  `scripts/` functions with repository-hardcoded scan roots.
- mstar-only rules (ADR buckets and classes, spec sections, ephemeral
  citations) run unconditionally, so a consumer that never adopted the
  methodology receives findings about it.
- `--diff-base` ratchets only `code`; every document type reports its whole
  corpus, so adoption on an existing repository is immediately red.
- The only lint entry point in CI is inlined in this repository's `ci.yml`
  behind a selector that filters `packages/` and `scripts/`.

A consumer therefore either re-implements checkout depth, merge-base
resolution, version pinning and file selection, or copies unpublished scripts.

## Proposal

One reusable workflow, `.github/workflows/lint.yml` with `on: workflow_call`,
backed by the published CLI. No second distribution package.

1. **Corpus resolution.** When `--type adr|specs|knowledge` is given without a
   target, `mstar lint` resolves the directory through `resolveAdrDir`,
   `resolveSpecsDir` or `resolveKnowledgeDir` with `create: false`, reading
   `.mstarc` from the checkout root even when no `.mstar` directory exists, and
   falling back to the resolver candidate chain. An absent corpus is reported
   as absent, never created and never `ok`.
2. **Typed entries.** `--type knowledge` is added (document schema only;
   catalog completeness stays out). `--type markdown` exposes the existing
   `checkMarkdownLinks` and the wrapping rule through the published package,
   with the owning package declaring the dependencies the implementation uses.
3. **Rule profiles.** A `generic | mstar` profile selects rule sets; `generic`
   emits no mstar-only codes (ADR bucket or class, spec section, ephemeral
   citation).
4. **One ratchet.** `--diff-base` applies the same changed-line semantics to
   every type, not only to `code`.
5. **Annotations.** An opt-in output mode emits
   `::error file=…,line=…::<code> - <message>` alongside the unchanged
   envelope.
6. **Distribution.** The reusable workflow pins a CLI version and checks it
   against the ref it was called from; the release flow either maintains a
   floating major tag or documents patch pinning as the supported form.

## Alternatives considered

- **A new public `@mstar-harness/lint` package.** Rejected: a second
  distribution surface to version and publish, and a second home for the same
  rules. The CLI is already a single-file bundle and is the only executable a
  workflow needs.
- **A Docker action.** Rejected: image pull and build latency for a pure Node
  bundle, with no isolation benefit a workflow runner does not already provide.
- **Only `--type code` through a thin workflow.** Rejected: the document layers
  and the markdown checks are why a consumer wants this, and the engine already
  owns the validators. What is missing is wiring, not capability.
- **Consumers copy `scripts/markdown-links.ts`.** Rejected: unpublished,
  path-hardcoded, unversioned, and requires Bun.
- **The workflow checks out mstar-harness and runs its scripts.** Rejected:
  couples consumers to this repository's layout and toolchain.

## Acceptance criteria

- An external repository adds one caller workflow and can run `code`, `adr`,
  `specs`, `knowledge`, `skill` and `markdown`.
- A repository with `.mstarc` resolves the declared directories; one without it
  resolves the candidate chain; neither has directories created for it, and no
  absent corpus reports `ok`.
- The `generic` profile produces no mstar-only code.
- Every lint type honours `--diff-base`: a new file and a modified file are
  judged, an untouched file reports nothing.
- Annotation mode emits per-violation workflow commands; default output is
  unchanged.
- The packed-consumer check installs the tarball and runs `--type markdown`.

## Risks

- **Bundle growth.** mdast, hast, github-slugger and yaml move into the CLI
  bundle. Accepted: the alternative is an entry that cannot be installed and
  run.
- **Methodology bleed.** Specs and ADR rules encode mstar skeletons, so a
  consumer can be told its documentation is wrong for not following a
  methodology it never adopted. Mitigated by profiles and the unified ratchet;
  `mstar` is an explicit opt-in.
- **Tag surface.** A floating `v5` tag that moves is a new release obligation;
  if it is missed, `uses:` fails to resolve. Mitigated by a release step and a
  workflow-side ref/version check.
- **Public type surface.** Adding `knowledge` and `markdown` and gating
  mstar-only types is an interface commitment; the workflow whitelist is its
  enforcement surface.

## Delivery shape

The gaps captured in the issue store ship as four plans in one iteration, split
by write domain and exposure surface rather than by issue count.

| Plan | Scope | Size | Depends on |
|---|---|---|---|
| P1 | corpus resolution for adr, specs and knowledge; no side-effect directories; uniform diff-base ratchet | L | — |
| P2 | knowledge and markdown entries; runtime dependencies | L | P1 |
| P3 | generic and mstar rule profiles | M | P2 |
| P4 | annotations, reusable `workflow_call` entry, consumer type whitelist, floating major tag and its release step | M | P2 |

The earlier six-way split merged the ratchet into corpus resolution because both
edit the same target/changed path in `validation.ts`, and merged annotations
into distribution because both are consumer-facing surfaces. P1 and P2 stay
serial; P3 and P4 write different packages and may overlap after P2.

The floating tag is a release-flow change, not only a workflow reference: the
`Create + push tag` step in the `release` job of `.github/workflows/release.yml`
currently creates the exact tag and exits when it exists. P4 splits that step so
a stable release also force-updates `v<major>`, prereleases leave it untouched,
and a rerun repairs a stale major tag without recreating the exact one.
