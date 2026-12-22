/**
 * `Milestones` — the repository's milestone board and its write forms. see packages/ui/design-system/prototype.html
 *
 * The timeline and board read the repository milestone rollup directly; there is
 * no project identity head or feature tab. The screen owns only its control
 * state: the host owns the write channel, the draft store (kept outside the
 * read's subtree so a refresh cannot lose typed text), the read reload, and the
 * C1 operation-id policy.
 */
import { useEffect, useState } from "react";
import { EmptyState } from "../components/EmptyState.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import type { Milestone, MilestonesModel } from "../view-model/milestones.ts";
import type { Resolved } from "../view-model/state.ts";
import { milestoneStatusTone } from "../view-model/status.ts";

/** The closed status set the engine accepts for a milestone patch. */
const MILESTONE_STATUSES = ["planned", "active", "delivered", "dropped"] as const;

/** One open, unassigned issue the assign picker can offer. */
export type AssignableIssue = { id: string; title: string; severity: string; revision: number };

/**
 * The picker's read state. A list is the answered set; the two other arms say
 * why there is no set yet — a read that cannot answer must never look like a
 * repository with nothing to assign, and it must not disappear or spin forever.
 */
export type AssignableIssuesRead =
  | readonly AssignableIssue[]
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reason: string };

/** Whether the picker's read answered with a list (`Array.isArray` cannot narrow a readonly union arm). */
export function isAssignableList(read: AssignableIssuesRead): read is readonly AssignableIssue[] {
  return Array.isArray(read);
}

/**
 * How many assignable issues the host hands the picker. The host applies the
 * same limit to its read, so the picker states the cap instead of truncating
 * silently.
 */
export const ASSIGNABLE_ISSUE_LIMIT = 50;

/**
 * An effort field's text, screened BEFORE any write: empty means unestimated
 * (`null`), a whole number is sent as that number — the engine stays the
 * authority for the range — and anything else is refused locally. A browser
 * `type="number"` input sanitises bad text to an empty value, which would turn
 * garbage into `{ effortSessions: null }` and silently clear the stored
 * estimate, so the raw text is kept in a plain input and screened here.
 */
export function effortInput(value: string): { kind: "empty" } | { kind: "count"; sessions: number } | { kind: "invalid" } {
  const trimmed = value.trim();
  if (trimmed === "") return { kind: "empty" };
  if (!/^[+-]?\d+$/.test(trimmed)) return { kind: "invalid" };
  const sessions = Number(trimmed);
  return Number.isSafeInteger(sessions) ? { kind: "count", sessions } : { kind: "invalid" };
}

function effortPatch(milestone: Milestone, value: string): { effortSessions?: number | null } {
  const effort = effortInput(value);
  if (effort.kind === "invalid") return {};
  if (effort.kind === "empty") return milestone.effortSessions === null ? {} : { effortSessions: null };
  return effort.sessions === milestone.effortSessions ? {} : { effortSessions: effort.sessions };
}

/** The draft's touched set with one more field, so a handler records the edit it makes. */
export function withTouched(
  touched: ReadonlySet<MilestoneDraftField>,
  field: MilestoneDraftField,
): ReadonlySet<MilestoneDraftField> {
  const next = new Set(touched);
  next.add(field);
  return next;
}

/** The draft fields an operator can edit; only these travel in a patch. */
export type MilestoneDraftField = "name" | "effort" | "status";

/**
 * One milestone editor's text, as the operator typed it, plus the fields they actually
 * changed. The draft is seeded from the milestone on open, so it holds fields nobody
 * touched: after a conflict refresh those values are stale, and comparing them against
 * the fresh milestone would send a revert of another writer's change.
 */
export type MilestoneDraft = {
  name: string;
  effort: string;
  status: string;
  touched: ReadonlySet<MilestoneDraftField>;
};

/**
 * The draft the editor opens with: seeded from the milestone on EVERY open, so a
 * cancelled edit cannot survive into the next one and emit a stale delta.
 */
export function milestoneDraft(milestone: Milestone): MilestoneDraft {
  return {
    name: milestone.name,
    effort: milestone.effortSessions === null ? "" : String(milestone.effortSessions),
    status: milestone.status ?? "planned",
    touched: new Set(),
  };
}

/** One target's draft text. The editor carries its status too; the create form never sets it. */
export type CreateDraft = {
  name: string;
  effort: string;
  status?: string;
  touched?: readonly MilestoneDraftField[];
};

