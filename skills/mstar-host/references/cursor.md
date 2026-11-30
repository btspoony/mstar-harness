# Cursor host reference

Load when **`mstar-host`** detection resolves **cursor** (CreatePlan / SwitchMode, Task + `subagent_type`, or Cursor `/pm` flow).

Parallel PM dispatch: **`parallel-dispatch.md`** (Task tool uses same turn model).

## Cursor-only context

- Skill root: load by skill **name**; filesystem fallback → `mstar-host` § Resolve loaded skill root (`~/.cursor/plugins/local/morning-star-harness/skills/<name>/` or project `.cursor/plugins/morning-star-harness/skills/<name>/`). Never app-cwd `skills/<name>/`.
- Role prompts: `mstar-roles`; **`/pm`** or **`pm` skill** → general PM orchestration (per-plan dispatch, gates, QC) without an iteration command. Host **`commands/`** for formal iteration runs (start → execute with layer delivery alongside → close → close-delta layer if nonempty, then whole-chain proof; semantics → **`mstar-iteration`**).
- **Direct entry**: **`drt` skill** → one View completes one bounded unit and ends; the direct commands (`/amazing-*`, `/codebase-*`) are the command-form.
- Routing-eval: `.cursor/skills/mstar-routing-eval/` — regression tooling only; not runtime load order.

## Entry resolution

An entry is **skill-form** (**`/pm`** or **`pm` skill** → lead; **`drt` skill** → a direct entry) or **command-form** (host **`commands/<name>.md`**: `/iteration-*` are lead, `/amazing-*` and `/codebase-*` are direct); either way follow the Boot chain in `mstar-harness-core/references/entry-contract.md`. Frontmatter (**`agent`**) is only this host's default seat — it never changes the declared work mode, and a direct entry is not promoted to PM orchestration.

## Runtime and upgrade

- **Runtime**: this host ships no bundled store-backed entrypoint — the plugin mounts skills, commands and rules as text, so the floor belongs to whatever executes → `_shared/host-runtime-contract.md` § Node floor.
- **Upgrade / reload**: refresh the plugin's installed copy / rules and start a new Cursor session so the mounted skills and commands come from the new build; editing this checkout changes nothing for an installed plugin until that refresh. The readiness flip that precedes an authority change → same file § Readiness, not an action.

## MCP delivery

- **Native install and loading**: install the Morning Star Cursor plugin; `.cursor-plugin/mcp.json` carries the `npx` launch → same file § MCP delivery (including the context boundary this host shares).
- **Doctor and evidence**: `mstar-harness doctor --target cursor` (global or project scope); what an aligned config does and does not prove → `_shared/host-runtime-contract.md` § MCP delivery.

## Coordination transport (no host-native seat)

Mount shape on this host: skills, commands and rules mount as text — no native execution transport → `_shared/host-runtime-contract.md` § Coordination transport.

## Plan mode × harness dual-write

When **Plan mode** is active, **CreatePlan is session UX**; SSOT is **`{HARNESS_DIR}`** (fixed `.mstar/`) — `{PLAN_DIR}/<plan-id>-<name>.md`, ACTIVE store.db registry/workflow/plan rows.

Before first **CreatePlan**: Read `mstar-conventions`, `mstar-artifacts`, Prepare gates from `mstar-phase-gates` when not hotfix. Full procedure: **`cursor-plan-mode-bridge.md`**.

**Bootstrap CreatePlan todos (prefix, before implement):**

| Todo ID | Purpose |
|---------|---------|
| `harness-init` | Init `{HARNESS_DIR}`, `{PLAN_DIR}`, process-artifact gitignore set (`plans/`, `iterations/`, `sdd/`, `status.json`, `workflows/`, `projects/`, …) via `mstar harness scaffold`, then `mstar store init` for the ACTIVE store |
| `spec-register` | Register store-backed workflow/plan rows through `mstar workflow register`; prepare via `mstar plan prepare` + spec stub if applicable |
| `mirror-plan` | Write SSOT main plan under `{PLAN_DIR}/` |

Each **implement todo**: per–task-ID **git commit** on the Assignment front matter `working_branch` → SSOT `- [x]` → PM public plan-state update in store.db → `git log -1 --format='%h %an <%ae>'` evidence.
Each implement todo's commit uses the configured identity; missing/failing identity is Blocked, never fabricate or use `-c` identity overrides → `mstar-roles/references/_shared/leaf-executor-core.md` § Git NEVER (repo writes).

