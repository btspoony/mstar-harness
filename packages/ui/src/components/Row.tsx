/**
 * A compact list row for surfaces that are NOT a table: the plan board and the
 * milestone rows.
 *
 * Slots rather than a schema, because each caller leads with a different primary —
 * an id, a title or a name; what they share is the rhythm — 26–32px, a hairline
 * between rows, and the trailing value pushed to the end. A row never grows to fit
 * a badge.
 * see packages/ui/design-system/prototype.html
 */
import type { ReactNode } from "react";


export type RowProps = {
  leading?: ReactNode;
  primary: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  /** Called on click/Enter/Space; the caller owns navigation. see packages/ui/README.md */
  onActivate?: () => void;
  tall?: boolean;
  rowClass?: string;
};

export function Row(props: RowProps) {
  const interactive = props.onActivate !== undefined;
  return (
    <div
      className={[props.rowClass, props.tall === true ? "row row-tall" : "row"].filter(Boolean).join(" ")}
      data-ms-row=""
      {...(interactive
        ? {
            role: "button",
            tabIndex: 0,
            onClick: props.onActivate,
            onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              props.onActivate?.();
            },
          }
        : {})}
    >
      {props.leading === undefined ? null : <span className="row-leading">{props.leading}</span>}
      <span className="row-primary">{props.primary}</span>
      {props.meta === undefined ? null : <span className="row-meta-inline">{props.meta}</span>}
      {props.trailing === undefined ? null : <span className="row-trailing">{props.trailing}</span>}
    </div>
  );
}