/**
 * The draft store the host owns OUTSIDE the read's subtree. The forms live under the
 * milestone read, so a refresh (an accepted write, a revision conflict) unmounts and
 * re-mounts them — a draft held in component state dies with the form, and the
 * operator's typed text is lost exactly when they need it back (the conflict retry).
 * The host holds one entry per target instead: the create form under `create`, each
 * milestone editor under its milestone id. A form seeds its state from the entry on
 * mount and writes every keystroke back, so a re-mounted form opens over the typed
 * values; an ACCEPTED write clears the entry, because the stored milestone is then
 * the truth the editor re-seeds from.
 */
export type MilestoneDraftStore = {
  read(target: string): CreateDraft | undefined;
  write(target: string, patch: Partial<CreateDraft>): void;
  clear(target: string): void;
};

/**
 * The draft-store key one form targets: an optional host prefix plus the form's
 * own target — the create slot, or a milestone id. Repository milestones have a
 * single scope, so the host passes no prefix and the key is the target itself.
 */
export function milestoneDraftTargetKey(scope: string | undefined, target: string): string {
  return scope === undefined ? target : `${scope}:${target}`;
}

/** The store's plain implementation: one record keyed per target. */
export function createMilestoneDraftStore(): MilestoneDraftStore {
  const entries = new Map<string, CreateDraft>();
  return {
    read: (target) => entries.get(target),
    write: (target, patch) => entries.set(target, { ...entries.get(target), ...patch } as CreateDraft),
    clear: (target) => {
      entries.delete(target);
    },
  };
}

/** What Save sends: only the fields whose text differs from the stored milestone. */
export function milestonePatch(
  milestone: Milestone,
  draft: MilestoneDraft,
): { name?: string; effortSessions?: number | null; status?: string } {
  const touched = draft.touched;
  return {
    ...(touched.has("name") && draft.name.trim() !== milestone.name ? { name: draft.name.trim() } : {}),
    ...(touched.has("effort") ? effortPatch(milestone, draft.effort) : {}),
    ...(touched.has("status") && draft.status !== milestone.status ? { status: draft.status } : {}),
  };
}

/**
 * The create form's input, screened the same way: a count reaches the channel
 * as that number, an empty field as `null`, and an invalid text refuses the
 * submit instead of being coerced. `0` and negatives ARE whole numbers, so
 * they travel to the engine and ITS range validator refuses them.
 */
export function milestoneCreateInput(
  name: string,
  effort: string,
  nextOrdinal: number,
): { kind: "invalid" } | { kind: "input"; input: { name: string; effortSessions: number | null; ordinal: number } } {
  if (name.trim() === "") return { kind: "invalid" };
  const parsed = effortInput(effort);
  if (parsed.kind === "invalid") return { kind: "invalid" };
  return {
    kind: "input",
    input: { name: name.trim(), effortSessions: parsed.kind === "empty" ? null : parsed.sessions, ordinal: nextOrdinal },
  };
}

/**
 * The ordinal a NEW milestone takes: one past the highest ordinal on the board,
 * and 0 for an empty one. The count is not the answer — deletions leave gaps
 * (ordinals 0, 2), where the count would sort the new milestone alongside or
 * ahead of existing work instead of after it.
 */
export function nextMilestoneOrdinal(milestones: readonly { ordinal: number }[]): number {
  let highest = -1;
  for (const milestone of milestones) if (milestone.ordinal > highest) highest = milestone.ordinal;
  return highest + 1;
}

/**
 * What a settled write does to the operator's draft.
 *
 * The surface's `keepDraft` is the verdict when the host states it: an accepted
 * write clears the draft, a revision conflict keeps it (so the retry carries the
 * typed text), and an input refusal keeps it too. A host that states nothing
 * falls back to the refusal string — `null` means accepted — so an omitted field
 * cannot silently change an existing host's behaviour.
 */
export function draftAfterWrite<T>(
  draft: T,
  write: { readonly refusal: string | null; readonly keepDraft?: boolean },
): T | null {
  return (write.keepDraft ?? write.refusal !== null) ? draft : null;
}

/**
 * The milestone write surface, declared structurally so this screen stays
 * transport-agnostic. Every action is one engine verb — add, update,
 * assign/unassign and remove — and the surface owns the busy/refusal state and
 * the read reload; the screen owns only its control state. Removal is always
 * offered: a milestone that still holds issues is ATTEMPTED and the store's
 * own `milestone.not-empty` refusal surfaces verbatim, rather than being
 * pre-empted by a disabled control.
 */
