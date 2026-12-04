---
name: codebase-skills-improve
description: "Audit and compress agent-facing text — skill bodies, their references, agent rules — by climbing each requirement to its strongest carrier. Use standalone on a bloated or drifting prompt corpus; deletes nothing without a verified carrier or no-op probe."
input: "[path|subsystem] [dry-run]"
---

# Skills Improve

## Entry

- Work mode: `direct · writable`
- View: `prompt-engineer`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/prompt-engineer.md` → `mstar-skill-authoring` → `references/agent-text-ablation.md` · `mstar-prose` (HEAD-resolvability of surviving prose) · `mstar-conventions` (path symbols) · `mstar-doc-corpus` → `references/adr.md` when a decision record is promoted
- Exit: AC evidence report

Each requirement in the audited text climbs to its strongest available carrier — an executable constraint, a validated canonical link, or concise judgment prose — and prose is removed only after a stronger carrier or no-op behavior is verified. The ladder, the link bar, the deletion proofs, the safety stops and the honest efficacy protocol are owned by **`mstar-skill-authoring` → `references/agent-text-ablation.md`**; this entry points at them and restates none.

**Procedure SSOT** → `mstar-skill-authoring` → `references/agent-text-ablation.md`.

## Execute

Inventory the claims first: `path|subsystem` narrows the pass, and no token means the agent-facing text of the working repository — its skills, commands, agent rules and prompts. `dry-run` is the read-only exit: publish the claim inventory with its carrier class per claim and the gaps it found, then stop — no edits, no ADR write, and no byte total claimed as a result.

Otherwise the pass is a direct writable unit. Publish the AC list before the first edit, derived from the request plus this entry's own conditions: every claim classified with its `file:line` citation, every deletion carrying the replacement proof the method requires, every unvalidated candidate kept as prose and reported as one, and every gap named with the check that owns it. Then work in batches inside the declared scope. A decision the round settles and future work must honor moves to `{ADR_DIR}` per `mstar-doc-corpus` → `references/adr.md`; a gap belongs to the check that owns it and is not closed by editing runtime code here.

## Close-out

Report per file the claims inventoried and their classes, every deletion with the command that proved it, the prose kept as unvalidated, bytes before → after, each check with its exit code, and every gap with its owner. Paired model efficacy is `insufficient evidence` until the evaluation harness materializes real arms; a passing static check is correctness and is never reported as efficacy.

Then publish the `AC | Evidence | Result` table. No plan file, workflow row or Done is written.
