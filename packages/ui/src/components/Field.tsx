/**
 * One label/value pair of a fact block.
 *
 * A definition-list pair, not a card: the detail pages group facts with
 * hairlines and a label column, and the value is the only thing a reader reads.
 * The value slot accepts any node (a `StatusDot`, a `TruncatedText`, plain text).
 * see packages/ui/design-system/prototype.html
 */
import type { ReactNode } from "react";


export type FieldProps = {
  /** Localized field label. see packages/ui/README.md */
  label: string;
  children: ReactNode;
  mono?: boolean;
};

export function Field(props: FieldProps) {
  return (
    <div className="field">
      <dt>{props.label}</dt>
      <dd className={props.mono === true ? "mono" : undefined}>{props.children}</dd>
    </div>
  );
}