export type MilestoneWriteSurface = {
  /** True while one write is in flight; every control is disabled. */
  busy: boolean;
  /** The store's own refusal message, verbatim, or `null`. */
  refusal: string | null;
  /**
   * Whether the operator's typed draft survives the write that just settled. see packages/ui/design-system/prototype.html
   * The HOST decides this (its conflict policy), not the refusal string: an
   * accepted write clears the draft, while a revision conflict — whose refusal
   * text is present too — keeps it, so the retry still carries the typed text.
   * Omitted, the surface falls back to `refusal === null`.
   */
  keepDraft?: boolean;
  create: (input: { name: string; effortSessions: number | null; ordinal: number }) => void;
  update: (milestoneId: string, patch: { name?: string; effortSessions?: number | null; status?: string }) => void;
  /** `milestoneId: null` is the unassign. */
  assign: (issueId: string, issueRevision: number, milestoneId: string | null) => void;
  /** Remove one milestone; the engine refuses a non-empty one in place. */
  remove: (milestoneId: string) => void;
};

/** Every visible string this screen needs. */
export type MilestonesCopy = {
  pageTitle: string;
  milestonesHeading: string;
  /** The board head's two nouns, which the prototype prints after each count. see packages/ui/design-system/prototype.html */
  milestonesUnit: string;
  unassignedUnit: string;
  milestoneOpen: (open: number) => string;
  effort: (sessions: number) => string;
  unestimated: string;
  /** The four tallies of the prototype's board row. see packages/ui/design-system/prototype.html */
  countLabels: { open: string; resolved: string; retired: string; total: string };
  unassigned: (count: number) => string;
  /** The trailing timeline node's name for issues with no milestone. see packages/ui/design-system/prototype.html */
  timelineUnassigned: string;
  timelineUnassignedIssues: (count: number) => string;
  /** The milestone write controls. see packages/ui/design-system/prototype.html */
  writes: {
    create: string;
    nameLabel: string;
    effortLabel: string;
    effortInvalid: string;
    statusLabel: string;
    edit: string;
    save: string;
    cancel: string;
    assign: string;
    unassign: string;
    /** Said when the picker hit the cap, so the truncation is never silent. see packages/ui/design-system/prototype.html */
    assignCap: string;
    /** The picker's read is pending. see packages/ui/design-system/prototype.html */
    assignLoading: string;
    /** The picker's read failed; the store's own reason follows. see packages/ui/design-system/prototype.html */
    assignFailed: string;
    /** The retry control's word, beside the failure reason. see packages/ui/design-system/prototype.html */
    assignRetry: string;
    remove: string;
    removeConfirm: string;
    refusalLead: string;
  };
  absence: {
    empty: { labelWord: string; heading: string; body: string; hint: string };
    unavailable: { labelWord: string; heading: string; body: string };
    "not-applicable": { labelWord: string; heading: string; body: string };
  };
};

export type MilestonesProps = {
  /** The milestone body's arm, resolved by `state.ts`/`milestonesArm`. see packages/ui/design-system/prototype.html */
  milestones: Resolved<MilestonesModel>;
  copy: MilestonesCopy;
  /** The milestone write channel, when the host can write. see packages/ui/design-system/prototype.html */
  writes?: MilestoneWriteSurface;
  drafts?: MilestoneDraftStore;
  /** The assign picker's read: the offer list, or the loading/failed arm. see packages/ui/design-system/prototype.html */
  assignableIssues?: AssignableIssuesRead;
  /** Re-issue the picker's read after a failure; absent means the host cannot retry. see packages/ui/design-system/prototype.html */
  onRetryAssignable?: () => void;
};

/** The assignment picker for one milestone: a native `<details>` whose summary is the control see packages/ui/design-system/prototype.html (natively focusable, toggles on Enter/Space and pointer), with one chip per offered issue and the stated cap. */
function AssignPicker(props: {
  milestone: Milestone;
  writes: MilestoneWriteSurface;
  assignable: readonly AssignableIssue[];
  copy: MilestonesCopy;
}) {
  const { milestone, writes, assignable, copy } = props;
  return (
    <details data-ms-milestone-assign="">
      <summary className={"link"} data-ms-milestone-assign-toggle={milestone.milestoneId}>
        {copy.writes.assign}
      </summary>
      {assignable.length >= ASSIGNABLE_ISSUE_LIMIT ? (
        <span className="muted t-11" data-ms-assign-cap={ASSIGNABLE_ISSUE_LIMIT}>
          {copy.writes.assignCap}
        </span>
      ) : null}
      {assignable.map((issue) => (
        <button
          key={issue.id}
          type="button"
          className={"chip"}
          disabled={writes.busy}
          title={issue.title}
          data-ms-assign-issue={issue.id}
          onClick={() => writes.assign(issue.id, issue.revision, milestone.milestoneId)}
        >
          {issue.id}
          <span className="muted"> · {issue.severity}</span>
        </button>
      ))}
    </details>
  );
}

