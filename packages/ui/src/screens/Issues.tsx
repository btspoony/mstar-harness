/**
 * `Issues` — the list (IA §8.2). see packages/ui/design-system/prototype.html
 *
 * Facts: id, title, severity, disposition, kind, milestone, last activity;
 * the existing filters (disposition, kind, severity, query, paging). **No
 * counters in a footer** — the totals that matter are the pager's
 * range and the filtered result line, both of which say what they count.
 *
 * The four absence states are the list's own state machine, and the two empty
 * ones are different facts (IA §5):
 *
 *   - `filtered-empty` — the filters matched nothing, and clearing them may help;
 *   - `store-empty`    — nothing exists at all, and clearing them will not help.
 *
 * Both come from `state.ts` / `listEmptyFamily`; the screen never picks an arm.
 */
import { DataTable, type DataTableColumn } from "../components/DataTable.tsx";
import { EmptyState, listEmptyFamily, type AbsenceArm } from "../components/EmptyState.tsx";
import { FilterBar, type AppliedFilter } from "../components/FilterBar.tsx";
import { LiveRegion } from "../components/LiveRegion.tsx";
import { Notice } from "../components/Notice.tsx";
import { Panel, PanelBody, PanelFoot, PanelHead } from "../components/Panel.tsx";
import { Pager } from "../components/Pager.tsx";
import { IssueFlowTable, type IssueFlowTableCopy } from "../components/IssueFlowTable.tsx";
import { IssueFlowChart } from "../components/IssueFlowChart.tsx";
import { Collapsible } from "../components/Collapsible.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { TruncatedText } from "../components/TruncatedText.tsx";
import {
  DEFAULT_ISSUE_FILTERS,
  activeIssueFilters,
  isDefaultIssueFilters,
  type IssueFilters,
  type IssueListModel,
  type IssueQuery,
  type IssueRow,
} from "../view-model/issues.ts";
import type { IssueFlowSeries } from "../view-model/overview.ts";

const FILTERS_HEAD_ID = "ms-issues-filters";

/** Every visible string this screen needs. */
export type IssuesCopy = {
  pageTitle: string;
  tableCaption: string;
  columns: {
    id: string;
    title: string;
    severity: string;
    disposition: string;
    kind: string;
    milestone: string;
    lastActivity: string;
  };
  filters: {
    disposition: string;
    kind: string;
    severity: string;
    search: string;
    clear: string;
  };
  anyOption: string;
  filtersHeading: string;
  /**
   * The result line in the screen head (see packages/ui/design-system/prototype.html): the SELECTED disposition, so `resolved`
   * is not described as `open`.
   */
  scope: (disposition: string) => string;
  /** The read's own ordering, stated so a reader knows what "first" means.
   * see packages/ui/src/screens/issues-screens.test.tsx */
  order: string;
  resultSummary: (total: number) => string;
  pager: { previous: string; next: string; range: (from: number, to: number, total: number) => string };
  filteredEmpty: { labelWord: string; heading: string; body: string; hint: string };
  storeEmpty: { labelWord: string; heading: string; body: string; hint: string };
  absent: { labelWord: string; heading: string; body: string; pointer: string };
  unavailable: { labelWord: string; heading: string; body: string };
};

export type IssuesProps = {
  model: IssueListModel;
  query: IssueQuery;
  copy: IssuesCopy;
  options: { disposition: readonly string[]; kind: readonly string[]; severity: readonly string[] };
  /** Report a whole query change; the caller owns the address bar.
   * see packages/ui/README.md */
  onQueryChange: (query: IssueQuery) => void;
  /** Open one issue; the caller owns routing.
   * see packages/ui/README.md */
  onOpen?: (id: string) => void;
  /**
   * The issue-flow series the prototype draws above the table. Optional because the
   * series is a separate read: a host without it renders the table alone, and the panel
   * simply is not there — never an empty frame.
   * see packages/ui/design-system/prototype.html
   */
  trend?: IssueFlowSeries;
  trendCopy?: IssuesTrendCopy;
};

