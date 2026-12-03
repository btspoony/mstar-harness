/**
 * `Iterations` — the list (IA §8.2).
 *
 * Facts: iteration id, the compass document's Git title, the EXECUTION lifecycle
 * (`active` / `completed` / `stopped` — plan Task 5), the projected execution (its
 * workflow status), the delivery position (gate step of five), plan `done/total`
 * from the compass's own membership, started / ended. **No counters.**
 */
import { DataTable, type DataTableColumn } from "../components/DataTable.tsx";
import { FilterBar } from "../components/FilterBar.tsx";
import { Panel, PanelBody, PanelFoot, PanelHead } from "../components/Panel.tsx";
import { EmptyState, type AbsenceArm } from "../components/EmptyState.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { TruncatedText } from "../components/TruncatedText.tsx";
import { DEFAULT_ITERATION_FILTERS, type IterationFilters, type IterationListModel, type IterationRow } from "../view-model/iterations.ts";
import type { Tone } from "../view-model/status.ts";

/** Every visible string this screen needs. Task 5 supplies them. */
export type IterationsCopy = {
  pageTitle: string;
  /** The head's three segments: the store's count, how many are active, and what an
   *  iteration is here. */
  totalMeta: (n: number) => string;
  activeMeta: (n: number) => string;
  headNote: string;
  tableCaption: string;
  /** The filter card's own head. */
  /** The prototype's footer: where "active" and the execution column come from. */
  membershipNote: string;
  filters: {
    lifecycle: string;
    search: string;
    clear: string;
    any: string;
    results: (shown: number, total: number) => string;
  };
  columns: {
    id: string;
    title: string;
    lifecycle: string;
    execution: string;
    delivery: string;
    plans: string;
    started: string;
  };
  /** `step N of 5`, or the copy for an iteration that records no compass. */
  gateStep: (step: number, of: number) => string;
  noCompass: string;
  /** Said in place of every execution fact when the execution overlay could not be read. */
  executionUnavailable: string;
  /** The plan fallback when the overlay is unread: membership is known, status is not. */
  plansUnavailable: (total: number) => string;
  /** Said in the execution column when no workflow is registered. */
  noExecution: string;
  notStarted: string;
  plansProgress: (done: number, total: number) => string;
  /** The termination of a read that has no rows to show. */
  empty: { labelWord: string; heading: string; body: string; hint: string };
  unavailable: { labelWord: string; heading: string; body: string };
};

export type IterationsProps = {
  model: IterationListModel;
  copy: IterationsCopy;
  onOpen?: (iterationId: string) => void;
  /** The current filter state; absent means unfiltered (a host without filters). */
  filters?: IterationFilters;
  onFiltersChange?: (filters: IterationFilters) => void;
};

/** The filter panel's accessible name; the head carries the id. */
const FILTERS_HEAD_ID = "ms-iterations-filters";

