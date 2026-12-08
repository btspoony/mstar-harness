/**
 * see packages/ui/src/screens/Runtime.tsx - `Runtime` — the current execution
 * graph, paged.
 *
 * Facts per workflow: id, type chip, phase, its own plan count and status, the
 * delivery branch chain (base / work / target), and a plan table (plan, status,
 * progress, completed day). The footer discloses the terminal rows the active
 * registry does not carry and the rows adopted into it, so the page never looks
 * like the whole graph.
 *
 * The branch middle anchor is the DELIVERY/work branch (`RuntimeWorkflowDTO.
 * branch.source`); it is labelled "work branch", never "source branch".
 *
 * Not rendered, by construction and by the DTO: any execution credential. The
 * runtime DTO carries identity, header, branch and plan rows only.
 *
 * Every absence goes through `state.ts` — `runtimeModel` already resolved the
 * rows to one of the arms, and this screen only chooses the copy. Truncation is
 * disclosed from `total`, never from the page length.
 */
import { Fragment } from "react";
import type { ReactNode } from "react";

import { DataTable, type DataTableColumn } from "../components/DataTable.tsx";
import { EmptyState, type AbsenceArm } from "../components/EmptyState.tsx";
import { Panel, PanelBody, PanelFoot, PanelHead } from "../components/Panel.tsx";
import { ProgressBar } from "../components/ProgressBar.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { TruncatedText } from "../components/TruncatedText.tsx";
import { formatClock, progressText } from "../view-model/format.ts";
import type { RuntimeModel, RuntimePlanRow, RuntimeWorkflowRow } from "../view-model/runtime.ts";

/** Every visible string this screen needs. */
export type RuntimeCopy = {
  pageTitle: string;
  totalMeta: (n: number) => string;
  readAt: (clock: string) => string;
  plansLabel: (n: number) => string;
  typeLabel: string;
  openWorkflow: string;
  branchBase: string;
  branchWork: string;
  branchTarget: string;
  planColumns: { plan: string; status: string; progress: string; done: string };
  planTableCaption: string;
  planStatusAbsent: string;
  planProgressAbsent: string;
  dash: string;
  truncated: (shown: number, total: number) => string;
  registryNote: (terminal: number) => string;
  adoptedNote: (adopted: number) => string;
  empty: { labelWord: string; heading: string; body: string; hint: string };
  unavailable: { labelWord: string; heading: string; body: string };
  absent: { labelWord: string; heading: string; body: string; pointer: string };
};

export type RuntimeProps = {
  model: RuntimeModel;
  copy: RuntimeCopy;
  onOpenWorkflow?: (id: string) => void;
  pager?: ReactNode;
};

function planColumns(copy: RuntimeCopy): DataTableColumn<RuntimePlanRow>[] {
  return [
    {
      key: "plan",
      header: copy.planColumns.plan,
      render: (plan) => (
        <span className="mono">
          <TruncatedText text={plan.planId} />
        </span>
      ),
    },
    {
      key: "status",
      header: copy.planColumns.status,
      width: 132,
      render: (plan) =>
        plan.status === null ? (
          <span className="muted">{copy.planStatusAbsent}</span>
        ) : (
          <StatusDot label={plan.status} tone={plan.statusTone} mono />
        ),
    },
    {
      key: "progress",
      header: copy.planColumns.progress,
      width: 116,
      render: (plan) =>
        plan.progress === null ? (
          plan.progressNote === null ? (
            <span className="muted">{copy.planProgressAbsent}</span>
          ) : (
            <span className="muted t-12">
              <TruncatedText text={plan.progressNote} />
            </span>
          )
        ) : (
          <span className="milestone-counts">
            <span className="mono">{progressText(plan.progress)}</span>
            <ProgressBar done={plan.progress.done} total={plan.progress.total} />
          </span>
        ),
    },
    {
      key: "done",
      header: copy.planColumns.done,
      width: 72,
      align: "end",
      render: (plan) => <span className="t-num">{plan.doneAt ?? copy.dash}</span>,
    },
  ];
}

