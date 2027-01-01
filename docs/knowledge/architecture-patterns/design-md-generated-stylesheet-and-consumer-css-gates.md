---
module: design-md lint (designSystem.generatedStylesheet, consumerRoots and 4 hard checks)
date: 2026-12-31
problem_type: architecture_pattern
category: architecture-patterns
severity: high
applies_when:
  - "a design system generates its CSS tokens into a stylesheet rather than only DESIGN.md YAML frontmatter"
  - "enabling mstar lint --type design-md on a repo with consumer CSS/TSX/Vue/Svelte sources"
  - "diagnosing design-md.css.dangling-var, generated-stylesheet-missing or consumer-root-missing violations"
tags:
  - design-md
  - design-system
  - generated-stylesheet
  - consumer-roots
  - css-variables
  - dangling-vars
related_components:
  - packages/engine/src/domains/lint/design-md.ts
  - packages/engine/src/domains/lint/design-md-checks.ts
  - packages/commands/src/families/validation.impl.ts
  - skills/mstar-design-md/references/enforcement-checks.md
sync_commit: 383d0e0de034aba1dd61affa5290587af78dd70b
last_updated: 2027-01-02
affected_paths:
  - packages/engine/src/domains/lint/design-md.ts
  - packages/engine/src/domains/lint/design-md-checks.ts
  - packages/commands/src/families/validation.impl.ts
---

# Generated stylesheet resolution and consumer CSS dangling-var gates

## Context

`DESIGN.md` frontmatter is normally the token source of truth, but many design systems **generate** their CSS custom properties into a stylesheet (in this repository, `design-system/tokens.css` generated from `design-system/prototype.html`, referenced by root `DESIGN.md` frontmatter under `designSystem`). A token declared only in that generated stylesheet was invisible to checks that read only frontmatter/fixture keys — and a consumer `var(--foo)` reference to a nonexistent token failed silently at runtime in the browser (CSS drops invalid declarations). The `generatedStylesheet` + `consumerRoots` contract under the `designSystem` key in `DESIGN.md` frontmatter plus four hard lint checks close that loop.

This entry captures the path-resolution rules, per-theme token lookup and gate behavior verified in `packages/commands/src/families/validation.impl.ts` and `packages/engine/src/domains/lint/design-md-checks.ts`. Format details for all four additive keys live in `skills/mstar-design-md/references/enforcement-checks.md`.

## Guidance

### 1. Frontmatter keys and base-directory resolution

Inside `designSystem` in `DESIGN.md` YAML frontmatter (`parseDesignFrontmatter`):

- `fixture`: path to the resolved fixture JSON (`{ themes: { <theme>: { <layer>: { <token>: <value> } } } }`).
- `generatedStylesheet`: path to the generated CSS file.
- `consumerRoots`: list of consumer directories or files (a bare string is also accepted and wrapped into a one-element array by `packages/commands/src/families/validation.impl.ts`; non-string entries are filtered out).
- `primitiveGlobs` (top-level sibling of `designSystem`): primitive file globs enforced full-repo by the single-source check.

**Base directory is the directory containing `DESIGN.md` (`dir` in `packages/commands/src/families/validation.impl.ts`), not the caller's shell cwd.** In `packages/commands/src/families/validation.impl.ts`:
- `generatedAbs = path.resolve(dir, dsGenerated)`, and containment is tested with `path.relative(path.resolve(dir), generatedAbs)`. For a root `DESIGN.md` (`dir` = repo root), `design-system/tokens.css` resolves to the resolved tokens.css under the repo design directory — which is why root `DESIGN.md` declares generatedStylesheet: "design-system/tokens.css" (YAML key and value, not a file path) and `consumerRoots` entries such as `packages/cli/web-view`. If `DESIGN.md` lives in a subdirectory, declare `generatedStylesheet` and `consumerRoots` relative to that subdirectory (or absolute paths where supported — note `generatedStylesheet` is forbidden from escaping `dir`, so it must be a relative path inside `dir`).

### 2. `generatedStylesheet` path gates: no escape, no symlink, must exist, must read

Before any CSS scan runs, `packages/commands/src/families/validation.impl.ts` resolves and validates `generatedStylesheet`:

1. **Containment and symlink walk.** Compute `generatedRel = path.relative(path.resolve(dir), generatedAbs)`. It fails (`escapesDir`) if `generatedRel` is empty, exactly `..`, starts with `..<sep>`, or is absolute. Even inside `dir`, the code walks every path segment with `lstatSync` and sets `symlinked = true` if ANY segment (including intermediate directories!) is a symbolic link. Either condition emits `design-md.css.generated-stylesheet-unreadable` and sets `generatedStylesheetFailed = true`.
2. **Existence and readability.** Missing file → `design-md.css.generated-stylesheet-missing`; read failure (`readFileSync`) → `design-md.css.generated-stylesheet-unreadable`. Never swallow a read error and continue with an empty token set — that would report every legitimate token as dangling.
3. **Exclusion from the consumer walk, but inclusion as a known-token source.** `generatedStylesheetCss` (once loaded) is passed to `completenessLevel`, `knownTokensByTheme(fixture, fm, darkFm, generatedStylesheetCss)` and `checkDesignContrast(light, dark, fixture, generatedStylesheetCss)`. And `collectDesignConsumerFiles(dir, dsConsumerRoots, dsGenerated, walkDiag)` is called with `dsGenerated` as its `excludeFile` argument.

