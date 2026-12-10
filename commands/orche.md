---
name: orche
description: "Pure coordination between agent sessions: resolve the host channel, relay one bounded message to a named agent and report its answer. No lifecycle, plan, dispatch or approval authority."
input: "[target] [question|request]"
---
# Orche

## Entry

- Mode: `direct · coordination`; View: none — one seat, no routed role; Exit: communication report.
- Authority: resolve an address, send one bounded message, collect the answer, keep orchestrator memory; carrier discovery, send, read, wait and cleanup of a channel this orchestrator opened are its only executable surface. No plan, workflow row, Assignment, Done, approval, edit or commit.
- Escalation: implementation, planning or approval routes to the `pm` or `drt` session that owns it, or back to the user.
- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host; memory=relevant-only; references/omp.md=host-omp; references/herdr-core.md=host-herdr-core; references/dsh.md=host-dsh`

The Closure line is the only startup loading instruction; the task card separates startup from the carrier mechanics each step reads on demand, and owns the communication loop, the delivery states and the missing-channel refusal.
