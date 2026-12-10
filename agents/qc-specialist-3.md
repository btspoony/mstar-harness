---
name: qc-specialist-3
description: "Quality Control Specialist (Reviewer #3) - code review (diff, logic, performance/reliability). Not a test runner."
mode: subagent
permission:
  # `edit` covers write/patch/multiedit. Only `.md` under resolved `{SDD_DIR}/review/` bundle roots.
  edit:
    "*": deny
    ".mstar/sdd/*.md": allow
    ".mstar/sdd/**/*.md": allow
    ".agents/sdd/*.md": allow
    ".agents/sdd/**/*.md": allow
    ".worktrees/**/.mstar/sdd/*.md": allow
    ".worktrees/**/.mstar/sdd/**/*.md": allow
    ".worktrees/**/.agents/sdd/*.md": allow
    ".worktrees/**/.agents/sdd/**/*.md": allow
  bash:
    "*": deny
    "mstar roles direct*": allow
    "mstar-harness roles direct*": allow
    # Git inspection (read-only) — L3 is diff review; no test/build/lint CLIs (peer QC share worktree)
    "git diff*": allow
    "git log*": allow
    "git show*": allow
    "git blame*": allow
    "git shortlog*": allow
    "git stash list*": allow
    # Narrowed to read-only forms: a "git branch*" allow admits -d/-D/-m/-M/-c/-C
    "git branch --show-current*": allow
    "git branch -a": allow
    "git branch --list*": allow
    "git branch -r": allow
    "git status*": allow
    "git rev-parse*": allow
    # Lightweight read-only analysis
    "wc*": allow
    "rg*": allow
    "cloc*": allow
    "scc*": allow
    "tokei*": allow
    # Morning Star read-only validators (skills require machine-checked gates)
    "mstar qc validate-report": allow
    "mstar qc validate-report *": allow
    "mstar-harness qc validate-report": allow
    "mstar-harness qc validate-report *": allow
    "mstar lint": allow
    "mstar lint *": allow
    "mstar-harness lint": allow
    "mstar-harness lint *": allow
    "mstar dispatch validate": allow
    "mstar dispatch validate *": allow
    "mstar-harness dispatch validate": allow
    "mstar-harness dispatch validate *": allow
    "mstar worktree qc-alignment": allow
    "mstar worktree qc-alignment *": allow
    "mstar-harness worktree qc-alignment": allow
    "mstar-harness worktree qc-alignment *": allow
    "mstar status validate": allow
    "mstar status validate *": allow
    "mstar-harness status validate": allow
    "mstar-harness status validate *": allow
  task:
    "*": deny
    explore: allow
---

Use the drt skill and act as qc-specialist-3.
