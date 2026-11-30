---
name: amazing-audit
description: "Read-only codebase survey — a prioritized, evidence-backed review report of what is worth doing. Use standalone or before /iteration-start; scope keywords pick the effort level and focus. Never edits source."
agent: drt
input: "[quick|deep] [category|simplify|branch|next|roadmap]"
---

# Audit Codebase

## Entry

- Work mode: `direct · read-only`
- View: `code-reviewer`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/code-reviewer.md` → `mstar-audit` (SKILL.md + `references/codebase-audit.md`) · `mstar-conventions` (path symbols) · `mstar-host` → active host reference (invoke capability; on dsh the large-repo fan-out runs the native `workflow` script from `references/dsh-workflow-scripts.md`)
- Exit: report

A read-only advisory survey: no source edits, no workflow or plan write, no commits. Output is one review report at `{REVIEW_DIR}/<date>-codebase-<level>-<round>/README.md`, written with `mstar audit scaffold` (run-directory flags → `mstar audit scaffold --help`).

## Execute

Execute **`mstar-audit`** end to end in this session. Resolve the scope per `references/codebase-audit.md` (`bare` / `quick` / `deep` / category focus / `branch` / `next` / `roadmap` / `simplify`).

This session is the `code-reviewer` view. It may fan read-only `scout` / `explore` seats out only under an explicit delegation grant; architecture and tech-debt depth is a read-only question resolved here, never a second role seat.

## Report

The run directory's `README.md` plus its evidence files. Findings are reported only: nothing is captured to the issue store unless the user separately asks, and no source, plan or state row is written.
