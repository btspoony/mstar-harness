# @mstar-harness/engine

Morning Star harness engine — the deterministic TypeScript library behind the machine-checkable rules of the harness (paths, schemas, file-native run ledgers and verification, review workbench packets and Owner decisions, collaboration and issue lanes, review scoring, and repository/corpus lint). It is shared across `@mstar-harness/commands`, `@mstar-harness/cli`, and the host plugins (`@mstar-harness/dsh`, `@mstar-harness/omp`, and `@mstar-harness/opencode-v2`).

## Install

```bash
npm install @mstar-harness/engine
```

## Usage

```ts
import { readHarnessVersion, resolveHarnessDir } from "@mstar-harness/engine/kernel";

const version = readHarnessVersion(); // package version read from the owning manifest
```

## Scope

- Importable library only — **no `bin`**; the CLI (`@mstar-harness/cli`) wraps engine functions as thin `mstar …` subcommands and publishes them through the command registry and optional stdio MCP server.
- Subpath exports (`package.json` `exports`) cover `kernel` (paths, `.mstarc`, host/skill-tier constants, shared contracts), `run` (file-native `{RUNS_DIR}/<run-id>/` ledgers, `merge.lock` landing/archive, verification manifests, tamper locks, Steering Memos, host write gates, drift miner, and decision corpus health / decision-eval helpers), `view` (review packet discovery, `goal-contract.md` frontmatter `decisions[]` extraction, and `owner-decisions.md` receipts), `collaboration` and `issue` (the `collaboration.db` lane and `local`/`mirror`/`remote` issue and milestone operations), `review-qc` (PR review payload schema and Scoring V2 delivery scoring), `lint` (including `decisions`, `design-md`, `repo-skills`, `knowledge`, `adr`, and `specs` checks, plus diff-scoped repository checks), `artifact`, `skill-draft`, and `application`.
- There is no execution-state store or workflow coordinator domain in the engine: execution coordination is file-native through `mstar run` ledgers and Direct Contract single-track work uses no run ledger at all. The user-level `collaboration.db` lane owns issues and milestones only.
- Dependencies: `node:*` built-ins plus the runtime dependencies declared in `package.json` — `zod` (schema validation), `yaml` (YAML / front matter parsing), and Markdown/HTML parsing packages (`mdast-util-from-markdown`, `mdast-util-gfm`, `mdast-util-to-string`, `micromark-extension-gfm`, `hast-util-from-html`, `github-slugger`).
- Skill prose stays authoritative; engine exports are the machine-checkable mirror of the rules the `mstar-*` skills state.

## License

MIT — see [LICENSE](https://github.com/btspoony/mstar-harness/blob/main/LICENSE).