**Subtle trap in `excludeFile` comparison:** `collectDesignConsumerFiles` (in `packages/engine/src/domains/lint/design-md-checks.ts`) normalizes `excludeFile` by backslash-to-slash and stripping a leading `./`, then compares it against each walked file's `rel = path.relative(repoRoot, full)` (where `repoRoot` here is the `dir` argument). If `dsGenerated` is spelled differently from the walk's relative path (for example absolute spelling or unusual `..` segments — though `..` escaping is already rejected), exclusion can miss. Keep `generatedStylesheet` a clean canonical relative path inside `dir`, matching the relative path form the consumer walk produces, so the generated file never gets scanned as if it were a consumer.

### 3. How stylesheet tokens become known per theme (`knownTokensByTheme`)

- `parseStylesheetThemeDeclarations` (in `packages/engine/src/domains/lint/design-md.ts`) parses CSS rule blocks whose selectors match root, light-theme or dark-theme selector regexes, tracking selector specificity and source order into `declarations` plus `root`, `light` and `dark` maps (`hasDarkBlock` records whether a dark block existed). Self-referential declarations (`--x: var(--x)`) are skipped during this parse rather than treated as definitions. `effectiveStylesheetValues` / `resolveStylesheetVar` resolve `var(--*)` references through the cascade instead of assuming a flat regex match.
- `knownTokensByTheme` builds the allowed custom-property name set **per theme**: when a `fixture` is present, each theme's set comes from the fixture's theme keys (so theme-specific tokens are known only in themes that actually declare them); otherwise sets come from frontmatter naming conventions (`colors` contributes both `<name>` and `color-<name>`, spacing `spacing-<name>`, rounded `rounded-<name>`, typography `typo-<name>`, and `geometry` `control-h-*` / `row-h-*` keys — read `knownTokensByTheme` in `packages/engine/src/domains/lint/design-md-checks.ts` for the full mapping). The generated stylesheet's parsed theme declarations augment these sets, which is what lets tokens that exist ONLY in `design-system/tokens.css` (such as tokens derived from prototype CSS rules) pass consumer `var(--*)` checks without being falsely reported as dangling.
- `checkDesignContrast` also accepts `generatedStylesheetCss` so contrast pairs declared in the generated stylesheet participate in WCAG AA evaluation rather than appearing unresolved.

### 4. Consumer walk rules (`collectDesignConsumerFiles`)

- Resolves each `consumerRoots` entry against `dir` (`path.isAbsolute(root) ? root : path.join(dir, root)`).
- Missing root → `design-md.css.consumer-root-missing` violation via walkDiag.missingRoots (never silently skipped). Unreadable directories or files → `design-md.css.consumer-unreadable` via walkDiag.failures.
- Walks directories recursively with cycle protection (`visitedDirs` keyed by `realpathSync`) and skips `node_modules`, `.git`, `dist`, **all symbolic links** (files and directories), non-regular files, and any file whose extension is not a recognized consumer kind (`consumerKindOf` — CSS/HTML/JS/TS/JSX/TSX/Vue/Svelte-style sources).
- Deduplicates files by repo-relative path and returns a sorted list so findings order is deterministic.

### 5. What `scanDanglingCssVars` flags (and how comments/quotes are handled)

`scanDanglingCssVars` checks **every theme** in `themeTokens` for every referenced custom property in a consumer file:
- A reference is dangling for theme T when it is neither in T's known set NOR locally defined in that same file (`local` set collected from CSS declarations in the file, including quoted JS/TS object-style CSS declarations via `CSS_QUOTED_OBJ_DECL_RE`). That `!known.has(name) && !local.has(name)` rule per theme means a dark-only local declaration still passes a check looking only at local names — while theme-known names must exist in each theme where referenced. Violations: `design-md.css.dangling-var` (one per dangling name per theme, deduplicated by `refs` set per file).
- **Self-cycle detection** (`design-md.css.self-cycle`): a declaration whose value references its own name (`--x: var(--x)`) is CSS guaranteed-invalid; the scanner detects these separately from `local` and reports them even before reference checking. It uses comment-stripping tailored to file kind (`stripScriptComments` with quote/regex/JSX-slash awareness for scripts vs `stripNonScriptComments` for CSS/HTML) so a `//` inside an `https://` URL in a declaration value never masks a self-cycle.
- Consumer `var()` reference patterns cover both standard `CSS_REFERENCE_RE` and shorthand/`bg-(--var)` Tailwind-style forms (`CSS_SHORTHAND_RE`).

## The four hard checks of `mstar lint --type design-md`

