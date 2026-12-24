/**
 * The status vocabulary every screen shares: enum orders, tone assignment, plan
 * bucketing and the five gate steps.
 *
 * Two rules from `DESIGN.md` are implemented here rather than in components, so
 * no component can invent its own mapping:
 *
 *  - the tone is a **secondary cue**; the label is the signal (so every helper
 *    returns a tone *and* keeps the literal enum value as its input, untouched);
 *  - a fact the read could not determine is never rendered as `0` — the gate
 *    step is `null`-able and the plan bucket keeps `Blocked` separate.
 */
import { ISSUE_DISPOSITION_VALUES, ISSUE_KIND_VALUES, ISSUE_SEVERITY_VALUES } from "../issue-vocabulary.generated.ts";

/**
 * The status tones of `DESIGN.md` § Status treatments, plus `accent`.
 *
 * `accent` is the sixth because the prototype draws three states in it — `tone-running`,
 * `tone-active` and `tone-inprogress` all resolve to `--ms-accent`. Folding `active` into
 * `success` made a blue dot green, which the colour-blindness rule does not mind and the
 * prototype does.
 */
export const TONES = ["danger", "warning", "success", "neutral", "purple", "accent"] as const;

/** One status tone. `StatusDot` takes this plus the literal enum label. */
export type Tone = (typeof TONES)[number];

/**
 * Issue severity, most severe first — also the residual panel's row order.
 * Re-exported from the generated browser projection (`packages/ui/scripts/generate-issue-vocabulary.ts`)
 * so the UI cannot drift from the engine contract while avoiding a runtime engine import.
 */
export const SEVERITIES = ISSUE_SEVERITY_VALUES;

/**
 * Issue disposition vocabulary; everything but `open` is terminal.
 *
 * Re-exported from the generated browser projection of the engine's own tuple
 * (`packages/ui/scripts/generate-issue-vocabulary.ts`), so a host filter can never offer a
 * disposition the store refuses or omit one it accepts. The UI package cannot
 * import the engine by value (it would pull SQLite into both bundles).
 */
export const DISPOSITIONS = ISSUE_DISPOSITION_VALUES;

/**
 * Issue kinds, in the order the filter offers them.
 * Re-exported from the generated browser projection (`packages/ui/scripts/generate-issue-vocabulary.ts`).
 */
export const ISSUE_KINDS = ISSUE_KIND_VALUES;

/**
 * Severity → tone. `critical` and `high` are danger; the rest were neutral in the
 * confirmed design, and the label carries the rank.
 */
export function severityTone(severity: string): Tone {
  return severity === "critical" || severity === "high" ? "danger" : "neutral";
}

/** Whether a severity carries the emphasis weight (`DESIGN.md` § Status). */
export function severityIsEmphasised(severity: string): boolean {
  return severity === "critical" || severity === "high";
}

/**
 * Disposition → tone. Green means *resolved only*: `waived`, `duplicate`,
 * `superseded` and `obsolete` are terminal but they are not successes, so they
 * get the terminal tone and stay visually distinct.
 */
export function dispositionTone(disposition: string): Tone {
  if (disposition === "resolved") return "success";
  if (disposition === "open") return "neutral";
  return "purple";
}

/**
 * The prototype's own three: `active -> active` (accent dot), `planned -> todo` (neutral
 * dot), `delivered -> done` (success dot). The tone words are the CSS classes, not a
 * severity judgement — `active` reads as accent there, which `neutral` would lose.
 */
export function milestoneStatusTone(status: string | null): Tone {
  switch (status) {
    case "active":
      return "accent";
    case "planned":
      return "neutral";
    case "delivered":
      return "success";
    case "dropped":
      return "purple";
    default:
      return "neutral";
  }
}
