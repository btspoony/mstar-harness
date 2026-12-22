# Attribution

<!-- version-pin-exempt: observed-environment -->

Third-party provenance for Morning Star harness assets. Runtime skill files stay link-free; this file is the single place for external-source attribution.

## `mstar-audit`

- Workflow, audit playbook, and finding format adapted from the [improve](https://github.com/shadcn/improve) skill (MIT, © shadcn).
- Security deep-dive methodology (`skills/mstar-audit/references/security-review.md`) synthesized from public security-review skills — [getsentry/skills](https://github.com/getsentry/skills), [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill), [openai/skills](https://github.com/openai/skills), [github/awesome-copilot](https://github.com/github/awesome-copilot), [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) — informed by OWASP guidance. OWASP Cheat Sheet Series is CC BY-SA 4.0; concepts synthesized, not copied.
- Review-process hardening (`pr-review.md` input modes, sizing, and evidence rules; `audit-playbook.md` simplify and dependency discipline; `codebase-audit.md` behavior-preservation gates; `finding-format.md` structural remedies) synthesized from public code-review skills — [mattpocock/skills](https://github.com/mattpocock/skills) code review (originating-spec discovery, standards lens, smell baseline; MIT), [getsentry/skills](https://github.com/getsentry/skills) code review (change-shape escalation; Apache-2.0), [vercel-labs/open-agents](https://github.com/vercel-labs/open-agents) code review (input modes, sizing, certainty/style guards, tone; MIT), [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) code-review-and-quality (sizing, structural remedies, presumptive classes, dependency discipline) and code-simplification (Chesterton's Fence, over-simplification guards; MIT).
- Test-audit methodology (`skills/mstar-audit/references/test-audit.md`) — value bar, authoring gate, junk patterns, retention bar, candidate-evidence fields, campaign lanes — adapted from the [openclaw/openclaw](https://github.com/openclaw/openclaw) `test-audit` skill.
- Agent-artifact review (`skills/mstar-audit/references/agent-artifact-review.md`) distilled from [SlowMist Agent Security](https://github.com/slowmist/slowmist-agent-security) (MIT, © SlowMist, v0.1.2), with MCP coexistence lenses (tool-description injection, name collision, cross-MCP induction, post-session persistence, auto-approve / hidden invocation, sampling context) from the [SlowMist MCP Security Checklist](https://github.com/slowmist/MCP-Security-Checklist) (MIT, © 2025 SlowMist Team), and re-review / integrity plus key-custody questions from the [OpenClaw Security Practice Guide](https://github.com/slowmist/openclaw-security-practice-guide) (MIT, 2026). OpenClaw-specific install paths, nightly-audit playbooks, red-team validation procedures, and "when in doubt, treat as a red line" are not adopted. Morning Star retains its exploitability bar, HIGH-confidence-only findings, severity anchors, and finding format. On-chain AML, social-share product review, the upstream 4-level REJECT rating scale, and the "false negative > false positive" principle are not adopted.

- Model-fit audit (`skills/mstar-audit/references/model-fit-audit.md`, `prompt-audit.md`, `harness-audit.md`, and the PR `model-fit` lens) synthesized from Anthropic's [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/) and the [claude-api](https://github.com/anthropics/skills/tree/main/skills/claude-api) `prompt-audit` / `harness-audit` guides. Morning Star retains its own read-only, finding, capture, carrier-ladder and ablation contracts; vendor-specific model IDs, request values, path-safety boilerplate and edit authorization are not adopted.

## `mstar-roles`

- The Overdesign Judge Lens (`skills/mstar-roles/references/qc-specialist/overdesign-judge.md`) — frozen two-path/refusal-quality/ordering/fault-tolerance rules, the four judgment criteria (OD-J-*), and the three worked judgments — distilled from this repository's over-design audit program (public issues #340, #341, and #365 with their comment threads, 2026-10). The lens itself is link-free and self-contained; those issues are provenance only, not runtime dependencies.

## `mstar-harness-core`

- The "核心研发守则" (core engineering rules) — seven global engineering invariants: no backward-compatibility layers, simplest implementation, layered growth on a working product, modularity with separated concerns, established well-maintained libraries over reimplementation, existing project dependencies before new packages, and long-term architectural decisions — adapted from a post by Marcos Hernanz ([@MarcosHernanz](https://x.com/MarcosHernanz/status/2083954734487212511) on X).

## `mstar-design-md`

- Layout & interaction defaults (`skills/mstar-design-md/references/layout-discipline.md`, spec §2.10) adapted from Zachary Zhang's frontend design rules ([ai-frontend-design-rules](https://zacharyzhang.com/blog/ai-frontend-design-rules)): surface nesting, explanatory copy, the neutral-to-accent area budget, icon framing, intent-reveal, and safe-triangle menus. Morning Star keeps the composition rules as overridable defaults and records overrides with their reason; the post's font choice, hex values, icon library, and five-module prompt format are not adopted.

## Ponytail distillation

Selected decision guidance adapted from [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail/tree/9b58c1ffb790c075ca32e70a89cf1d80588f4abf), pinned at `9b58c1ffb790c075ca32e70a89cf1d80588f4abf` (MIT, Copyright (c) 2026 DietrichGebert).

| Source skill and sections | Target surfaces | Adaptation |
| --- | --- | --- |
| [`skills/ponytail/SKILL.md`](https://github.com/DietrichGebert/ponytail/blob/9b58c1ffb790c075ca32e70a89cf1d80588f4abf/skills/ponytail/SKILL.md) — Before you write; The smallest complete change; closing disclosure | `skills/mstar-coding-behavior/SKILL.md`; `skills/mstar-roles/references/fullstack-dev-shared.md`, `frontend-dev.md`, `ops-engineer.md` | Affected consumers/tests/fixtures/configuration/exports and data risks; first-working reuse ladder; readable minimal solutions; preserved safeguards on moves; complete integration and concise actual-check/unchecked-risk reporting. Role references apply these decisions to API/data boundaries, house UI components, and operational recovery. |
| [`skills/ponytail-audit/SKILL.md`](https://github.com/DietrichGebert/ponytail/blob/9b58c1ffb790c075ca32e70a89cf1d80588f4abf/skills/ponytail-audit/SKILL.md) — Map first; Look for; Check before you report | `skills/mstar-audit/SKILL.md`; `skills/mstar-audit/references/audit-playbook.md`, `finding-format.md`, `codebase-audit.md` | Expected-load and entry-to-write/output reasoning, concurrency/growth risks, meaningful missing-test evidence, responsibility-based splits, concrete reachable cases, bounded decisions, and minimal structural remedies; full-audit prompts hand off the canonical rules and finding template to isolated seats. |
| [`skills/ponytail-review/SKILL.md`](https://github.com/DietrichGebert/ponytail/blob/9b58c1ffb790c075ca32e70a89cf1d80588f4abf/skills/ponytail-review/SKILL.md) — Understand first; Look for; Check before you report | `skills/mstar-audit/SKILL.md`; `skills/mstar-audit/references/audit-playbook.md`, `finding-format.md`, `pr-review.md`; `packages/engine/src/prreview.ts` | Apply connected-flow/caller reasoning and the shared load, evidence, and smallest-fix guidance to changed interfaces within existing review scope; generated PR-seat prompts hand off the canonical investigation rules and concern lenses. |

This is a distillation into existing rule owners, not an imported runtime skill. Morning Star retains its `simplify:` marker, library policy, role presets, authorization, read-only audit boundaries, and report/severity contracts. Upstream mode switches, command/debt ecosystem, whole-tree search mandates, finding caps, report/verdict formats, and savings metrics are not adopted.

### Upstream MIT notice

The following [upstream LICENSE](https://github.com/DietrichGebert/ponytail/blob/9b58c1ffb790c075ca32e70a89cf1d80588f4abf/LICENSE) notice applies to the adapted material above:

```text
MIT License

Copyright (c) 2026 DietrichGebert

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## pstack verbatim imports and distillation

Bundled auxiliary skills and Layer 3 distillations derived from [cursor/plugins — `pstack`](https://github.com/cursor/plugins/tree/aa9d1dfe/pstack), pinned at `aa9d1dfe` (MIT, Copyright (c) 2026 Lauren Tan).

### Bundled auxiliary skills

| Upstream skill | Target surface | Mode |
| --- | --- | --- |
| `pstack/skills/bro` | `skills/bro/SKILL.md` | Verbatim import (non-runtime-entry auxiliary asset) |
| `pstack/skills/ketchup` | `skills/ketchup/SKILL.md` | Verbatim import (non-runtime-entry auxiliary asset) |
| `pstack/skills/reframe` | `skills/reframe/SKILL.md` | Verbatim import (non-runtime-entry auxiliary asset) |
| `pstack/skills/sharpen` | `skills/sharpen/SKILL.md` | Verbatim import (non-runtime-entry auxiliary asset) |
| `pstack/skills/technical-writing` | `skills/technical-writing/SKILL.md` | Verbatim import (non-runtime-entry auxiliary asset) |
| `pstack/skills/unslop` | `skills/unslop/SKILL.md` | Verbatim import (non-runtime-entry auxiliary asset) |
| `pstack/skills/why` | `skills/why/SKILL.md` | Adapted import (non-runtime-entry auxiliary asset; description routes runtime behavior to `teach`) |
| `pstack/skills/teach` (folded with `how` mechanics, `why` archaeology, and `unslop`) | `skills/teach/SKILL.md` | Adapted host-agnostic auxiliary asset (non-runtime-entry) |

### Layer 3 skills, thin command packs, and distilled owners

| Target surface | Role / scope |
| --- | --- |
| `skills/mstar-man/` (`SKILL.md`, `references/troubleshooting.md`, `references/command-entries/amazing-help.md`); `commands/amazing-help.md` | New Layer 3 pure domain method and thin direct command pack (`/amazing-help`): state-aware read-only manual and entry/skill/command router |
| `skills/mstar-blast-radius/` (`SKILL.md`, `references/command-entries/amazing-impact-check.md`); `commands/amazing-impact-check.md` | New Layer 3 pure domain method and thin direct command pack (`/amazing-impact-check`): non-grep change-impact analysis and 5-rung safety evidence ladder |
| `skills/mstar-perf/` (`SKILL.md`, `references/benchmark-checklist.md`, `references/hillclimb-and-forensics.md`, `references/command-entries/amazing-perf-check.md`, `references/direct/perf-forensics.md`); `commands/amazing-perf-check.md` | New Layer 3 pure domain method and thin direct command pack (`/amazing-perf-check`): benchmark anti-gaming checklist, profile forensics, and hillclimb measurement discipline |
| `skills/mstar-coding-behavior/` (`SKILL.md`, `references/engineering-disciplines.md`, `references/comment-cleanup.md`, `references/evidence-selection.md`) | Six tactical engineering disciplines (attack the premise, idempotency, boundary discipline, etc.), live-path/history check for thin constraint comments, and benchmark evidence pointer to `mstar-perf` |
| `skills/mstar-verification/` (`SKILL.md`, `references/execution/project-verify-harness.md`) | Project-local `verify-<app>` harness bootstrap and feature-map guidance |
| `skills/mstar-skill-authoring/references/agent-text-ablation.md` | Sanitized naming, no chain-eliciting cues, position/verbosity-bias controls, negative-control task, and intention-to-treat (ITT) reporting |
| `skills/mstar-roles/references/` (`prototyper.md`, `writing-specialist.md`) | Throwaway prototype discipline with variant switcher and empirical forks; Diátaxis 4-mode separation, STE instruction discipline, and `unslop`/`technical-writing` pointers |
| `skills/mstar-iteration/references/pr-stack.md` | `git patch-id` check for unchanged upper-layer patches across a base move |
| `skills/mgr/` (`SKILL.md`, `references/adversarial-and-arena.md`) | Adversarial proof-by-run verification (`interrogate`), multi-candidate blind arena & hand-graft (`arena`), and append-only TSV decision trail (`show-me-your-work`) adapted to `mgr` non-delivery Layer 0 boundaries |
| `skills/orche/references/report.md` | Pointer to bundled `ketchup` for Owner-facing catch-up digests |

### Not adopted

The following upstream components and postures are not adopted: `poteto-mode`, `poteto-agent`, `setup-pstack`, `automate-me`, `make-bot-ui`, `automations/benny`, `ketchup-video`, the `statechart` TLA+/Lean 4 toolchain, the 24 standalone `principle-*` directories, Cursor-proprietary model slugs/rules/transcript paths, and the anti-planning posture.

### Upstream MIT notice

The following [upstream LICENSE](https://raw.githubusercontent.com/cursor/plugins/aa9d1dfe/pstack/LICENSE) notice applies to the imported and adapted material above:

```text
MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
