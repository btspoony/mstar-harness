# Prompt-to-Skill Drafts

Use when repeated operator prompts may contain a reusable expert procedure. The generated `SKILL.md` is source material for human review, not a finished skill; `mstar-skill-authoring` decisions and Skill Purpose Test remain authoritative.

## When to Generate a Draft

- The same effective prompt has been reused independently at least three times. Count distinct reuse situations, not near-duplicate transcripts; three samples are the minimum useful corpus, not proof of general value.
- The behavior spans projects, roles, or tasks, requires judgment, has no owner, and has a recognizable trigger; apply `mstar-skill-authoring` → `Skill Purpose Test`. The operator has at least three representative Markdown/text or exported JSONL samples and can judge the procedure. One-offs and mechanical lint rules stay outside skills.

## Operator Workflow

1. Select representative samples exposing the procedure, decisions, constraints, and recovery paths. Export host samples to Markdown/text or JSONL first; each JSONL line carries the prompt in a `prompt`, `text`, or `content` string field.
2. Review those files for credentials and personal paths, then generate from those explicit paths only. Inputs are limited to Markdown/text and host-exported JSONL; host-private transcript directories are not scan sources.

   ```sh
   mstar skill-draft generate --name <slug> (--input <file>... | --from-drift <json> [--key <k>] | --from-issue <id,...> | --from-knowledge <doc>) [--date <YYYY-MM-DD>] [--overwrite]
   ```

3. Read `{NOTES_DIR}/<date>/skill-drafts/<slug>/SKILL.md`; the date defaults to today. Redaction replaces credential patterns and personal absolute paths with placeholders and reports counts. Inspect remaining excerpts for sensitive content. Lint/budget failures name the violation and recovery and leave the draft revisable; an existing draft needs `--overwrite`.
4. Edit the draft under operator guidance: consolidate excerpts, reconstruct the operator's sequence and decisions, and resolve template questions. Generation is deterministic extraction, not LLM distillation. Revisit samples, then rerun with `--overwrite` for a clean template; preserve human edits; regeneration replaces them.
5. Run skill lint and budget validation after each editing pass. Iterate until mechanical gates and the checklist pass; promotion is a separate decision.

## Human Review Checklist

- **Trigger contract:** description names the reuse symptom, context, role, artifact, and exclusions without summarizing workflow; relevant requests activate it, unrelated ones do not.
- **Five-question coverage:** body answers loading, execution order and decisions, invariants, success evidence, and fallback resources in the canonical structure.
- **Model gap:** each passage captures an internal convention, regulated process, fragile interface, professional judgment, or repeated failure the target model does not handle reliably. **SSOT alignment:** point to the owning skill or canonical contract instead of restating rules; all links exist. Apply `mstar-skill-authoring` → Guard 9–11.
- **Paired evidence:** record before/after expectations, a trigger phrase, and a concrete observable check, or a pressure prompt that fails without the skill and passes with it. File portability alone is not behavioral evidence.
- **No auto-mount:** review the draft as a project file awaiting promotion. Generation and promotion leave host configuration unchanged; enablement is a separate decision.
- **Completion criterion:** each step distinguishes done from not-done and requires the necessary work, including every changed model or artifact. Remove no-op steps; pair any negation with a positive target.

## Promotion Criteria and Command

Promote only after the Skill Purpose Test still holds, the human checklist passes, skill lint and budget validation pass, and the operator accepts the evidence and residual risks. A lint-passing draft alone does not establish reuse value or behavioral gain.

```sh
mstar skill-draft promote <draft-dir> --to <precedent|knowledge|workflow-skill> [--force]
```

Promotion re-lints, copies `precedent` to `{DECISIONS_DIR}/precedents/`, `knowledge` to `{KNOWLEDGE_DIR}/`, and `workflow-skill` to `.agents/skills/<name>/` (`--target <dir>` overrides the destination), and refreshes existing `AGENTS.md` `mstar:repo-skills` markers only (never `CLAUDE.md`). `--to precedent` also requires `--principles <P1,P2>` and `--source-type <owner-decision|override|adr|pr-disagreement>`. Preview (`ask-first`): `mstar view` (`Approve Promote` / `Keep as Knowledge` / `Dismiss`). Opt-in delegation → `mstar-knowledge/references/regression-promotion-loop.md`.
