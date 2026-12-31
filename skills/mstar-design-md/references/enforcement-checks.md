# Design-System Enforcement Checks (Tier 1 & Tier 2)

Additive frontmatter keys and framework-agnostic `mstar lint --type design-md [target]` checks (CSS, HTML, JS/TS/TSX, Vue, Svelte); omitted target lints checkout-root `DESIGN.md`, absent refuses `lint.corpus.absent`.

## Additive `DESIGN.md` Frontmatter Keys

All four keys are optional and preserve Level 1-3 compatibility:

- `geometry`: optional `bodyTypography` (`{typography.<name>}` or `{ fontSize, lineHeight }`), `controlHeights` (px map), `rowHeights` (px map), `tabHeight` (px). Included in `DESIGN.dark.md` parity checks.
- `surfacePatterns`: map of canonical surface/container grammar.
- `primitiveGlobs`: non-empty glob list for primitive files enforced full-repo.
- `designSystem`: optional `fixture` (resolved `{ themes: { <theme>: { <layer>: { <token>: <value> } } } }` JSON path), `consumerRoots` (directory list), `generatedStylesheet` (excluded from consumer scans; also supplies single-file dark parity via dark selector blocks covering semantic colors without `DESIGN.dark.md`, and resolves `:root`/`var(--alias)` chains for WCAG AA contrast — unresolved pairs in `skipped[]`).
- Level 1 semantic roles: `bg-canvas`|`bg-surface`, `text-primary`|`text-secondary`|`text-muted`, `accent`, `success`|`warning`|`danger`, `body`|`emphasis`, `page-title`|`screen-title`.

Optional `.mstarc` `[config]` key: `design_system_check=<cmd>` records a repo-owned check command (surfaced by lint, never auto-executed).

## Repo-Local Consumer Skill

- `mstar harness init` seeds `.agents/skills/design-system/SKILL.md` via `writeIfAbsent` only when `DESIGN.md` or `design-system/` exists (backend/CLI gets none); `--refresh-skills` refreshes static templates (refuses symlinks).
- `mstar design-md init-skill [--project-dir <abs>] [--force]` seeds/refreshes the read-only, zero-CLI skill with `sync_commit` set to `HEAD`. When root `AGENTS.md` has `<!-- mstar:repo-skills:start/end -->` markers, only the interior refreshes with project-local `.agents/skills/*` regular directories (zero plugin skills; never `CLAUDE.md`).

## The Four `mstar lint --type design-md` Checks

1. **Bidirectional fixture sync** (`design-md.fixture.drift`, `.stale-doc-key`, `.unexpressed`): compares `designSystem.fixture` against `DESIGN.md`/`DESIGN.dark.md` including `geometry` (`control-h-*`, `row-h-*`, `tab-h`); unmapped tokens reported.
2. **Per-theme dangling CSS vars & self-cycles** (`design-md.css.dangling-var`, `.self-cycle`): scans `consumerRoots` for `var(--*)`/Tailwind `bg-(--*)` per theme, excluding `generatedStylesheet`, rejecting `--x: var(--x)` cycles.
3. **Dual-theme parity & WCAG AA contrast** (`design-md.parity.*`, `.contrast.text-aa`, `.contrast.nontext-aa`): hex and `oklch()` text pairs `>= 4.5:1`; chart/non-text fills `>= 3.0:1`.
4. **Single-source guard** (`design-md.single-source.*`): `primitiveGlobs` hard-rejected full-repo; consumers ratcheted on `--diff-base <ref>` touched lines; expired `.design-system-allowlist.json` exemptions (`{ rule, file, key, expires, approvedBy }`) fail.

## Progressive Tiers

| Tier | Setup | Active Gates |
| --- | --- | --- |
| Tier 1 | `DESIGN.md` frontmatter | Schema, parity, AA contrast, dangling `var(--*)` if `consumerRoots` set |
| Tier 2 | Tier 1 + `fixture.json` + `.agents/skills/design-system/SKILL.md` | Tier 1 + fixture sync + `primitiveGlobs` guard + `--diff-base` ratchet |
