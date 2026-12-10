---
name: amazing-e2e-check
description: Run explicitly requested E2E, browser, device, or installed-deployment scenarios in an independent verification workflow.
input: "[environment/device] [scenarios]"
---
# Independent E2E Check

## Entry

- Work mode: `direct · verification`
- View: `ops-engineer`
- Boot: `drt` direct protocol (preset `direct`) → bind `ops-engineer` and select `e2e` → `mstar-e2e` verification entry; no lifecycle core, role hub or host reference.
- Exit: evidence report

Procedure → skill `mstar-e2e` → `SKILL.md` § `direct verification`; fallback: read `skills/mstar-e2e/SKILL.md` from the installed plugin/repo.
