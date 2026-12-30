# Auditable Empirical Research Card & Graduated Autonomy (`L0` / `L1`)

Apply when `.agents/skills/{design-principles,project-goals}/SKILL.md` exist or a proposal weighs a nontrivial tradeoff. Zero CLI, store, or plugin required.

## Auditable Empirical Research Card

Attach these four compact fields before recommending a direction or locking a nontrivial plan:

```markdown
### Empirical Research Card
- **Principle alignment & conflicts**: `<P# IDs; tie-breaker order; triggered counter-example or "none">`
- **Subsystem goal & guardrail impact**: `<project-goals row; Baseline -> Target direction; guardrail touched>`
- **Live read-only probe**: `<file/command/source + observed output>` — Verified: `<fact>` | Assumption: `<unverified hypothesis>`
- **Flip condition**: `<smallest observable result that reverses the recommendation>`
```

1. **Principle alignment & conflicts**: cite relevant `P#` IDs from `design-principles`, state the tie-breaker order when principles pull apart, and name any triggered counter-example. Unresolved `P#` vs `P#` conflicts stay `L0`.
2. **Subsystem goal & guardrail impact**: name the affected `project-goals` row, state `Baseline -> Target` direction (`unknown` when unmeasured — never invent numbers), and flag any guardrail touched.
3. **Live read-only probe**: cite the exact file, command, or primary source checked and what it returned. Explicitly separate **verified fact** from **hypothesis / unverified assumption**.
4. **Flip condition**: define the smallest observable test or measurement that would reverse the recommendation.

## Graduated Autonomy & Revocation (`L0` / `L1`)

| Tier | Entry condition | Required behavior |
| --- | --- | --- |
| **`L0` — Mandatory Stop** | Security/auth/secrets/billing; merge/publish/GA authorization; irreversible API/schema/data contracts; unresolved `P#` vs `P#` conflicts; guardrail breaches; uncalibrated domains (no recorded `l1Eligible: true` from `audit decision-eval score`: `>=85%` on `>=5` cases). | Stop and ask the Owner before acting. Defaults, confidence scores, or silence never authorize an `L0` action. |
| **`L1` — Opt-In Reversible Autonomy** | Active **only** when explicitly delegated by the Owner (never silent). Reversible with clean rollback, unambiguous `P#` tie-breaker, and clean live probe. | Proceed and record an **async Decision Log** (plan/Goal Contract or `{NOTES_DIR}` bundle) citing `P#`, probe, rollback, and calibration source. |

### Single-Override Revocation (Circuit Breaker)

- **Any single Owner override** (`Revise` or overriding a recommendation) in an `L1` class **immediately demotes** it back to `L0` ask-first.
- **Record & re-read**: persist active `L1` delegations and revocations in `.agents/skills/design-principles/SKILL.md` under `## Autonomy Tiers & Revocation (L0 / L1)`; read it (plus any Owner-authored `owner-decisions.md` receipt, read-only) before reusing any `L1` opt-in.
- It stays `L0` until a counter-example is added to `design-principles` and recalibrated with explicit Owner opt-in.

## Caller Integration

- **`mstar-prepare` Step 1**: fill the 4-field card and `L0`/`L1` check before Goal Contract or plan lock.
- **`mstar-wish` Step 1**: record card and `L0`/`L1` tier inline (standalone closure; no cross-skill load) before picking a lead approach.
- **`mstar-solution-options`**: include the card beside the option set, tying each tier to `P#`, `project-goals`, probe, and flip condition.