/** The strings the issues screen's trend panel needs. */
export type IssuesTrendCopy = {
  heading: string;
  range: (first: string, last: string) => string;
  chartTitle: (first: string, last: string) => string;
  captured: string;
  retired: string;
  legend: (dated: number, recorded: number) => string;
  tableSummary: string;
  table: IssueFlowTableCopy;
};

function filterFields(copy: IssuesCopy, options: IssuesProps["options"], filters: IssueFilters) {
  const build = (key: "disposition" | "kind" | "severity", values: readonly string[]) => ({
    key,
    label: copy.filters[key],
    value: filters[key],
    options: [{ value: "", label: copy.anyOption }, ...values.map((value) => ({ value, label: value }))],
  });
  // The prototype's order on the row: Disposition | Kind | Severity. see packages/ui/design-system/prototype.html
  return [
    build("disposition", options.disposition),
    build("kind", options.kind),
    build("severity", options.severity),
  ];
}

export function Issues(props: IssuesProps) {
  const { model, query, copy } = props;
  const filters = query.filters;
  const applied: AppliedFilter[] = activeIssueFilters(filters).map((entry) => ({
    key: entry.field,
    text: `${copy.filters[entry.field === "q" ? "search" : entry.field]}: ${entry.value}`,
  }));

  // The prototype's sequence (`packages/ui/design-system/prototype.html:1199-1207`), without the retired
  // project tier: ID, Title, Kind, Severity, Disposition, Last activity.
  const columns: DataTableColumn<IssueRow>[] = [
    { key: "id", header: copy.columns.id, width: "86px", cellClass: "t-id", render: (row) => <span>{row.id}</span> },
    { key: "title", header: copy.columns.title, cellClass: "t-title t-strong", render: (row) => <TruncatedText text={row.title} /> },
    { key: "kind", header: copy.columns.kind, width: "112px", secondary: true, cellClass: "secondary", render: (row) => <span>{row.kind}</span> },
    {
      key: "severity",
      header: copy.columns.severity,
      width: "100px",
      secondary: true,
      render: (row) => <StatusDot label={row.severity} tone={row.severityTone} emphasis={row.severityEmphasised} mono />,
    },
    {
      key: "disposition",
      header: copy.columns.disposition,
      width: "104px",
      secondary: true,
      render: (row) => <StatusDot label={row.disposition} tone={row.dispositionTone} mono />,
    },

    {
      key: "lastActivity",
      header: copy.columns.lastActivity,
      width: "116px",
      secondary: true,
      align: "end",
      cellClass: "muted mono t-11",
      render: (row) => <span>{row.lastActivity}</span>,
    },
  ];

  /** The second line of a collapsed row: the facts the hidden columns carried.
   * see packages/ui/src/components/DataTable.tsx */
  const meta = (row: IssueRow) =>
    [row.kind, row.severity, row.disposition, row.milestoneId, row.lastActivity]
      .filter((part): part is string => part !== null && part !== "")
      .join(" · ");

  const filtered = !isDefaultIssueFilters(filters);
  const emptyCopy = filtered ? copy.filteredEmpty : copy.storeEmpty;
  const family = listEmptyFamily(filtered);

  return (
    <article className={"screen"} data-ms-screen="issues">
      <div className={"screen-head"}>
        <h1>{copy.pageTitle}</h1>
        {/* The prototype's screen meta: the count, its scope, and the ordering
            the read applies (see packages/ui/design-system/prototype.html, the issues screen's `.screen-meta`). The count lives here
            AND in the filter row, so neither is the only place it appears. */}
        <div className={"screen-meta"} data-ms-summary="">
          <span className={"t-num"} data-ms-count={model.total}>
            {model.total}
          </span>
          <span data-ms-scope="">{copy.scope(filters.disposition)}</span>
          <span aria-hidden="true">·</span>
          <span data-ms-order="">
            {copy.order}
          </span>
        </div>
      </div>

      {props.trend === undefined || props.trendCopy === undefined ? null : (
        <Panel labelledBy="ms-issues-trend">
          <PanelHead
            id="ms-issues-trend"
            title={props.trendCopy.heading}
            meta={props.trendCopy.range(props.trend.firstDate, props.trend.lastDate)}
          />
          {/* No PanelBody: the prototype's trend panel is `.panel-head` + `.chart-wrap`
              (the disclosure with the table follows both). see packages/ui/design-system/prototype.html */}
          <>
            <div className="chart-wrap" data-ms-flow="">
              <IssueFlowChart
                points={props.trend.points}
                label={props.trendCopy.chartTitle(props.trend.firstDate, props.trend.lastDate)}
              />
              {/* The disclosure lives inside `.chart-wrap`, where the prototype has it:
                  `section.panel > div.chart-wrap > details.disc`. see packages/ui/design-system/prototype.html */}
              <Collapsible summary={props.trendCopy.tableSummary}>
                <IssueFlowTable series={props.trend} copy={props.trendCopy.table} />
              </Collapsible>
            </div>
          </>
        </Panel>
      )}

      <Panel labelledBy={FILTERS_HEAD_ID}>
        <PanelHead id={FILTERS_HEAD_ID} title={copy.filtersHeading} />
        <PanelBody>
          <FilterBar
            fields={filterFields(copy, props.options, filters)}
            onFieldChange={(key, value) =>
              props.onQueryChange({
                filters: { ...filters, [key]: value } as IssueFilters,
                offset: 0,
              })
            }
            search={{
              value: filters.q,
              placeholder: copy.filters.search,
              onChange: (value) => props.onQueryChange({ filters: { ...filters, q: value }, offset: 0 }),
            }}
            applied={applied}
            onClearFilter={(key) =>
              props.onQueryChange({
                filters: { ...filters, [key]: key === "disposition" ? DEFAULT_ISSUE_FILTERS.disposition : "" } as IssueFilters,
                offset: 0,
              })
            }
            onClearAll={() => props.onQueryChange({ filters: { ...DEFAULT_ISSUE_FILTERS }, offset: 0 })}
            clearLabel={copy.filters.clear}
            resultSummary={copy.resultSummary(model.total)}
          />
        </PanelBody>
        {model.rows.kind === "populated" ? (
          <>
            <PanelBody tight={true}>
              <DataTable
                caption={copy.tableCaption}
                columns={columns}
                rows={model.rows.value}
                rowKey={(row) => row.id}
                meta={meta}
                onRowActivate={props.onOpen === undefined ? undefined : (row) => props.onOpen?.(row.id)}
              />
            </PanelBody>
            <PanelFoot>
              <Pager
                total={model.total}
                offset={model.offset}
                pageSize={model.pageSize}
                onOffsetChange={(offset) => props.onQueryChange({ filters, offset })}
                previousLabel={copy.pager.previous}
                nextLabel={copy.pager.next}
                rangeLabel={copy.pager.range}
              />
            </PanelFoot>
            <LiveRegion message={copy.resultSummary(model.total)} />
          </>
        ) : model.rows.kind === "unavailable" ? (
          <PanelBody>
            <EmptyState
              arm="unavailable"
              labelWord={copy.unavailable.labelWord}
              heading={copy.unavailable.heading}
              body={copy.unavailable.body}
              reason={model.rows.reason}
            />
            <Notice reason={model.rows.reason} lead={copy.unavailable.heading} />
          </PanelBody>
        ) : (
          <PanelBody>
            <EmptyState
              arm={model.rows.kind as AbsenceArm}
              labelWord={emptyCopy.labelWord}
              heading={emptyCopy.heading}
              body={emptyCopy.body}
              hint={emptyCopy.hint}
              detail={model.rows.kind === "not-applicable" ? model.rows.reason : undefined}
              {...(model.rows.kind === "absent" ? { pointer: copy.absent.pointer } : {})}
            />
          </PanelBody>
        )}
      </Panel>

      {/* The family is exported so the dictionary pass can bind the two empties
          to different keys instead of flattening them into one. see packages/ui/src/screens/issues-screens.test.tsx */}
      <span className={"visually-hidden"} data-ms-empty-family={family.family} />
    </article>
  );
}
