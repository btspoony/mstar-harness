# @mstar-harness/engine

Morning Star harness engine — deterministic library for harness checks (version, path, status, lease, validation), shared by the installer CLI and the OpenCode plugin.

## Install

```bash
npm install @mstar-harness/engine
```

## Usage

```ts
import { readHarnessVersion } from "@mstar-harness/engine/kernel";

const version = readHarnessVersion(); // "1.8.8" — monorepo root package.json
```

## Scope

- Importable library only — **no `bin`**; the CLI (`@mstar-harness/cli`) wraps engine functions as thin `mstar …` subcommands.
- Dependencies: `node:*` built-ins plus the runtime dependencies declared in `package.json` — `zod` (schema validation), `yaml` (YAML / front matter parsing), and Markdown/HTML parsing packages (`mdast-util-from-markdown`, `mdast-util-gfm`, `mdast-util-to-string`, `micromark-extension-gfm`, `hast-util-from-html`, `github-slugger`).
- Skill prose stays authoritative; engine exports are the machine-checkable mirror of the rules the `mstar-*` skills state.

Plan rows use one workflow primary coordinator and ordinary prepare/progress/complete actions. Configuration/source metadata are revisable (the default acceptance gate is `pm-acceptance`; retired acceptance gates refuse and require re-preparing); neither sealed Assignments nor per-row identities/claims are admission requirements. Completion records Review-Once / PM Acceptance evidence (missing or imperfect PM Acceptance reports soft-land as advisory `completion.acceptance-advisory` warnings), transaction/CAS/receipts, actual iteration merge proof, standalone development delivery and the registered report-only completion policy.

## License

MIT — see [LICENSE](https://github.com/btspoony/mstar-harness/blob/main/LICENSE).