/** The milestone board's inline write controls for one milestone. see packages/ui/design-system/prototype.html */
function MilestoneActions(props: {
  milestone: Milestone;
  writes: MilestoneWriteSurface;
  /** The picker's read; absent means this host offers no picker here. see packages/ui/design-system/prototype.html */
  assignable: AssignableIssuesRead | undefined;
  /** Re-issue the picker's read; absent means this host cannot retry. see packages/ui/design-system/prototype.html */
  onRetryAssignable?: () => void;
  copy: MilestonesCopy;
  drafts?: MilestoneDraftStore;
}) {
  const { milestone, writes, assignable, copy } = props;
  const targetKey = milestoneDraftTargetKey(undefined, milestone.milestoneId);
  const [draft, setDraftState] = useState<MilestoneDraft | null>(() => {
    const kept = props.drafts?.read(targetKey);
    if (kept === undefined) return null;
    const touched = new Set(kept.touched ?? []);
    const fresh = milestoneDraft(milestone);
    return {
      name: touched.has("name") ? kept.name : fresh.name,
      effort: touched.has("effort") ? kept.effort : fresh.effort,
      status: touched.has("status") ? (kept.status ?? fresh.status) : fresh.status,
      touched,
    };
  });
  useEffect(() => {
    if (props.drafts === undefined) return;
    if (draft === null) props.drafts.clear(targetKey);
    else
      props.drafts.write(targetKey, {
        name: draft.name,
        effort: draft.effort,
        status: draft.status,
        touched: [...draft.touched],
      });
  }, [draft, props.drafts, targetKey]);
  const setDraft = setDraftState;
  const [removing, setRemoving] = useState(false);
  const [effortError, setEffortError] = useState(false);
  // why: the surface's keepDraft verdict (its host's conflict policy), not the submit itself, see packages/ui/design-system/prototype.html
  // decides whether the draft closes — an accepted write clears it, a revision conflict keeps it.
  const [writeInFlight, setWriteInFlight] = useState(false);
  useEffect(() => {
    if (!writeInFlight || writes.busy) return;
    setWriteInFlight(false);
    setDraft((current) => (current === null ? null : draftAfterWrite(current, writes)));
  });
  if (draft === null) {
    return (
      <span className={"ms-actions"}>
        <button
          type="button"
          className={"link"}
          disabled={writes.busy}
          data-ms-milestone-edit=""
          onClick={() => {
            setEffortError(false);
            setDraft(milestoneDraft(milestone));
          }}
        >
          {copy.writes.edit}
        </button>
        {removing ? (
          // A two-step inline confirm: the attempt is real, so a non-empty see packages/ui/design-system/prototype.html
          // milestone's refusal surfaces verbatim after it.
          <span data-ms-milestone-remove-confirm={milestone.milestoneId}>
            <span className="muted t-11">{copy.writes.removeConfirm}</span>
            <button
              type="button"
              className={"link"}
              disabled={writes.busy}
              data-ms-milestone-remove={milestone.milestoneId}
              onClick={() => {
                setRemoving(false);
                writes.remove(milestone.milestoneId);
              }}
            >
              {copy.writes.remove}
            </button>
            <button type="button" className={"link"} disabled={writes.busy} onClick={() => setRemoving(false)}>
              {copy.writes.cancel}
            </button>
          </span>
        ) : (
          <button type="button" className={"link"} disabled={writes.busy} data-ms-milestone-remove="" onClick={() => setRemoving(true)}>
            {copy.writes.remove}
          </button>
        )}
        {assignable === undefined ? null : isAssignableList(assignable) ? (
          assignable.length === 0 ? null : (
            <AssignPicker milestone={milestone} writes={writes} assignable={assignable} copy={copy} />
          )
        ) : assignable.kind === "failed" ? (
          // A failed read is stated IN PLACE: the picker must not vanish (an entry the see packages/ui/design-system/prototype.html
          // operator cannot find reads as "nothing to assign") and a retry must exist.
          <span role="alert" data-ms-assign-error="">
            <span className="muted t-11">
              {copy.writes.assignFailed} {assignable.reason}
            </span>
            {props.onRetryAssignable === undefined ? null : (
              <button type="button" className={"link"} disabled={writes.busy} data-ms-assign-retry="" onClick={props.onRetryAssignable}>
                {copy.writes.assignRetry}
              </button>
            )}
          </span>
        ) : (
          // A pending read says so instead of pretending the set is empty. see packages/ui/design-system/prototype.html
          <span className="muted t-11" data-ms-assign-loading="">
            {copy.writes.assignLoading}
          </span>
        )}
      </span>
    );
  }
  return (
    <form
      className={"ms-edit"}
      data-ms-milestone-edit-form={milestone.milestoneId}
      onSubmit={(event) => {
        event.preventDefault();
        if (effortInput(draft.effort).kind === "invalid") {
          setEffortError(true);
          return;
        }
        setEffortError(false);
        const patch = milestonePatch(milestone, draft);
        if (Object.keys(patch).length === 0) {
          setDraft(null);
          return;
        }
        writes.update(milestone.milestoneId, patch);
        setWriteInFlight(true);
      }}
    >
      <label>
        {copy.writes.nameLabel}
        <input value={draft.name} disabled={writes.busy} onChange={(event) => setDraft({ ...draft, name: event.target.value, touched: withTouched(draft.touched, "name") })} />
      </label>
      <label>
        {copy.writes.effortLabel}
        <input
          type="text"
          inputMode="numeric"
          value={draft.effort}
          disabled={writes.busy}
          onChange={(event) => setDraft({ ...draft, effort: event.target.value, touched: withTouched(draft.touched, "effort") })}
        />
        {effortError ? (
          <span className="muted t-11" role="alert" data-ms-effort-invalid="">
            {copy.writes.effortInvalid}
          </span>
        ) : null}
      </label>
      <label>
        {copy.writes.statusLabel}
        <select value={draft.status} disabled={writes.busy} onChange={(event) => setDraft({ ...draft, status: event.target.value, touched: withTouched(draft.touched, "status") })}>
          {MILESTONE_STATUSES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={"link"} disabled={writes.busy}>
        {copy.writes.save}
      </button>
      <button
        type="button"
        className={"link"}
        disabled={writes.busy}
        onClick={() => {
          setEffortError(false);
          setDraft(null);
        }}
      >
        {copy.writes.cancel}
      </button>
    </form>
  );
}

function MilestoneBlock(props: {
  milestone: Milestone;
  copy: MilestonesCopy;
  writes?: MilestoneWriteSurface;
  assignable?: AssignableIssuesRead;
  onRetryAssignable?: () => void;
  drafts?: MilestoneDraftStore;
}) {
  const { milestone, copy } = props;
  const writes = props.writes;
  const unassign = writes === undefined ? undefined : (issueId: string, issueRevision: number) => writes.assign(issueId, issueRevision, null);
  return (
    <section className={"milestone-block"} data-ms-milestone={milestone.milestoneId}>
      <div className={"milestone-block-head"}>
        {/* The name truncates on the flex item itself. Wrapping it in an inline-block
            `.trunc` cost 2px of alignment against the sibling status and date, because an
            inline-block's baseline is its content's bottom edge and this line aligns on
            baselines. A block-level flex child ellipses with no such trade-off. */}
        <span className={"milestone-block-name"} title={milestone.name} tabIndex={0}>
          {milestone.name}
        </span>
        {milestone.status === null ? null : <StatusDot label={milestone.status} tone={milestoneStatusTone(milestone.status)} mono />}
        <span className={"detail-meta"} data-ms-effort={milestone.effortSessions ?? ""}>
          {milestone.effortSessions === null ? copy.unestimated : copy.effort(milestone.effortSessions)}
        </span>
        {/* The prototype prints four tallies, each a number over its label. */}
        <span className={"milestone-block-counts"}>
          {[
            ["open", milestone.counts.open, copy.countLabels.open],
            ["resolved", milestone.counts.resolved, copy.countLabels.resolved],
            ["retired", milestone.counts.retired, copy.countLabels.retired],
            ["total", milestone.counts.total, copy.countLabels.total],
          ].map(([key, count, label]) => (
            <span key={String(key)} data-ms-count={key} data-ms-count-value={count}>
              <span className="num">{count}</span>
              <span className="milestone-count-label">{label}</span>
            </span>
          ))}
        </span>
      </div>
      {milestone.issues.length === 0 ? null : (
        // The prototype's assignment row: one compact id chip per issue, toned by its
        // disposition, and the rest folded into `+N <disposition>`. The title stays on
        // the issue's own screen — this row answers "which issues", not "what are they".
        <div className="assigned">
          {assignedChips(milestone.issues).shown.map((issue) => {
            const chip = (
              <>
                <span className="dot" aria-hidden="true" />
                <span className="assigned-id" title={issue.title}>
                  {issue.id}
                </span>
              </>
            );
            if (writes === undefined || unassign === undefined) {
              return (
                <span key={issue.id} className={`status tone-${dispositionTone(issue.disposition)}`}>
                  {chip}
                </span>
              );
            }
            return (
              <button
                key={issue.id}
                type="button"
                className={`status tone-${dispositionTone(issue.disposition)}`}
                disabled={writes.busy}
                aria-label={`${copy.writes.unassign} ${issue.id}`}
                data-ms-unassign-issue={issue.id}
                onClick={() => unassign(issue.id, issue.revision)}
              >
                {chip}
                <span aria-hidden="true"> ×</span>
              </button>
            );
          })}
          {assignedChips(milestone.issues).folded.map((fold) => (
            <span key={fold.disposition} className="assigned-id muted" data-ms-folded={fold.disposition}>
              +{fold.count} {fold.disposition}
            </span>
          ))}
        </div>
      )}
      {writes === undefined ? null : (
        <MilestoneActions
          milestone={milestone}
          writes={writes}
          assignable={props.assignable}
          {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
          copy={copy}
          {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
        />
      )}
    </section>
  );
}

function MilestoneCreateForm(props: { writes: MilestoneWriteSurface; nextOrdinal: number; copy: MilestonesCopy; drafts?: MilestoneDraftStore }) {
  const { writes, copy } = props;
  const targetKey = milestoneDraftTargetKey(undefined, "create");
  const [name, setName] = useState(() => props.drafts?.read(targetKey)?.name ?? "");
  const [effort, setEffort] = useState(() => props.drafts?.read(targetKey)?.effort ?? "");
  const [effortError, setEffortError] = useState(false);
  useEffect(() => {
    if (name === "" && effort === "") props.drafts?.clear(targetKey);
    else props.drafts?.write(targetKey, { name, effort });
  }, [name, effort, props.drafts, targetKey]);
  // why: same rule as the editor — the surface's keepDraft verdict clears the form only on an see packages/ui/design-system/prototype.html
  // accepted write, so a conflict (whose refusal text is present) keeps the typed values.
  const [writeInFlight, setWriteInFlight] = useState(false);
  useEffect(() => {
    if (!writeInFlight || writes.busy) return;
    setWriteInFlight(false);
    if (draftAfterWrite({ name, effort }, writes) !== null) return;
    setName("");
    setEffort("");
  });
  return (
    <form
      className={"ms-create"}
      data-ms-milestone-create=""
      onSubmit={(event) => {
        event.preventDefault();
        const created = milestoneCreateInput(name, effort, props.nextOrdinal);
        if (created.kind === "invalid") {
          if (name.trim() !== "") setEffortError(true);
          return;
        }
        setEffortError(false);
        writes.create(created.input);
        setWriteInFlight(true);
      }}
    >
      <label>
        {copy.writes.nameLabel}
        <input value={name} disabled={writes.busy} onChange={(event) => setName(event.target.value)} />
      </label>
      <label>
        {copy.writes.effortLabel}
        <input
          type="text"
          inputMode="numeric"
          value={effort}
          disabled={writes.busy}
          onChange={(event) => setEffort(event.target.value)}
        />
        {effortError ? (
          <span className="muted t-11" role="alert" data-ms-effort-invalid="">
            {copy.writes.effortInvalid}
          </span>
        ) : null}
      </label>
      <button type="submit" className={"link"} disabled={writes.busy || name.trim() === ""}>
        {copy.writes.create}
      </button>
    </form>
  );
}

/**
 * Split a milestone's issues into the chips it shows and the per-disposition folds it
 * states instead. The prototype's row lists the issues that are still **open** and
 * counts every other disposition (`+5 retired`, `+2 resolved`); the fold is a summary of
 * settled work, never an overflow indicator. A milestone whose open set is long lists all
 * of it — the row wraps, which is what the prototype's own CSS does.
 */
function assignedChips(issues: readonly { id: string; title: string; disposition: string; revision: number }[]): {
  shown: readonly { id: string; title: string; disposition: string; revision: number }[];
  folded: Array<{ disposition: string; count: number }>;
} {
  const byDisposition = new Map<string, number>();
  for (const issue of issues) {
    if (issue.disposition === "open") continue;
    byDisposition.set(issue.disposition, (byDisposition.get(issue.disposition) ?? 0) + 1);
  }
  return {
    shown: issues.filter((issue) => issue.disposition === "open"),
    folded: [...byDisposition].map(([disposition, count]) => ({ disposition, count })),
  };
}

/**
 * An issue's disposition → the dot tone the prototype's assignment row uses. The tone
 * names come from the prototype's own CSS (`.tone-open`, `.tone-resolved`), so the class
 * is the disposition word itself when the sheet knows it. `Tone` has no `open`/`resolved`
 * members, which is why this returns a bare string the row interpolates.
 */
function dispositionTone(disposition: string): string {
  return disposition === "resolved" || disposition === "open" ? disposition : "neutral";
}

function MilestoneTimeline(props: { model: MilestonesModel; copy: MilestonesCopy }) {
  const { model, copy } = props;
  const ordered = [...model.milestones].sort(
    (a, b) => a.ordinal - b.ordinal || (a.milestoneId < b.milestoneId ? -1 : a.milestoneId > b.milestoneId ? 1 : 0),
  );
  return (
    <div className="timeline" data-ms-milestone-timeline="" role="list">
      {ordered.map((milestone) => (
        <div
          key={milestone.milestoneId}
          role="listitem"
          className={
            milestone.status === "delivered"
              ? "tl-node done"
              : milestone.status === "active"
                ? "tl-node run"
                : "tl-node"
          }
          data-ms-timeline-node={milestone.milestoneId}
        >
          <div className="tl-name">{milestone.name}</div>
          <div className="tl-date">
            {milestone.effortSessions === null ? copy.unestimated : copy.effort(milestone.effortSessions)}
            {milestone.status === null ? "" : ` · ${milestone.status}`}
          </div>
          <div className="tl-counts" data-ms-timeline-counts="">
            {milestone.counts.total - milestone.counts.open}/{milestone.counts.total} ·{" "}
            {copy.milestoneOpen(milestone.counts.open)}
          </div>
        </div>
      ))}
      <div className="tl-node" role="listitem" data-ms-timeline-node="unassigned">
        <div className="tl-name muted">{copy.timelineUnassigned}</div>
        <div className="tl-counts">{copy.timelineUnassignedIssues(model.unassignedIssues)}</div>
      </div>
    </div>
  );
}

/** The milestone body: the timeline, then the board. see packages/ui/design-system/prototype.html */
function MilestoneBoard(props: {
  model: MilestonesModel;
  copy: MilestonesCopy;
  writes?: MilestoneWriteSurface;
  assignable?: AssignableIssuesRead;
  onRetryAssignable?: () => void;
  drafts?: MilestoneDraftStore;
}) {
  const { model, copy } = props;
  return (
    <div className={"feature-body"}>
      {model.milestones.length === 0 && model.unassignedIssues === 0 ? null : (
        <section className={"panel"} data-ms-panel="" data-ms-milestones="">
          <div className="panel-head">
            <h2 className={"panel-title"}>{copy.milestonesHeading}</h2>
            <span className="panel-meta">
              <span className="num mono">{model.milestones.length}</span>{" "}
              {copy.milestonesUnit}
              {model.unassignedIssues === 0 ? null : (
                <>
                  <span aria-hidden="true" className="sep">
                    ·
                  </span>
                  <span className="num mono">{model.unassignedIssues}</span>{" "}
                  {copy.unassignedUnit}
                </>
              )}
            </span>
          </div>
          <div className="panel-body">
            <MilestoneTimeline model={model} copy={copy} />
          </div>
          {model.milestones.map((milestone) => (
            <MilestoneBlock
              key={milestone.milestoneId}
              milestone={milestone}
              copy={copy}
              {...(props.writes === undefined ? {} : { writes: props.writes })}
              {...(props.assignable === undefined ? {} : { assignable: props.assignable })}
              {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
              {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
            />
          ))}
          {model.unassignedIssues === 0 ? null : (
            <div className={"panel-foot"}>
              <span data-ms-unassigned={model.unassignedIssues}>
                {copy.unassigned(model.unassignedIssues)}
              </span>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** The write controls, outside the populated arm: a repository whose milestone set is empty still needs a way to create the FIRST one. see packages/ui/design-system/prototype.html The store is the authority on whether the write lands, so the form is offered and a refusal is surfaced. */
function MilestoneWrites(props: { writes?: MilestoneWriteSurface; nextOrdinal: number; copy: MilestonesCopy; drafts?: MilestoneDraftStore }) {
  if (props.writes === undefined) return null;
  const writes = props.writes;
  return (
    <>
      {/* The store's own refusal, verbatim, until the next write or reload
          replaces it (contract C1: the client rewords nothing). */}
      {writes.refusal === null ? null : (
        <p className="muted t-12" role="alert" data-ms-write-refusal="">
          {props.copy.writes.refusalLead} {writes.refusal}
        </p>
      )}
      <MilestoneCreateForm
        writes={writes}
        nextOrdinal={props.nextOrdinal}
        copy={props.copy}
        {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
      />
    </>
  );
}

/** The milestone body's arms. `empty` is a repository whose milestone set holds nothing yet — no board, no zero-width bar — while the create form stays offered, see packages/ui/design-system/prototype.html so the first milestone is always creatable. `unavailable` carries the store's own reason. */
function MilestonesArm(props: {
  milestones: Resolved<MilestonesModel>;
  copy: MilestonesCopy;
  writes?: MilestoneWriteSurface;
  assignable?: AssignableIssuesRead;
  onRetryAssignable?: () => void;
  drafts?: MilestoneDraftStore;
}) {
  const { milestones, copy } = props;
  // The write controls sit OUTSIDE the arm: a repository with no milestone still see packages/ui/design-system/prototype.html
  // needs a way to create the first one, so the form renders for every state
  // where the read answered and the host can write.
  const writes =
    props.writes === undefined ? null : (
      <MilestoneWrites
        writes={props.writes}
        nextOrdinal={milestones.kind === "populated" ? nextMilestoneOrdinal(milestones.value.milestones) : 0}
        copy={copy}
        {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
      />
    );
  switch (milestones.kind) {
    case "populated":
      return (
        <div className={"feature-body-arm"} data-ms-milestones-arm="populated">
          {writes}
          <MilestoneBoard
            model={milestones.value}
            copy={copy}
            {...(props.writes === undefined ? {} : { writes: props.writes })}
            {...(props.assignable === undefined ? {} : { assignable: props.assignable })}
            {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
            {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
          />
        </div>
      );
    case "not-applicable":
      return (
        <EmptyState
          arm="not-applicable"
          labelWord={copy.absence["not-applicable"].labelWord}
          heading={copy.absence["not-applicable"].heading}
          body={copy.absence["not-applicable"].body}
          detail={milestones.reason}
        />
      );
    case "empty":
      return (
        <div className={"feature-body-arm"} data-ms-milestones-arm="empty">
          {writes}
          <EmptyState
            arm="empty"
            labelWord={copy.absence.empty.labelWord}
            heading={copy.absence.empty.heading}
            body={copy.absence.empty.body}
            hint={copy.absence.empty.hint}
          />
        </div>
      );
    case "unavailable":
      return (
        <EmptyState
          arm="unavailable"
          labelWord={copy.absence.unavailable.labelWord}
          heading={copy.absence.unavailable.heading}
          body={copy.absence.unavailable.body}
          reason={milestones.reason}
        />
      );
    // A pending read has no subject state yet: rendering no arm is the honest
    // answer, because an arm would claim a state the transport has not reached.
    case "loading":
      return null;
  }
}

export function Milestones(props: MilestonesProps) {
  const { milestones, copy } = props;
  return (
    <article className={"screen"} data-ms-screen="milestones">
      <div className={"screen-head"}>
        <h1>{copy.pageTitle}</h1>
      </div>
      <MilestonesArm
        milestones={milestones}
        copy={copy}
        {...(props.writes === undefined ? {} : { writes: props.writes })}
        {...(props.assignableIssues === undefined ? {} : { assignable: props.assignableIssues })}
        {...(props.onRetryAssignable === undefined ? {} : { onRetryAssignable: props.onRetryAssignable })}
        {...(props.drafts === undefined ? {} : { drafts: props.drafts })}
      />
    </article>
  );
}
