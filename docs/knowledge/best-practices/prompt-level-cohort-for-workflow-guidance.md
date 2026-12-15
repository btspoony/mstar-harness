---
module: mstar workflow guidance (mstar-verification, mstar-prepare, mstar-sdd, mstar-iteration)
date: 2026-12-16
problem_type: best_practice
category: best-practices
severity: medium
tags:
  - prompt-evaluation
  - workflow-guidance
  - cohort-falsifier
  - guardrails
applies_when:
  - "Changing agent-facing workflow guidance or skill text where no executable unit test exercises the guidance."
---

# Run a cheap prompt-level cohort before adopting workflow guidance changes

## Context

Agent-facing workflow guidance (skills, references, templates and role instructions) has no executable unit test for its behavioral effect. Adopting a more elaborate guidance mechanism because a prototype catches seeded drift can still raise clean-run token and wall-clock cost past team guardrails, or add ceremony to work that never needed it. A full runtime build before that choice hides the cost trade-off.

## Guidance

- Freeze a small fixed cohort before any model call: drifting cases covering the failure families the mechanism targets plus clean controls of the same shapes; include one concrete discriminating observation per slice so a wrong trajectory is visible in the packet, not only in prose.
- Run a baseline prompt that represents the current workflow against the candidate guidance on the same case text, same requested model, interleaved order and recorded repeat count. Capture observed model identity, token usage and latency from the model CLI's structured JSON output; save raw events and prompt hashes.
- Score the declared metrics before looking at results: interception at the introducing slice, post-drift sunk work, clean-run token and wall-clock overhead, false-stop rate and routine human interruptions. Compare against guardrails rather than judging the candidate on interception alone.
- When interception passes but clean-run overhead exceeds a guardrail, adopt an opt-in high-risk subset and record the decision in an ADR or equivalent durable decision record; keep the full default for a later trial with a cheaper overhead basis. Stop when interception or sunk-work improvement misses its threshold.
- Disclose the cohort's limits (model count, repeats, single-turn packet visibility, simulated rather than live workflow) in the decision record so later changes know what the evidence does not prove.

## Why This Matters

The mechanism that catches drift and the cost it imposes on clean runs are different variables. A prompt-level cohort is cheap enough to run during Prepare, yet separates early interception from overhead and false stops before anyone edits runtime behavior. It also produces a bounded adoption decision instead of a default that taxes every plan, hotfix and atomic refactor.

## When to Apply

- Before adding, widening or defaulting workflow-guidance checkpoints, reviews or gates in skills and references.
- When a proposed guidance change has no executable regression path and the team needs model-calibrated before/after evidence.
- When a clean-run overhead or false-stop guardrail should decide between a default mechanism and an opt-in high-risk variant.

## Examples

- **Decision passes at the guardrail.** Early interception clears its threshold, clean controls stay `on-track`, but token or wall-clock overhead exceeds the allowance: implement the opt-in high-risk path and leave the current flow unchanged when the opt-in section is absent.
- **Decision stops.** Interception or sunk-work improvement misses its threshold, or the baseline already catches drift early enough: stop without runtime changes and record the counterevidence.
