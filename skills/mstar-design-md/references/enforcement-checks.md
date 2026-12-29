# Design-System Enforcement Checks (Tier 1 & Tier 2)

Additive frontmatter keys and framework-agnostic `mstar lint --type design-md` checks (CSS, HTML, JS/TS/TSX, Vue, Svelte).

## Additive `DESIGN.md` Frontmatter Keys

All four keys are optional and preserve Level 1-3 compatibility:

- `geometry`: optional `bodyTypography` (`{typography.<name>}` or `{ fontSize, lineHeight }`), `controlHeights` (px map), `rowHeights` (px map), `tabHeight` (px). Included in `DESIGN.dark.md` parity checks.
- `surfacePatterns`: map of canonical surface/container grammar.
- `primitiveGlobs`: non-empty glob list for primitive files enforced full-repo.
- `designSystem`: optional `fixture` (resolved `{ themes: { <theme>: { <layer>: { <token>: <value> } } } }` JSON path), `consumerRoots` (directory list), `generatedStylesheet` (excluded from consumer scans).

Optional `.mstarc` `[config]` key: `design_system_check=<cmd>` records a repo-owned check command (surfaced by lint, never auto-executed).

## Repo-Local Consumer Skill

- `mstar harness init` seeds `.agents/skills/design-system/SKILL.md` via `writeIfAbsent` only when `DESIGN.md` or `design-system/` exists (backend/CLI repos get zero files).
- `mstar design-md init-skill [--project-dir <abs>] [--force]` seeds or refreshes the read-only, zero-CLI skill with `sync_commit` set to `HEAD`. When root `AGENTS.md` already has `<!-- mstar:repo-skills:start/end -->` markers, only the interior is refreshed with project-local `.agents/skills/*` regular directories (zero plugin skills; never touches `CLAUDE.md`).

## The Four `mstar lint --type design-md` Checks

1. **Bidirectional fixture sync** (`design-md.fixture.drift`, `design-md.fixture.stale-doc-key`, `design-md.fixture.unexpressed`): compares `designSystem.fixture` against `DESIGN.md` / `DESIGN.dark.md` including `geometry` (`control-h-*`, `row-h-*`, `tab-h`); unmapped tokens are counted and reported.
2. **Per-theme dangling CSS vars & self-cycles** (`design-md.css.dangling-var`, `design-md.css.self-cycle`): scans `consumerRoots` for `var(--*)` and Tailwind `bg-(--*)` per theme, excluding `generatedStylesheet`, rejecting `--x: var(--x)` cycles even with `https://` in the value.
3. **Dual-theme parity & WCAG AA contrast** (`design-md.parity.*`, `design-md.contrast.text-aa`, `design-md.contrast.nontext-aa`): opaque hex and `oklch()` text pairs `>= 4.5:1`; chart/non-text fills `>= 3.0:1`.
4. **Single-source guard** (`design-md.single-source.primitive-hardcode`, `design-md.single-source.consumer-override`, `design-md.single-source.allowlist-expired`, `design-md.single-source.allowlist-invalid`): `primitiveGlobs` are hard-rejected full-repo; consumers are ratcheted on `--diff-base <ref>` touched lines. Exemptions in `.design-system-allowlist.json` (`{ rule, file, key, expires, approvedBy }`) fail once expired.

## Progressive Tiers

| Tier | Setup | Active Gates |
| --- | --- | --- |
| Tier 1 | `DESIGN.md` frontmatter | Schema, parity, AA contrast, dangling `var(--*)` if `consumerRoots` set |
| Tier 2 | Tier 1 + `fixture.json` + `.agents/skills/design-system/SKILL.md` | Tier 1 + fixture sync + `primitiveGlobs` guard + `--diff-base` ratchet |
