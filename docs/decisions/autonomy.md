---
kind: "autonomy"
sync_commit: "465ec6904494bc2c9dc5ddc26bdf0bdbdd90be62"
covered_paths:
  - "skills/mstar-delivery/references/pr-delivery.md"
---

# Autonomy Tiers & Revocation (L0 / L1)

## L0 — Mandatory stop (ask Owner first)

- Security, auth, secrets, billing, and irreversible data or API contracts.
- Merge, publish, and GA authorization.
- Unresolved principle conflicts (`P#` vs `P#`) and guardrail breaches.
- Domains without a calibrated close-call eval or with `< 85%` agreement.

## L1 — Opt-in reversible autonomy

- Active only when the Owner explicitly delegates that decision class; never silent.
- Requires a reversible change, unambiguous `P#` coverage, a clean live read-only probe, and an async Decision Log citing `P#`, probe, rollback command, and calibration source.

## Single-override revocation ledger

- Any single Owner override (`Revise` or overriding a recommendation) in an `L1` class immediately demotes it back to `L0` ask-first until a counter-example is added to `principles.md` or `precedents/` and recalibrated.

| Date | Class | Override | Status |
| --- | --- | --- | --- |
| — | — | — | — |
