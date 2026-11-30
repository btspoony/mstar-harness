---
name: amazing-e2e-check
description: Run explicitly requested E2E, browser, device, or installed-deployment scenarios in an independent verification workflow.
input: "[environment/device] [scenarios]"
---

# Independent E2E Check

## Entry

- Work mode: `direct · verification`
- View: `ops-engineer`
- Boot: `drt` → `mstar-harness-core` → `references/entry-contract.md` → `mstar-roles` → `references/ops-engineer.md` → `mstar-e2e`
- Exit: evidence report

Run explicitly requested end-to-end checks and report what they proved.

## Execute

Execute **`mstar-e2e`** in this session with the user's environment/device, scenario scope and authorization. The skill owns scope boundaries, evidence capture and closure; routine development acceptance does not authorize E2E or insert it into an iteration.

Only checks the request authorizes are run. The report goes to the path the request names (else the path `mstar-e2e` § direct verification states) and names each command, environment and result; no workflow or plan row is registered.
