# Prompt-to-Skill Drafts

Use when repeated operator prompts may contain a reusable procedure. Generated `SKILL.md` is source material for human review, not a finished skill; `mstar-skill-authoring` decisions and Skill Purpose Test remain authoritative.

## When to Generate a Draft

- Same effective prompt reused independently >= 3 times; count distinct situations, not near-duplicate transcripts (three samples are the minimum corpus, not proof of value).
- The behavior spans projects, roles, or tasks, requires judgment, has no owner, and has a recognizable trigger; apply `Skill Purpose Test` to representative samples. One-offs and mechanical lint rules stay outside skills.

## Operator Workflow

1. Select representative samples exposing procedure, decisions, constraints, recovery. Export to Markdown/text or JSONL; each JSONL line carries the prompt in `prompt`, `text`, or `content`.
2. Review for credentials/personal paths, then generate from explicit paths only. Inputs: Markdown/text or host-exported JSONL; host-private transcripts are not scanned.

   ```sh
   mstar skill-draft generate --name <slug> (--input <file>... | --from-drift <json> [--key <k>] | --from-issue <id,...> | --from-knowledge <doc>) [--date <YYYY-MM-DD>] [--overwrite]
   ```

3. Read `{NOTES_DIR}/<date>/skill-drafts/<slug>/SKILL.md`; the date defaults to today. Redaction replaces credentials and personal absolute paths with placeholders and reports counts. Inspect remaining excerpts for sensitive content. Lint/budget failures name the violation and recovery, leaving the draft revisable; an existing draft needs `--overwrite`.
4. Edit under operator guidance: consolidate excerpts, reconstruct sequence/decisions, resolve template questions. Generation is deterministic extraction, not LLM distillation. Rerun `--overwrite` for a clean template (replaces human edits).
5. Run skill lint and budget validation after each editing pass. Iterate until mechanical gates and the checklist pass; promotion is a separate decision.

## Human Review Checklist

- **Trigger contract:** description names the reuse symptom, context, role, artifact, and exclusions without summarizing workflow; relevant requests activate it, unrelated ones do not.
- **Five-question coverage:** body answers loading, execution order and decisions, invariants, success evidence, and fallback resources in the canonical structure.
- **Model gap:** each passage captures an internal convention, fragile interface, professional judgment, or repeated failure the model does not handle reliably. **SSOT alignment:** point to the owning skill/canonical contract instead of restating rules; all links exist. Apply `mstar-skill-authoring` → Guard 9–11.
- **Paired evidence:** record before/after expectations, a trigger phrase, and an observable check, or a pressure prompt that fails without the skill and passes with it. File portability alone is not behavioral evidence.
- **No auto-mount:** review the draft as a project file awaiting promotion. Generation and promotion leave host configuration unchanged; enablement is a separate decision.
- **Completion criterion:** each step distinguishes done from not-done, includes every changed model/artifact; remove no-op steps and pair negations with a positive target.

## Promotion Criteria and Command

Promote only after the Skill Purpose Test holds, the human checklist, skill lint, and budget validation pass, and the operator accepts the evidence and residual risks. A lint-passing draft alone does not establish reuse value or behavioral gain.

```sh
mstar skill-draft promote <draft-dir> --to <precedent|knowledge|workflow-skill> [--principles <P1,...> --source-type <type>] [--subsystems <a,b>] [--covered-paths <globs>] [--module <m>] [--category <cat>] [--severity <level>] [--force]
```

Promotion re-lints, copies `precedent` to `{DECISIONS_DIR}/precedents/`, `knowledge` to `{KNOWLEDGE_DIR}/`, `workflow-skill` to `.agents/skills/<name>/` (`--target <dir>`), refreshes `AGENTS.md` `mstar:repo-skills` markers only (never `CLAUDE.md`). `--to precedent` needs `--principles`/`--source-type`; `--covered-paths` auto-pins `sync_commit`. `--to knowledge` takes `--module`/`--severity`/`--category` (10 knowledge-track categories; bug-track `skill-draft.knowledge-path-invalid`). Preview (`ask-first`): `mstar view`; delegation → `mstar-knowledge/references/regression-promotion-loop.md`.