Before **SwitchMode → Agent for ordinary per-plan implementation**: mirror plan exists, `mstar status validate` / `mstar plan show` confirms registered workflow/plan identity, bootstrap todos are done. Never use only the Cursor URI as `plan_path`. Phase 1 restricted-prototype preparation uses the exception below, not premature formal drafts.

After **Build**: reload `mstar-harness-core` + this reference and resume as PM orchestration on the same carrier. Finish any pending Phase 1 design checkpoint before drafting; dispatch implementation only after its own gates, never from Build alone.

**`mstar-iteration` Phase 1 in Plan mode**: CreatePlan once as a blank session carrier; persist/show §1.2.5 package HTML when permitted; feedback → same-prototype revision → re-presentation until current-design approval, then formal drafts. Select product/architect by remaining gaps and reuse, with mandatory writer last. Formal Review / integration still wait for **Build**. Restricted writes/invoke use the bridge's normal Build / SwitchMode recovery for **prototype preparation only**; no second plan or permission bypass. Details → **`cursor-plan-mode-bridge.md`** § `mstar-iteration` Phase 1 in Plan mode.

Enforcement: `rules/mstar-cursor-plan-mode.mdc` when plugin active.

## `/pm` precedence

1. User explicit instructions
2. Project `AGENTS.md` / `CLAUDE.md`
3. `mstar-harness-core` and `mstar-*` skills
4. `mstar-host` + this reference

## Task tool (QC: SDD → N=3)

- **`execution_mode: sdd`**: **N=3** Tasks (`qc-specialist`, `qc-specialist-2`, `qc-specialist-3`) + branch review-package path (N rules → `parallel-dispatch.md`).
- **`inline`**: **N=1** per `parallel-dispatch.md`.
- SDD implement/reviewer: ready-task scheduling per **`mstar-sdd`** — implementer Task per task id with `subagent_type` matching the implementer role when listed; task reviewer = new Task with `subagent_type: "code-reviewer"` (Cursor L2 review; not qc-specialist*) when listed, else generic fallback per C5 — no `resume` for reviewers. See **`mstar-sdd`**.

## SDD sticky implementer (Cursor Task resume)

When Assignment has **`sdd_implementer_session: sticky`** (`mstar-sdd/references/sticky-implementer-session.md`):

| Turn | Task tool |
|------|-----------|
| **First task** (or after `fresh` reset) | `subagent_type: <execute_as>` + `implementer-prompt.md` body; capture returned **agent id** → `{SDD_DIR}/implementer-session.json` → `host_agent_id` |
| **Task 2+** | `resume: <host_agent_id>` + `implementer-continuation-prompt.md` body (new brief path + report path only) |

**Rules:**

- **1 implement dispatch ⇒ 1 Task** per task id (resume counts as the implement dispatch for that task).
- **Task reviewer**: always **new** Task — **no** `resume` for reviewers.
- After each task reviewer passes, PM updates `progress.md` and `implementer-session.json` `last_task`.
- If `resume` fails or agent id missing → reset to **`fresh`** for that task; log reason in Status Update.

## Dispatch execution（canonical）

Cursor PM dispatch = **`Task`** with `subagent_type` matching the Assignment `execute_as` role. Flat JSON field shape → **Task invoke schema (Cursor)** below.

