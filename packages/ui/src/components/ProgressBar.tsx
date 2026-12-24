/**
 * A measured fraction, never a series: `done/total` on a milestone, a plan or a
 * plan board column. The issue-flow series has its own chart component
 * (`IssueFlowChart`); this primitive never draws a series.
 *
 * The bar is decoration on top of the text: `aria-valuenow`/`aria-valuemax`
 * carry the same numbers for a screen reader, and the caller renders the
 * `3/6` label beside it (the product never shows a bar alone).
 * see packages/ui/design-system/prototype.html
 */

export type ProgressBarProps = {
  done: number;
  total: number;
  /** `success` once the fraction is complete; `accent` while it is moving. see packages/ui/design-system/prototype.html */
  tone?: "accent" | "success";
  label?: string;
};

/** The clamped percentage a bar paints, so an out-of-range input cannot overflow. */
export function progressPercent(done: number, total: number): number {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0) return 0;
  const ratio = (done / total) * 100;
  return Math.min(100, Math.max(0, Math.round(ratio)));
}

export function ProgressBar(props: ProgressBarProps) {
  const percent = progressPercent(props.done, props.total);
  const complete = percent === 100 && props.total > 0;
  return (
    <span
      // The prototype paints the completed bar through this class, not the tone attribute
      // (see packages/ui/design-system/prototype.html: `.bar.is-done > i`); the module that carried the attribute's
      // own success rule was deleted, so a complete bar otherwise stayed accent-coloured.
      className={complete ? "bar is-done" : "bar"}
      role="progressbar"
      aria-valuenow={props.done}
      aria-valuemin={0}
      aria-valuemax={props.total}
      aria-label={props.label}
      data-ms-progress-tone={complete ? "success" : (props.tone ?? "accent")}
    >
      <i style={{ inlineSize: `${percent}%` }} />
    </span>
  );
}