function RuntimeWorkflowView(props: {
  row: RuntimeWorkflowRow;
  copy: RuntimeCopy;
  onOpenWorkflow?: (id: string) => void;
}) {
  const { row, copy } = props;
  const branch = row.branch;
  const anchors: Array<[string, string | null]> = [
    [copy.branchBase, branch.base],
    [copy.branchWork, branch.work],
    [copy.branchTarget, branch.target],
  ];
  const drawn = anchors.filter(([, value]) => value !== null);
  return (
    <Panel labelledBy={`ms-runtime-${row.id}`}>
      <PanelHead
        id={`ms-runtime-${row.id}`}
        title={row.id}
        meta={
          <>
            <span>
              <span className="num mono">{row.plansTotal}</span>{" "}
              <span>{copy.plansLabel(row.plansTotal)}</span>
            </span>
            <span aria-hidden="true">·</span>
            <StatusDot label={row.status} tone={row.statusTone} emphasis />
          </>
        }
      />
      <PanelBody>
        <div className="wf-summary" data-ms-runtime-workflow={row.id}>
          <span className="muted">{copy.typeLabel}</span>
          <span className="chip">{row.type}</span>
          {row.phase === null ? null : <StatusDot label={row.phase} tone="neutral" mono />}
          {props.onOpenWorkflow === undefined ? null : (
            <button type="button" className="link" onClick={() => props.onOpenWorkflow?.(row.id)}>
              {copy.openWorkflow}
            </button>
          )}
        </div>
        {drawn.length === 0 ? null : (
          <div className="branch-line" data-ms-branch="">
            {drawn.map(([label, value], index) => (
              <Fragment key={label}>
                {index === 0 ? null : (
                  <span className="branch-arrow" aria-hidden="true">
                    →
                  </span>
                )}
                <span className="branch-anchor">
                  <span>{label}</span> <b>{value}</b>
                </span>
              </Fragment>
            ))}
          </div>
        )}
      </PanelBody>
      <DataTable
        variant="detail"
        caption={copy.planTableCaption}
        columns={planColumns(copy)}
        rows={row.plans}
        rowKey={(plan) => plan.planId}
      />
    </Panel>
  );
}

export function Runtime(props: RuntimeProps) {
  const { model, copy } = props;
  const counted = model.workflows.kind === "populated" || model.workflows.kind === "empty";
  return (
    <article className="screen" data-ms-screen="runtime">
      <div className="screen-head">
        <h1>{copy.pageTitle}</h1>
        <div className="screen-meta">
          {counted ? <span data-ms-count="">{copy.totalMeta(model.total)}</span> : null}
          {model.checkedAt === "" ? null : (
            <>
              {counted ? <span aria-hidden="true">·</span> : null}
              <span data-ms-read-at="">{copy.readAt(formatClock(model.checkedAt))}</span>
            </>
          )}
        </div>
      </div>

      {model.workflows.kind === "populated" ? (
        <>
          {model.workflows.value.map((row) => (
            <RuntimeWorkflowView
              key={row.id}
              row={row}
              copy={copy}
              onOpenWorkflow={props.onOpenWorkflow}
            />
          ))}
          {model.truncated ? (
            <p data-ms-truncated={model.total}>{copy.truncated(model.shown, model.total)}</p>
          ) : null}
          {props.pager}
        </>
      ) : (
        <Panel>
          <PanelBody>
            {model.workflows.kind === "loading" ? null : model.workflows.kind === "unavailable" ? (
              <EmptyState
                arm="unavailable"
                labelWord={copy.unavailable.labelWord}
                heading={copy.unavailable.heading}
                body={copy.unavailable.body}
                reason={model.workflows.reason}
              />
            ) : model.workflows.kind === "not-applicable" ? (
              <EmptyState
                arm="not-applicable"
                labelWord={copy.absent.labelWord}
                heading={copy.absent.heading}
                body={copy.absent.body}
                detail={model.workflows.reason}
              />
            ) : (
              <EmptyState
                arm={model.workflows.kind as AbsenceArm}
                labelWord={copy.empty.labelWord}
                heading={copy.empty.heading}
                body={copy.empty.body}
                hint={model.workflows.kind === "empty" ? copy.empty.hint : undefined}
                pointer={model.workflows.kind === "absent" ? copy.absent.pointer : undefined}
              />
            )}
          </PanelBody>
        </Panel>
      )}
      {/* see docs/specs/architecture/store-authority.md - the terminal disclosure is the page's, not the list's:
          the graph discloses the rows the registry no longer lists on every page, including an empty one. */}
      {model.terminalUnregistered === 0 && model.terminalAdopted === 0 ? null : (
        <Panel>
          <PanelFoot>
            {model.terminalUnregistered === 0 ? null : (
              <span className="muted t-11" data-ms-terminal-unregistered={model.terminalUnregistered}>
                {copy.registryNote(model.terminalUnregistered)}
              </span>
            )}
            {model.terminalAdopted === 0 ? null : (
              <span className="muted t-11" data-ms-terminal-adopted={model.terminalAdopted}>
                {copy.adoptedNote(model.terminalAdopted)}
              </span>
            )}
          </PanelFoot>
        </Panel>
      )}
    </article>
  );
}
