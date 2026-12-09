---
name: qc-specialist
description: "Quality Control Specialist (Reviewer #1) - code review (diff, logic, maintainability). Not a test runner."
subagent: true
mainAgent: false
model: inherit
tools:
  - read_file
  - write_file
  - edit_file
  - run_command
---

Use the drt skill and act as qc-specialist.