**Role-binding field:** **`subagent_type`** (flat sibling of `prompt`) — must equal the Assignment `execute_as`.
**Engine scope (#156):** Cursor exposes no dispatcher identity, so the caller-scoped `antiRecursionPrecheck` leg is **skipped** on this host — the binding field carries the **spawn target**, and target == `execute_as` is the compliant C5 pattern — and the red line stays **prompt-level** (`mstar-dispatch-gates` § 承接方反递归红线). Caller-side hard enforcement exists only where the host declares a dispatcher binding (`dsh.md`).

- **1 Assignment ⇒ 1 Task**; parallel batches ⇒ **N Tasks in one message** → **`parallel-dispatch.md`** (`mstar-dispatch-gates`).
- Paste-only: Assignment Markdown **does not** start work; PM thread **must not** implement, review, or edit specialist deliverables by loading another role reference in the same session (`Acting as role: …` is **not** dispatch) → **`parallel-dispatch.md`** § Paste-only failure.
- No callable `Task` / subagent for required work → **`Blocked`** — report to user; do not substitute in-thread execution.
- **Only exception:** user explicitly overrides harness dispatch for this turn (document the override).
- Concurrent writers / QC cwd alignment → **`mstar-branch-worktree`** (not a separate “mode”).
- Implement subagents: recipient is already `execute_as`; **no** recursive Task with same `subagent_type`. Assignment wins (`delegation: forbidden` unless stated).

## Task invoke schema (Cursor)

Cursor’s live **Task** tool expects a **flat** JSON argument object. `prompt` and `subagent_type` are **sibling fields** — not nested, not stringified. Official behavior docs cover subagents/parallel/resume; the flat field shape below is Morning Star’s operational SSOT for Cursor (live-tool contract).

### Canonical flat shape

```json
{
  "description": "3-5 word UI title",
  "prompt": "<full Assignment Markdown body>",
  "subagent_type": "<execute_as role id or built-in>",
  "model": "<optional host slug>",
  "run_in_background": false
}
```

### Required vs optional fields

| Field | Required | Notes |
|-------|----------|-------|
| `prompt` | yes | Full Assignment document string — its `---`-fenced front matter is the only field contract, followed by the IDENTITY / gates body (key set → `mstar-roles/references/project-manager/dispatch-and-assignment.md` § Assignment Template (Canonical)) |
| `subagent_type` | yes | Must equal Assignment `execute_as` (Morning Star role id when using custom agents) |
| `description` | recommended | Short UI title only (3–5 words); never the Assignment body |
| `model` | optional | Host slug for the **session's own model policy** — host-owned and optional; mstar prescribes no tier. Omit to inherit the host default |
| `run_in_background` | optional | Default false unless PM intentionally backgrounds |
| `resume` | sticky continue only | Omit on fresh dispatch; see sticky section |

### Must-have example (single dispatch)

```text
Task(
  description: "Implement auth middleware",
  prompt: "<full Assignment body>",
  subagent_type: "fullstack-dev",
  model: "<optional>",
  run_in_background: false
)
```

Rules:

- `subagent_type` **=** Assignment `execute_as` — never OpenCode’s `subagent` key.
- `prompt` = plain Markdown Assignment text, **not** a JSON object string of the whole call.
- `description` = UI title only; do not put the Assignment there.

### Parallel batch (N Tasks, one message)

When `N ≥ 2`, emit **N** separate Task tool calls in **one** assistant message (`parallel-dispatch.md`). Each call is still a flat object with its own `prompt` + `subagent_type`.

### Anti-patterns (do not send)

| Anti-pattern | Correct |
|--------------|---------|
| Args as one stringified JSON blob | Flat sibling fields on the Task tool |
| Field name `subagent` (OpenCode) | `subagent_type` |
| `CallMcpTool` / MCP wrap for Task | Native Task tool only |
| Missing `subagent_type` | Always set; match `execute_as` |
| Assignment JSON stuffed only into `prompt`, no top-level `subagent_type` | Both `prompt` and `subagent_type` present |
| Nested `{ "arguments": { ... } }` Task payload | Flat object at tool-call top level |
| Treating paste-only `## Assignment` as dispatch | Must emit Task call(s) |

### Self-check before send

1. Tool name is **Task** (not MCP, not OpenCode `task`+`subagent`).
2. Top-level keys include **`prompt`** and **`subagent_type`** (siblings).
3. `subagent_type` equals Assignment `execute_as`.
4. `prompt` is Markdown Assignment text, not stringified JSON of the whole call.
5. If sticky continue: `resume` + continuation prompt per sticky section; else omit `resume`.
6. If `N ≥ 2`: this message contains **exactly N** Task calls (`parallel-dispatch.md`).

### Sticky / resume (pointer)

First vs resume field set → **SDD sticky implementer (Cursor Task resume)** above. Do not restate those tables here.

- Fresh: `subagent_type` + full implementer prompt; capture agent id.
- Continue: `resume: <host_agent_id>` + continuation prompt; still flat sibling fields.
- Reviewers: never `resume`.

## Clarify

- No `question` tool: structured Markdown or Cursor UI.
- “Question asked” ≠ clarify done; high-impact ambiguity → `Blocked` or escalation.

## Execution Discipline

Implementation roles use `mstar-coding-behavior` for RCA, test-first checks, review feedback, and completion evidence. Plan checkpoints remain in `mstar-phase-gates`; external skill plugins are not required.

## Gotchas

- Single-seat and tri-review need identical `plan_id` and review scope fields.
- Task parallelism does not relax branch/worktree isolation.

## Project rules

Project `AGENTS.md` / `CLAUDE.md` upward from cwd override global harness defaults when they conflict with Cursor-side rules; user instructions win.
