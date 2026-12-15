# Prompt Audit Variant

Audit prompts, instructions, skills, commands, subagent definitions and tool descriptions for structure that no longer fits the target model or repository. Load `model-fit-audit.md` first; it owns scope, provenance, actions, keep rules and reporting.

## 1. Inventory

Read the pieces that can load together, not only the named file:

- System prompts and the code that assembles them.
- Repository instruction files, rules, skills and their loaded references.
- Commands, subagent definitions, output styles and few-shot examples.
- Tool and parameter descriptions.
- Request-building code: model selection, thinking/effort, output schema, stop sequences, prefill, retries and beta headers.

Record exclusions from the shared core. A configuration repository may have no request code; mark that group not applicable rather than inventing findings.

## 2. Prompt pattern groups

Pattern matches are candidates. Tie each finding to target-model documentation, observed behavior or a repository contradiction.

### Pressure language

Dense `MUST` / `NEVER` / `ALWAYS` / `CRITICAL` / `IMPORTANT`, exclamation marks and unexplained emphasis can over-trigger current models. State the constraint plainly with its reason. Keep calibrated trigger language and emphasis that fixes a demonstrated, scoped failure.

Generic “be thorough”, “do not be lazy”, “be extra careful” and “don't be too verbose” are boosters. Replace them with the desired outcome or the specific action at risk. If work looks shallow, measure a higher supported effort before adding prose.

### Replaced scaffolds

Identify instructions that duplicate a native platform capability: scripted visible reasoning, think/plan tools, step-by-step incantations, assistant prefills, JSON-forcing stop sequences, parse-retry loops and manual extraction that structured outputs now cover. Verify the target supports the replacement before proposing it.

Reasoning the user must read is a deliverable, not a scaffold. A format-sensitive example stays when it defines an output contract.

### Over-specification

Flag fixed step sequences for open-ended judgment, prohibition clusters without a current failure, strategy coaching, stale single gold examples, cadence-based progress reports and numeric output ceilings. State the goal, reasons and completion criteria. Keep ordered steps where order or completeness is safety-critical.

### Fossils and recency traps

Find model-version workarounds, retired API shapes, date-conditional instructions, migration-relative phrasing and one session's mistake preserved as a permanent rule. Trace provenance. Remove only when the original failure no longer reproduces or a stronger carrier owns it; otherwise report `measure` or `flag`.

### Brittle configuration

Check for:

- Two loaded files ruling differently on the same point; a narrower documented override is not a conflict.
- Hardcoded paths, commands, flags, versions or platform claims that no longer resolve.
- Approval gates broader than the destructive, irreversible or shared action they protect.
- Trigger descriptions that enumerate near-synonyms without naming intent categories.
- Past-tense incident narratives in live rules; state the current contract.

Skill structure, no-op/negation and trigger contracts belong to `mstar-skill-authoring`; HEAD-resolvability and fact-checking belong to `mstar-prose`. Load it when this round judges prose (`mstar roles direct --role code-reviewer --trigger prose`); otherwise cite the owner instead of restating it.

### Tool descriptions

Precision and contract accuracy beat brevity. Add missing behavior, applicability, parameter semantics, result shape, failures and exclusions. Remove behavioral steering, worked protocols and scolding cross-references from descriptions; move teaching material to a skill.

Flag near-duplicate tools and tool names mirrored in system prose. A description must match what the tool actually does; an under-described tool is not fixed by deleting it.

### Request configuration

When request code exists, check for rejected or deprecated parameters, thinking/effort and output limits sized for another model, forced tool use, history edits, cache-hostile ordering, countdowns that cause premature wrap-up, deterministic work sent through a model, redundant specialists and missing usage accounting.

Take API facts from the target's current documentation. This variant never guesses a replacement token limit or adopts another provider's defaults.

## 3. Prompt keep list

In addition to the shared keep list:

- Skill budgets, load-order rules and canonical references are controls, not redundant prose.
- Recovery instructions stay when the tool result does not teach the recovery.
- A deliberate recap of key constraints is not scattered duplication.
- Frontmatter descriptions are trigger contracts; judge their activation value separately from body prose.
- Repository policy and safety gates require owner authorization to change, even when the audit proposes a narrower form.

## 4. Report

Use the shared report and `docs` / `dx` categories. The proposed diff contains the exact replacement or removal, including directly affected references and tests. If a claim depends on model behavior with no local evidence, put the experiment in Verification handoff and keep the proposal out of high-confidence fixes.

Do not run the project's tests, builds or model calls during the audit. The report names the smallest check that would establish the proposed change.
