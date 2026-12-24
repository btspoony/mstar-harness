/**
 * The four absence arms of IA §5 — ONE component, four structures.
 *
 * Not a generic "no data" box, and not four ad-hoc implementations: the four
 * states are distinguished by **copy family and structure**, and each carries
 * its own label word in text so the states stay distinguishable in greyscale and
 * under forced colors (IA §5 rule 2).
 *
 * | arm | means | structure |
 * | --- | --- | --- |
 * | `not-applicable` | the subject does not resolve | heading + one sentence naming the undetermined subject (`detail`) |
 * | `absent` | the concept is not declared | heading + absence line + a pointer to where it does exist |
 * | `empty` | the read succeeded, nothing there | heading + explanatory line + the point-of-entry hint |
 * | `unavailable` | the read failed | heading + the read's own reason, warning tone, panel keeps its place |
 *
 * `unavailable` does not live here in spirit — `Notice` carries a reason for a
 * member that degrades. This component renders it only when the whole subject is
 * unavailable and needs the label word and the heading with it; a member-level
 * failure uses `Notice`.
 * see packages/ui/design-system/prototype.html
 */
import type { ReactNode } from "react";


/** The four absence arms. `populated` and `loading` are not absences. */
export type AbsenceArm = "not-applicable" | "absent" | "empty" | "unavailable";

export type EmptyStateProps = {
  arm: AbsenceArm;
  /**
   * The state's own label word, rendered as text (IA §5 rule 2). The caller
   * passes the localized word. see packages/ui/README.md
   */
  labelWord: string;
  /** The panel heading stays even when the body is absent (IA §5 structure). see packages/ui/src/components/primitives.test.tsx */
  heading: string;
  body: string;
  /** The read's own reason — `unavailable` only. see packages/ui/src/components/primitives.test.tsx */
  reason?: string;
  /**
   * Which subject the answer is undetermined FOR — `not-applicable` only. It is
   * not the read's failure (`reason`) and not a pointer to another screen: it is
   * the fact the read could not scope, stated so the reader knows what is
   * missing rather than only that something is.
   * see packages/ui/src/components/primitives.test.tsx
   */
  detail?: string;
  /** Where the concept DOES exist — `absent` only. see packages/ui/src/components/primitives.test.tsx */
  pointer?: ReactNode;
  /** The operation that would create a record — `empty` only. see packages/ui/src/components/primitives.test.tsx */
  hint?: ReactNode;
};

export function EmptyState(props: EmptyStateProps) {
  return (
    <section className="absence" data-ms-absence={props.arm}>
      <p className="absence-head">
        <span className="absence-word" data-ms-label-word="">
          {props.labelWord}
        </span>
        <span className="absence-heading">{props.heading}</span>
      </p>
      <p className="absence-body">{props.body}</p>
      {props.arm === "unavailable" ? (
        <p className="absence-reason" data-ms-reason="">
          {props.reason ?? props.body}
        </p>
      ) : null}
      {props.arm === "not-applicable" && props.detail !== undefined ? (
        <p className="absence-detail" data-ms-detail="">
          {props.detail}
        </p>
      ) : null}
      {props.arm === "absent" && props.pointer !== undefined ? (
        <p className="absence-pointer" data-ms-pointer="">
          {props.pointer}
        </p>
      ) : null}
      {props.arm === "empty" && props.hint !== undefined ? (
        <p className="absence-hint" data-ms-hint="">
          {props.hint}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Which `empty` a filtered list earns.
 *
 * An empty result under non-default filters is **not** the same fact as an empty
 * store: one says "nothing matches", the other says "nothing exists". They get
 * different copy families so a translation pass cannot flatten them (IA §5 rule
 * 5).
 */
export function listEmptyFamily(filtersActive: boolean): {
  arm: Extract<AbsenceArm, "empty">;
  family: "state.empty.filtered" | "state.empty.store";
} {
  return { arm: "empty", family: filtersActive ? "state.empty.filtered" : "state.empty.store" };
}
