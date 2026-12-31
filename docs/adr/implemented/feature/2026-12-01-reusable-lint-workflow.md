# ADR: Reusable lint workflow for consumer repositories

Status: implemented — the CLI exposes the corpus, profile, annotation and distribution surfaces
Date: 2026-12-01

## Problem

The lint covered code comments and document layers, and the engine already
resolved `{ADR_DIR}`, `{SPECS_DIR}` and `{KNOWLEDGE_DIR}` from `.mstarc` or a
candidate chain. None of that reached a repository that was not this one.

- `mstar lint` required an explicit target and never consulted the directory
  resolvers, so `--type adr` over a caller directory treated that directory as
  the ADR root.
- Knowledge documents had no lint type; schema validation lived behind
  `mstar lint --type compound`, whose completeness arm needs `store.db`.
- Dead links, anchors and paragraph wrapping existed only in unpublished
  `scripts/` functions with repository-hardcoded scan roots.
- mstar-only rules ran unconditionally, so a consumer that never adopted the
  methodology received findings about it.
- `--diff-base` ratcheted only `code`, so document adoption on an existing
  repository was immediately red.
- The only lint entry point in CI was inlined in this repository's `ci.yml`
  behind a selector that filtered `packages/` and `scripts/`.

## Decision

The published CLI is the only executable, and one reusable workflow is the only
distribution surface. No second package exists.

1. **Corpus resolution.** `mstar lint --type adr|specs|knowledge` without a
   target resolves the directory through `resolveAdrDir`, `resolveSpecsDir` or
   `resolveKnowledgeDir` with `create: false`, reads `.mstarc` from the checkout
   root even when no `.mstar` directory exists, and falls back to the resolver
   candidate chain. An absent or non-directory corpus refuses and names the
   declaration and every candidate tried; nothing is created.
2. **Typed entries.** `--type knowledge` validates each document's schema and
   skips `README.md`; `--type markdown` resolves links against the full tracked
   set, reports dead links, anchors and escapes-root, and puts the paragraph
   wrapping check behind `--wrap`. The implementation lives in
   `packages/engine/src/markdown-*.ts`, and its dependencies are engine runtime
   dependencies.
3. **Rule profiles.** `--profile <generic|mstar>` defaults to `generic`. Generic
   runs the comment rules, Markdown structure, frontmatter presence and fence
   balance; mstar adds ADR bucket/class, spec sections, plan quality, strategy,
   report, finding/acceptance/iteration schemas and citation checks. The matrix
   is stated in `skills/mstar-use-cli/references/checks-and-lints.md`.
4. **One ratchet.** `--diff-base` applies to every type: line-level for code,
   file-level for document findings, with a rename's destination judged through
   its `rename to` header.
5. **Annotations.** `--annotations` emits
   `::error file=…,line=…::<code> - <message>` per violation; the default
   envelope shape is unchanged and existing codes gain an optional `line` field.
6. **Distribution.** `.github/workflows/lint.yml` is a `workflow_call` entry
   with inputs `checks`, `target`, `profile`, `strict`, `version` and
   `annotations`. It pins the CLI version, validates it against the called
   workflow's own identity for a foreign caller, probes the installed CLI for
   the newer flags, and is exercised by a self-test job in this repository's
   CI. The identity comes from `job.workflow_ref` / `job.workflow_sha`, which
   name the called reusable workflow and its commit. `github.workflow_ref` /
   `github.workflow_sha` and the runner's `GITHUB_WORKFLOW_REF` /
   `GITHUB_WORKFLOW_SHA` name the caller. The release flow maintains a
   floating `v<major>` tag through `scripts/release-major-tag.ts`, leasing the
   tag object so a stale annotated tag can be repaired.

## Alternatives considered

- **A new public `@mstar-harness/lint` package.** Rejected: a second
  distribution surface to version and publish, and a second home for the same
  rules. The CLI is already a single-file bundle and is the only executable a
  workflow needs.
- **A Docker action.** Rejected: image pull and build latency for a pure Node
  bundle, with no isolation benefit a workflow runner does not already provide.
- **Only `--type code` through a thin workflow.** Rejected: the document layers
  and the markdown checks are why a consumer wants this, and the engine already
  owned the validators. What was missing was wiring, not capability.
- **Consumers copy `scripts/markdown-links.ts`.** Rejected: unpublished,
  path-hardcoded, unversioned, and requires Bun.
- **The workflow checks out mstar-harness and runs its scripts.** Rejected:
  couples consumers to this repository's layout and toolchain.

## Consequences

- The CLI bundle grows to about 5.6 MB with the Markdown parser graph. Accepted:
  the alternative is an entry that cannot be installed and run.
- A consumer must opt into `mstar` to receive methodology findings; a generic
  walk skips mstar-typed files, so automation that relied on a bare directory
  walk must pass `--profile mstar`.
- The floating `v<major>` tag is a new release obligation; a missed move makes
  `uses: …@v5` unresolvable. The release step creates the exact tag first, moves
  the major tag for stable releases only, and re-reads on a lease conflict.
- `--type markdown` reads each source once for links and once more for wrapping
  when `--wrap` is passed (tracked as a low-severity issue); the wrapping pass
  never opens a source the link scan rejected.
- The reusable workflow's end-to-end proof is the self-test job on CI and the
  first release carrying the new flags; a consumer reference becomes provable
  only after `v5` moves.

## Addendum (2026-12-31)

- **`strategy` lint is retired.** The `strategy` lint type and `STRATEGY.md` corpus were removed with no compatibility alias, so the `--profile mstar` listing in Decision item 3 no longer includes strategy checks.
- **Nine checks and the current major tag.** `.github/workflows/lint.yml` exposes nine ordered checks — `code`, `adr`, `specs`, `knowledge`, `decisions`, `repo-skills`, `design-md`, `skill`, `markdown` — and consumers call the floating `@v7` major tag. `target` applies to `code`, `design-md`, `skill`, and `markdown`; `decisions`, `repo-skills`, and `design-md` were added after the original Decision's corpus set.
- **Coordinated contract changes.** See [Verification closed loop and cross-host write gate](../../architecture/2026-12-31-verification-closed-loop-and-cross-host-write-gate.md).
