# Direct finding format

Findings stay in the report under a direct read-only entry; issue capture is a separate user-requested act. Every finding has a concrete case and cites code the author opened this run.

## Finding shape

```markdown
### [CATEGORY-NN] Short imperative title

- **Evidence**: `path/file.ts:123` - what is there (2-5 strongest locations; note "and ~N similar sites").
- **Impact**: what goes wrong or what is paid because of this; concrete, never "suboptimal".
- **Effort**: XS | S | M | L | XL for the fix including tests.
- **Risk**: LOW | MED | HIGH plus one line why.
- **Confidence**: HIGH (read the code, certain) | MED (strong signal, needs verification) | LOW (smell, investigate only).
- **Fix sketch**: 1-3 sentences naming the smallest fix or structural move; not the fix itself.
```

## Categories

`BUG` correctness, `SEC` security, `PERF` performance, `TEST` coverage, `DEBT` tech debt/architecture, `DEP` dependencies/migrations, `DX` tooling, `DOCS` documentation, `DIR` direction/roadmap.

Classify each fix as mechanical (a deterministic check can hold it; name the check) or judgement (a written standard or lens). Choose the smallest fix that preserves required behavior; never add a layer, dependency or option merely because a smell suggests one.

## Machine-readable fields

`mstar audit report <findings-file> [--level <quick|standard|deep>] [--round <n>] [--reviews-dir <dir>]` takes a bare array or `{findings, needsVerification?, hardeningChecked?}`. Required: `title`, `description`, `priority` (`P1|P2|P3`), `effort` (`XS|S|M|L|XL`), `risk` (`LOW|MED|HIGH`), `category` (`bug|security|perf|tests|tech-debt|migration|dx|docs|direction`). Optional: `confidence` (defaults MED), `evidence` (strings or `{file, line?, description}`), `fingerprint`, `trace`, `severity`, `fixSketch`, `proposedDiff`, `verification`.

The engine gate checks carrier acceptance only:

- Fingerprint: grammar `^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$`, credential rejection, exact case-sensitive uniqueness, strict ASCII ordering of the supplied subsequence; never sort.
- Severity: valid ranks and `severity.overall` no greater than `severity.impact`; never inferred.
- Trace: one step is `entrypoint` or `sink`; longer traces run `entrypoint` -> `propagation...` -> `sink`; each step has a positive line, safe path and visible scope/description.
- Evidence paths: repository-relative POSIX with no absolute/drive/UNC prefix, backslash, control character, lone surrogate, empty/`.`/`..` segment or trailing dot/space; line is a positive safe integer when present; existence is not checked.
- Text: title, impact, fix sketch, proposed diff, verification, string evidence and trace descriptions need visible content; never strip multilingual content.

## Disqualifiers

- No concrete case: a location alone is not a finding. Name the reachable input or situation, wrong outcome and establishing evidence; distinguish static inference from observation.
- Improvement, not defect: coverage, naming, formatting, abstraction or doc-wording preferences are not wrong outcomes. Only a convention-only `nit` with a repo-wide `file:line` exemplar is an exception.
- Documented decision within bounds: platform conventions and explicit decision records are not findings while their ceiling holds; reopen only with evidence that expected use/load exceeds it, implementation drifts, or the choice is independently unsafe.
- Speculative hardening: no validation, fallback, limit or option for a condition with no reachable caller or declared contract.
- Secret value reproduced: never; cite `file:line` and credential type only.
- Could apply to any project: ungrounded direction suggestions are noise.

Direction findings (`DIR-NN`) keep the shape; Impact is product/user value and Confidence is grounding, not certainty. Order by leverage = impact / effort, discounted by confidence and fix risk. "Not worth doing" is valid and goes to considered-and-rejected with one line.
