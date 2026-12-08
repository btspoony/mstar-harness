/**
 * One project row, in the prototype's `.rm-project-row` form (`prototype.html`, the
 * project list): lifecycle dot, name, store id, description, open count, arrow.
 *
 * The projects list and the overview's collaboration panel both draw a project, so
 * they draw it with one component: two copies of this markup disagree the first time
 * one of them gains a fact, and the `.rm-project-desc` rule (`product.css`) — the
 * element that pushes the count to the row's right edge and wraps under the 620px
 * container — only applies to that exact spelling.
 *
 * The row owns the markup and the affordance, never the wording: every string arrives
 * from the screen's own copy family, because the two screens state the count in their
 * own voice. `hook` is the caller's own row attribute, so a test can address a row by
 * the screen it belongs to.
 *
 * A host without a project destination passes no `onOpen`: the row then states no
 * affordance at all — no link role, no pointer cursor, no hover wash, no arrow — so it
 * cannot look like a control that does nothing.
 */
import type { KeyboardEvent } from "react";

import type { ProjectRow } from "../view-model/projects.ts";

export type ProjectListRowProps = {
  row: ProjectRow;
  /** `N open` in the screen's own words. */
  openIssues: string;
  /** What to print where the read carries no description. */
  noDescription: string;
  /** The dot's accessible name when the read carries no lifecycle. */
  noLifecycle: string;
  /** The caller's own row attribute, e.g. `data-ms-project`. */
  dataAttributes: Record<string, string>;
  /** Absent when the host has no project destination. */
  onOpen?: () => void;
};

export function ProjectListRow(props: ProjectListRowProps) {
  const { row } = props;
  const interactive = props.onOpen !== undefined;
  return (
    <div
      className={interactive ? "rm-project-row" : "rm-project-row is-static"}
      {...props.dataAttributes}
      {...(interactive
        ? {
            role: "link",
            tabIndex: 0,
            onClick: props.onOpen,
            onKeyDown: (event: KeyboardEvent) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              props.onOpen?.();
            },
          }
        : {})}
    >
      {/* The lifecycle rides the dot's accessible name, never a second visible label
          beside the name; the word is identifier text and is not translated. */}
      <span
        className={`dot tone-${row.lifecycleTone}`}
        role="img"
        aria-label={row.lifecycle === "" ? props.noLifecycle : row.lifecycle}
      />
      <span className="rm-project-name">{row.title}</span>
      <span className="mono t-11 muted">{row.projectId}</span>
      <span className="rm-project-desc trunc" title={row.description ?? props.noDescription}>
        {row.description ?? props.noDescription}
      </span>
      <span className="mono t-12">{props.openIssues}</span>
      {interactive ? (
        <span className="muted" aria-hidden="true">
          →
        </span>
      ) : null}
    </div>
  );
}
