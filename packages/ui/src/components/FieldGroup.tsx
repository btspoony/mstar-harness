/**
 * A fact block: a definition list in one or two columns.
 *
 * Two columns above the two-column floor, one below — the container decides, not
 * the viewport. The block is separated from its neighbours by one hairline
 * (`DESIGN.md` § Spacing): no nested cards.
 * see packages/ui/design-system/prototype.html
 */
import type { ReactNode } from "react";


export type FieldGroupProps = {
  title: string;
  children: ReactNode;
  /** Field columns above the floor; 1 for a block whose values are long. see packages/ui/src/components/primitives.test.tsx */
  columns?: 1 | 2;
};

export function FieldGroup(props: FieldGroupProps) {
  return (
    // `.sec` is the prototype's fact block: a hairline, a title, then the fields. It is
    // deliberately NOT `.fields` — that class is a two-column grid, and putting it on the
    // section made the title take the first column and pushed every field into the second.
    // see packages/ui/src/styles/product.css
    <section className="sec">
      {/* `h2`, as the prototype's own fact blocks are. The heading level is invisible with
          `.sec-title`'s styling, but it is what a screen reader announces.
          see packages/ui/design-system/prototype.html */}
      <h2 className="sec-title">{props.title}</h2>
      <dl className={props.columns === 1 ? "fields one" : "fields"}>
        {props.children}
      </dl>
    </section>
  );
}
