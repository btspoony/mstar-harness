# Prompt-to-Skill Drafts

Use this method when repeated operator prompts may contain a reusable expert procedure. The generated `SKILL.md` is source material for human review, not a finished skill; the authoring decisions and Skill Purpose Test in `mstar-skill-authoring` remain authoritative.

## When to Generate a Draft

- The same effective prompt has been reused independently at least three times. Count distinct reuse situations, not near-duplicate copies of one transcript; three samples are the minimum useful corpus, not proof of general value.
- The behavior spans projects, roles, or tasks, requires judgment, has no existing owner, and has a recognizable trigger; apply `mstar-skill-authoring` → `Skill Purpose Test`. The operator has at least three representative Markdown/text or exported JSONL samples and can judge the procedure. Single accidents, one-off conventions, and mechanical lint rules stay outside skills.

## Operator Workflow

1. Select representative samples exposing the procedure, decisions, constraints, and recovery paths. Export host samples to local Markdown/text or JSONL first; each JSONL line carries the prompt in a `prompt`, `text`, or `content` string field.
2. Review those files for credentials and personal paths, then generate from those explicit paths only. Inputs are limited to Markdown/text and host-exported JSONL; host directories such as `~/.omp` and `~/.gemini` are not scan sources.

   ```sh
   mstar skill-draft generate --name <slug> --input <file> [--input <file>...] [--date <YYYY-MM-DD>] [--overwrite]
   ```

3. Read `{NOTES_DIR}/<date>/skill-drafts/<slug>/SKILL.md`; the date defaults to today. Redaction replaces credential patterns and personal absolute paths with placeholders and reports counts. Inspect remaining excerpts for sensitive content. Automatic lint/budget failures name the violation and recovery while leaving the draft revisable; an existing draft needs `--overwrite`.
4. Edit the draft with an agent under operator guidance: consolidate excerpts, reconstruct the operator's sequence and decisions, and resolve template questions. Generation is deterministic extraction, not LLM distillation. Revisit representative samples, then rerun with `--overwrite` for a clean template; preserve human edits first because regeneration replaces them.
5. Run skill lint and budget validation after each editing pass. Iterate until mechanical gates and the human checklist pass; promotion is a separate operator decision.

## Human Review Checklist

- **Trigger contract:** description names the reuse symptom, context, role, artifact, and exclusions without summarizing workflow; relevant requests activate it and unrelated ones do not.
- **Five-question coverage:** body answers loading, execution order and decisions, invariants, success evidence, and fallback resources in the canonical structure.
- **Model gap:** each passage captures an internal convention, regulated process, fragile interface, professional judgment, or repeated failure the target model does not already handle reliably. **SSOT alignment:** point to the owning skill or canonical contract instead of restating neighboring rules; all links exist. Apply `mstar-skill-authoring` → Guard 9–11.
- **Paired evidence:** record before/after expectations, a trigger phrase, and a concrete observable check, or a pressure prompt that fails without the skill and passes with it. File portability alone is not behavioral evidence.
- **No auto-mount:** review the draft as a project file awaiting promotion. Generation and promotion leave host configuration unchanged; installation and enablement are separate decisions.
- **Completion criterion:** each step distinguishes done from not-done and requires the necessary work, including every changed model or artifact. Remove no-op steps and pair any necessary negation with a positive target.

## Promotion Criteria and Command

Promote only after the Skill Purpose Test still holds, the human checklist passes, skill lint and budget validation pass, and the operator accepts the evidence and residual risks. A lint-passing draft alone does not establish reuse value or behavioral improvement.

```sh
mstar skill-draft promote <draft-dir> [--target <dir>] [--force]
```

Promotion re-lints the draft, refuses a failing draft, and copies it to `.agents/skills/<name>/` by default or to the directory supplied by `--target`. An existing target is refused unless the operator supplies `--force`; inspect that target before overwriting it. After promotion, re-check the installed skill at its actual project location and record where the project chooses to mount or enable it.