export function Iterations(props: IterationsProps) {
  const { model, copy } = props;
  // "Active" is the EXECUTION lifecycle's word (plan Task 5): the model counts the
  // store's rows whose workflow is still running, not the current filter result.
  const activeCount = model.active;
  const filters = props.filters ?? DEFAULT_ITERATION_FILTERS;

  const columns: DataTableColumn<IterationRow>[] = [
    { key: "id", header: copy.columns.id, width: "310px", render: (row) => <span className={"mono t-12"}>{row.iterationId}</span> },
    {
      key: "title",
      header: copy.columns.title,
      render: (row) =>
        row.title === null ? <span className={"muted"}>{copy.notStarted}</span> : <TruncatedText text={row.title} />,
    },
    {
      // The lifecycle column IS the execution lifecycle (plan Task 5): `active` /
      // `completed` / `stopped`.
      key: "lifecycle",
      header: copy.columns.lifecycle,
      width: "110px",
      secondary: true,
      render: (row) => (
        <span className={"mono t-12"}>{row.executionUnavailable ? copy.executionUnavailable : row.executionLifecycle}</span>
      ),
    },
    {
      key: "execution",
      header: copy.columns.execution,
      width: "210px",
      secondary: true,
      // The prototype prints the projection's own words: `running · phase-2-execute`.
      // The compass status is a different fact and lives on the detail screen.
      // Terminal iterations carry a projected workflow row too (engine plan merge),
      // so a completed one answers instead of saying "No execution".
      render: (row) => (
        <span className={"mono t-11"}>
          {row.executionUnavailable ? copy.executionUnavailable : (row.execution ?? copy.noExecution)}
        </span>
      ),
    },
    {
      key: "plans",
      header: copy.columns.plans,
      width: "90px",
      secondary: true,
      align: "end",
      // The prototype's numeric columns carry `.t-num` on both cells: right-aligned,
      // tabular figures, mono, secondary tone.
      cellClass: "t-num",
      headerClass: "t-num",
      render: (row) => (
        <span>
          {row.executionUnavailable ? copy.plansUnavailable(row.plansTotal) : copy.plansProgress(row.plansDone, row.plansTotal)}
        </span>
      ),
    },
  ];

  // One vocabulary in the row meta: the same execution lifecycle the column prints,
  // then the compass and the numbers.
  const meta = (row: IterationRow) =>
    [
      row.executionUnavailable ? copy.executionUnavailable : row.executionLifecycle,
      row.compassStatus ?? copy.noCompass,
      row.gatePosition === null
        ? row.executionUnavailable
          ? copy.executionUnavailable
          : copy.noCompass
        : copy.gateStep(row.gatePosition.step, row.gatePosition.of),
      row.executionUnavailable ? copy.plansUnavailable(row.plansTotal) : copy.plansProgress(row.plansDone, row.plansTotal),
      row.startedAt,
    ]
      .filter((part): part is string => part !== null && part !== "")
      .join(" · ");

  return (
    <article className={"screen"} data-ms-screen="iterations">
      {/* The prototype heads every screen with `.screen-head`; `.screen-head h1`
          carries the 16/24/600 title rule, and a bare h1 falls back to the
          document heading instead. */}
      <div className="screen-head">
        <h1>{copy.pageTitle}</h1>
        {/* The prototype's head: the store's count, how many are active, then what
            "iteration" means here — discovered compass documents, not execution state. */}
        <div className="screen-meta">
          <span data-ms-count="">{copy.totalMeta(model.total)}</span>
          <span aria-hidden="true">·</span>
          <span data-ms-active="">{copy.activeMeta(activeCount)}</span>
          <span aria-hidden="true">·</span>
          <span>{copy.headNote}</span>
        </div>
      </div>

      {model.rows.kind === "populated" ? (
        <>
          <Panel labelledBy={FILTERS_HEAD_ID}>
            <PanelHead id={FILTERS_HEAD_ID}>
            <FilterBar
              fields={[
                {
                  key: "lifecycle",
                  label: copy.filters.lifecycle,
                  value: filters.lifecycle,
                  options: [
                    { value: "", label: copy.filters.any },
                    ...model.lifecycles.map((value) => ({ value, label: value })),
                  ],
                },
              ]}
              onFieldChange={(key, value) => props.onFiltersChange?.({ ...filters, [key]: value })}
              search={{
                value: filters.q,
                placeholder: copy.filters.search,
                onChange: (value) => props.onFiltersChange?.({ ...filters, q: value }),
              }}
              applied={[
                ...(filters.lifecycle === ""
                  ? []
                  : [{ key: "lifecycle", text: `${copy.filters.lifecycle}: ${filters.lifecycle}` }]),
                ...(filters.q.trim() === "" ? [] : [{ key: "q", text: filters.q }]),
              ]}
              onClearFilter={(key) => props.onFiltersChange?.({ ...filters, [key]: "" } as IterationFilters)}
              onClearAll={() => props.onFiltersChange?.({ ...DEFAULT_ITERATION_FILTERS })}
              clearLabel={copy.filters.clear}
              resultSummary={copy.filters.results(model.filtered, model.total)}
            />
            </PanelHead>
            {/* No PanelBody: the prototype's panel is `.panel-head`, `.table-wrap`,
                `.panel-foot` as three siblings. */}
            <DataTable
              caption={copy.tableCaption}
              columns={columns}
              rows={model.rows.value}
              rowKey={(row) => row.iterationId}
              meta={meta}
              onRowActivate={props.onOpen === undefined ? undefined : (row) => props.onOpen?.(row.iterationId)}
            />
            <PanelFoot>
              {/* The prototype's footer explains where the two facts come from, so a
                  reader knows "active" is the execution lifecycle and the execution
                  column is a projection over the compass documents. */}
              {model.executionUnavailable ? (
                <span className="muted t-11" data-ms-execution-unavailable="">
                  {copy.executionUnavailable}
                </span>
              ) : null}
              <span className="muted t-11" data-ms-iteration-note="">
                {copy.membershipNote}
              </span>
            </PanelFoot>
          </Panel>
        </>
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
                labelWord={copy.empty.labelWord}
                heading={copy.empty.heading}
                body={copy.empty.body}
                detail={model.rows.reason}
              />
            ) : (
              <EmptyState
                arm={model.rows.kind as AbsenceArm}
                labelWord={copy.empty.labelWord}
                heading={copy.empty.heading}
                body={copy.empty.body}
                hint={model.rows.kind === "empty" ? copy.empty.hint : undefined}
              />
            )}
          </PanelBody>
        </Panel>
      )}
    </article>
  );
}
