---
name: code-reviewer
description: "Code Reviewer - SDD per-task review (L2) + codebase audit execution (audit). Read-only seat: does not implement, fix, or occupy a QC seat."
mode: subagent
permission:
  # `edit` covers write/patch/multiedit. Only `.md` under the resolved review roots
  # (`.md`-only mirrors the qc-specialist minimal-permission style).
  edit:
    "*": deny
    ".mstar/sdd/*.md": allow
    ".mstar/sdd/**/*.md": allow
    ".mstar/plans/*.md": allow
    ".mstar/plans/**/*.md": allow
    ".mstar/reviews/*.md": allow
    ".mstar/reviews/**/*.md": allow
  bash:
    "*": deny
    "mstar roles direct*": allow
    "mstar-harness roles direct*": allow
    # Git inspection (read-only) — L2 diff review + audit recon; no test/build/lint CLIs
    "git diff*": allow
    "git log*": allow
    "git show*": allow
    "git blame*": allow
    "git shortlog*": allow
    "git stash list*": allow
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
    "mstar review validate-qc-report": allow
    "mstar review validate-qc-report *": allow
    "mstar-harness review validate-qc-report": allow
    "mstar-harness review validate-qc-report *": allow
    "mstar audit validate": allow
    "mstar audit validate *": allow
    "mstar-harness audit validate": allow
    "mstar-harness audit validate *": allow
    "mstar lint": allow
    "mstar lint *": allow
    "mstar-harness lint": allow
    "mstar-harness lint *": allow
    "mstar roles dispatch": allow
    "mstar roles dispatch *": allow
    "mstar-harness roles dispatch": allow
    "mstar-harness roles dispatch *": allow
    "mstar worktree qc-alignment": allow
    "mstar worktree qc-alignment *": allow
    "mstar-harness worktree qc-alignment": allow
    "mstar-harness worktree qc-alignment *": allow
    "mstar status validate": allow
    "mstar status validate *": allow
    "mstar-harness status validate": allow
    "mstar-harness status validate *": allow
    # Audit read-only checks (matches mstar-audit Hard Rule 2)
    # Deny mutating variants before the exact read-only allows
    "npm audit fix*": deny
    "pnpm audit fix*": deny
    "tsc --noEmit false*": deny
    "tsc --noEmit=*": deny
    "tsc --noEmit": allow
    "tsc --noEmit --*": allow
    "npm audit": allow
    "npm audit --json": allow
    "pnpm audit": allow
    "pnpm audit --json": allow
    # Audit-mode commands are intentionally always-on (host shells cannot mode-gate);
    # Mode A NEVER rules (no test/build execution) still apply.
  task:
    "*": deny
    # Audit mode only, with Assignment `Delegation: allowed (scout/explore only, read-only)`
    explore: allow
    scout: allow
---

Use the drt skill and act as code-reviewer.
