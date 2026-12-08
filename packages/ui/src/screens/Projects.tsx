/**
 * see packages/ui/src/screens/Projects.tsx - `Projects` — the list (IA §8.2).
 *
 * Facts: title, id, project lifecycle, open-issue count, description when there
 * is one.
 *
 * `_default` is a real row with a real state. It is the project the store assigns
 * unattributed records to (compass D12), it has no roadmap row, and hiding it
 * would hide the fact that the harness keeps a default bucket at all. The
 * "no roadmap row" condition belongs to the roadmap feature's arm, not to this
 * list — a list has no feature body to degrade.
 */
import { Panel, PanelBody, PanelFoot, PanelHead } from "../components/Panel.tsx";
import { EmptyState, type AbsenceArm } from "../components/EmptyState.tsx";
import { ProjectListRow } from "../components/ProjectListRow.tsx";
import type { ProjectListModel } from "../view-model/projects.ts";

/** The project list card's own head. */
const LIST_HEAD_ID = "ms-projects-list";

/** Every visible string this screen needs. Task 5 supplies them. */
export type ProjectsCopy = {
  pageTitle: string;
  /** The head's three segments: the store's count, the open issues across these projects,
   *  and what a project owns. */
  totalMeta: (n: number) => string;
  openIssuesMeta: (n: number) => string;
  headNote: string;
  tableCaption: string;
  /** The list card's head and its one-line instruction. */
  listHeading: string;
  listMeta: string;
  /** see packages/ui/src/screens/Projects.tsx - The prototype's footer: lifecycle is the project row's, not execution. */
  lifecycleNote: string;
  noLifecycle: string;
  openIssues: (count: number) => string;
  noDescription: string;
  empty: { labelWord: string; heading: string; body: string; hint: string };
  unavailable: { labelWord: string; heading: string; body: string };
  absent: { labelWord: string; heading: string; body: string; pointer: string };
};

export type ProjectsProps = {
  model: ProjectListModel;
  copy: ProjectsCopy;
  onOpen?: (projectId: string) => void;
};

export function Projects(props: ProjectsProps) {
  const { model, copy } = props;
  // Every project the store holds: `ProjectListDTO` is unpaged, so summing the rows is
  // summing the store. shortcut: a page-limited project list would make this understate
  // the head. upgrade: a DTO-level aggregate, if one is added.
  const openIssues =
    model.rows.kind === "populated" ? model.rows.value.reduce((sum, row) => sum + row.openIssues, 0) : 0;

  return (
    <article className={"screen"} data-ms-screen="projects">
      {/* The prototype heads every screen with `.screen-head`; `.screen-head h1`
          carries the 16/24/600 title rule, and a bare h1 falls back to the
          document heading instead. */}
      <div className="screen-head">
        <h1>{copy.pageTitle}</h1>
        {/* The prototype's head: the store's count, the open issues across these projects,
            then what a project owns. */}
        <div className="screen-meta">
          <span data-ms-count="">{copy.totalMeta(model.total)}</span>
          <span aria-hidden="true">·</span>
          <span data-ms-open-issues="">{copy.openIssuesMeta(openIssues)}</span>
          <span aria-hidden="true">·</span>
          <span>{copy.headNote}</span>
        </div>
      </div>

      {model.rows.kind === "populated" ? (
        <Panel labelledBy={LIST_HEAD_ID}>
          <PanelHead id={LIST_HEAD_ID} title={copy.listHeading} meta={copy.listMeta} />
          {/* An unclassed div: the prototype wraps the rows in a bare `div`, not a
              `.panel-body`, so the rows keep their own rhythm. */}
          <div data-ms-projects="">
            {/* The prototype lists projects as rows, not as a table: a dot, the name,
                the store's id, the description, then the open count and the arrow. The
                row is the shared `ProjectListRow`, which the overview's collaboration
                panel draws too, so the two screens cannot disagree about a project. */}
            {model.rows.value.map((row) => (
              <ProjectListRow
                key={row.projectId}
                row={row}
                openIssues={copy.openIssues(row.openIssues)}
                noDescription={copy.noDescription}
                noLifecycle={copy.noLifecycle}
                dataAttributes={{ "data-ms-project": row.projectId }}
                onOpen={props.onOpen === undefined ? undefined : () => props.onOpen?.(row.projectId)}
              />
            ))}
          </div>
          <PanelFoot>
            <span className="muted t-11" data-ms-project-note="">{copy.lifecycleNote}</span>
          </PanelFoot>
        </Panel>
      ) : (
        <Panel>
          <PanelBody>
            {model.rows.kind === "unavailable" ? (
              <EmptyState
                arm="unavailable"
                labelWord={copy.unavailable.labelWord}
                heading={copy.unavailable.heading}
                body={copy.unavailable.body}
                reason={model.rows.reason}
              />
            ) : model.rows.kind === "not-applicable" ? (
              <EmptyState
                arm="not-applicable"
                labelWord={copy.absent.labelWord}
                heading={copy.absent.heading}
                body={copy.absent.body}
                detail={model.rows.reason}
              />
            ) : (
              <EmptyState
                arm={model.rows.kind as AbsenceArm}
                labelWord={copy.empty.labelWord}
                heading={copy.empty.heading}
                body={copy.empty.body}
                hint={model.rows.kind === "empty" ? copy.empty.hint : undefined}
                pointer={model.rows.kind === "absent" ? copy.absent.pointer : undefined}
              />
            )}
          </PanelBody>
        </Panel>
      )}
    </article>
  );
}