The command returns exit code non-zero (refusal with `lint violations found`) whenever `violations.length > 0` across all four check groups — these are hard gates, not advisory markers (`lint --type design-md` emits `markers: []`):

1. **Bidirectional fixture sync** (`checkFixtureSync` when designSystem.fixture is declared): `design-md.fixture.missing` / `invalid` for unreadable or malformed fixture files; `design-md.fixture.drift`, `design-md.fixture.stale-doc-key` comparing fixture against `DESIGN.md` and DESIGN.dark.md (optional sibling dark-theme document, not present in this repo) including `geometry` (`control-h-*`, `row-h-*`, `tab-h`); `design-md.fixture.unexpressed` counts are written to stderr as non-blocking diagnostics (not pushed into `violations`). Direction rule: prototype → fixture → `DESIGN.md` — never hand-edit the fixture to silence drift.
2. **Per-theme dangling CSS vars & self-cycles** (`scanDanglingCssVars` + generated stylesheet resolution): `design-md.css.dangling-var`, `design-md.css.self-cycle`, plus the path guards `design-md.css.generated-stylesheet-missing`, `design-md.css.generated-stylesheet-unreadable`, `design-md.css.consumer-root-missing`, `design-md.css.consumer-unreadable`. Consumer `var()` scanning runs only when `consumerRoots` is non-empty OR `generatedStylesheet` is declared — and is skipped (`cssVars` left undefined) if `generatedStylesheetFailed` is true, because an unreadable generated token source makes a dangling-var verdict untrustworthy.
3. **Dual-theme parity & WCAG AA contrast** (`assertLightDarkParity` when DESIGN.dark.md (optional sibling dark-theme document, not present in this repo) exists, plus `checkDesignContrast`): `design-md.parity.*` key/value parity violations and `design-md.contrast.*` — text AA ≥ 4.5:1 (`design-md.contrast.text-aa`), non-text/chart AA ≥ 3.0:1 (`design-md.contrast.nontext-aa`), unresolved color expressions `design-md.contrast.unresolved` for opaque hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`, and `oklch()` pairs. Passing `generatedStylesheetCss` resolves tokens defined only in the generated CSS.
4. **Single-source guard** (`checkSingleSource` when `primitiveGlobs` or `consumerRoots` is non-empty): `design-md.single-source.primitive-hardcode` hard-rejected across full-repo `primitiveGlobs` matches, and `design-md.single-source.consumer-override` ratcheted on `--diff-base <ref>` touched lines for consumers. `consumerMode` distinguishes why the consumer ratchet was skipped: `"diff-base"` when the `consumerRoots` frontmatter key is non-empty and `--diff-base <ref>` is passed; `"skipped-no-diff-base"` when that key is non-empty without `--diff-base` (writes stderr note `design-md.single-source.consumer-ratchet: skipped`) — so CI consumer ratchet invocations must pass `--diff-base` to be non-vacuous; `"skipped-no-consumer-roots"` when that key is empty or absent (even with `--diff-base`, and passing `--diff-base` writes a stderr hint naming the missing frontmatter key). Exemptions live in a .design-system-allowlist.json (allowlist file name next to DESIGN.md) file next to `DESIGN.md` with entries `{ rule, file, key, expires, approvedBy }`: invalid or expired entries fail (`design-md.single-source.allowlist-invalid`, `design-md.single-source.allowlist-expired`).

Optional `.mstarc` `[config]` `design_system_check=<cmd>` is loaded via `loadMstarc` and surfaced only as payload.configuredCheck — **it is reported, never auto-executed** by lint (and a `loadMstarc` throw for unrelated config keys is caught and ignored for `configuredCheck`).

## Why This Matters

A generated CSS pipeline shifts the token source of truth from Markdown YAML to generated CSS. Without merging `generatedStylesheet` theme declarations into known tokens, either every valid generated token is falsely flagged dangling or the stylesheet is excluded from contrast/completeness checks entirely. Without resolving `generatedStylesheet` and `consumerRoots` against the `DESIGN.md` directory and guarding symlinks/escapes, lint passes vacuously from the wrong working directory.

## When to Apply

- Wiring `DESIGN.md` via `mstar lint --type design-md` in CI (pass `--diff-base` set to origin/main or the PR base for the consumer single-source ratchet).
- Adding a token layer that is generated rather than hand-written in `DESIGN.md`.
- Debugging `design-md.css.dangling-var` false positives (check whether the token is declared in `generatedStylesheet` under a selector `parseStylesheetThemeDeclarations` recognizes as root/light/dark).

## Examples

- Repo dogfood config (`DESIGN.md` lines 90–95): designSystem.generatedStylesheet = `design-system/tokens.css`, `consumerRoots` = `packages/cli/web-view` and `packages/dsh/src/panel`. Generated stylesheet resolution, contrast and dangling-var checks all read `packages/engine/src/domains/lint/design-md-checks.ts` and `packages/engine/src/domains/lint/design-md.ts`.
