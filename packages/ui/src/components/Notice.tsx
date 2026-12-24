/**
 * A reason, in place — never a page.
 *
 * `Notice` is how a degraded member explains itself (IA §5 `unavailable`): the
 * panel keeps its place and its neighbours, and this line carries the read's own
 * message verbatim. It is distinct from `EmptyState` on purpose — a failed read
 * is not an absence, and the two must never share a component.
 * see packages/ui/src/components/primitives.test.tsx
 */
import type { ReactNode } from "react";


export type NoticeProps = {
  /** The reason, verbatim from the store or the transport. see packages/ui/src/components/primitives.test.tsx */
  reason: string;
  /** A caller-supplied lead (for example "Could not read the milestone board"). see packages/ui/design-system/prototype.html */
  lead?: string;
  tone?: "warning" | "danger";
  children?: ReactNode;
};

export function Notice(props: NoticeProps) {
  return (
    <p className="absence" data-ms-notice-tone={props.tone ?? "warning"} role="status">
      <span className="absence-word" aria-hidden="true" />
      <span className="absence-body">
        {props.lead === undefined ? null : <span className="absence-head">{props.lead}</span>}
        <span className="absence-reason" data-ms-reason="">
          {props.reason}
        </span>
        {props.children}
      </span>
    </p>
  );
}
