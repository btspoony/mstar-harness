/**
 * The English copy. This file is the **source list**: `zh.ts` is typed against
 * `typeof en`, so a key missing on either side fails `tsc` before any test runs,
 * and the parity test covers the runtime shape.
 *
 * Three rules this file is written to keep:
 *
 *  1. **No enum value, id, path or timestamp appears here.** `open`, `InProgress`,
 *     `running`, `plans:…md`, `2026-10-25T…` are identifier text the product
 *     renders verbatim; translating one would break a copy-paste into the CLI. The
 *     parity test asserts their absence by scanning this file's values.
 *  2. **No key exists for a fact IA §8 marks not-rendered.** There is no
 *     occurrence, history, provenance, relation, lease, document, counter, trend,
 *     identity-line or knowledge-rollup family — a translation pass cannot
 *     resurrect a removed surface by adding a string.
 *  3. **Two copy constraints the read model fixes.** The in-progress plan line
 *     says the plan's *recorded* progress (and, when blocked, its *recorded*
 *     reason) — never "the first uncompleted step", because the store carries no
 *     checklist. The five gate-step labels name all five steps while the read can
 *     only mark one of the first four.
 */

export const en = {
  /** The four absence states own four key families; there is no "no data". */
  state: {
    "not-applicable": {
      labelWord: "n/a",
      body: "This does not resolve to a subject, so the answer is undetermined.",
    },
    absent: {
      labelWord: "not declared",
      body: "The record declares nothing here.",
      pointer: "The concept exists elsewhere in this repository.",
    },
    empty: {
      labelWord: "empty",
      body: "The read succeeded and there is nothing to show.",
      hint: "Nothing has been created here yet.",
    },
    /** A filtered list's empty result — its own family, never the store's. */
    "empty-filtered": {
      labelWord: "empty",
      body: "No record matches the current filters.",
      hint: "Clearing a filter may reveal more.",
    },
    unavailable: {
      labelWord: "unavailable",
      body: "This could not be read.",
    },
  },

  /**
   * The shell's own text: the navigation landmark's accessible name and the two
   * switch labels. `nav.primary` is copy even though nothing renders it, because an
   * `aria-label` reaches the reader through assistive technology.
   */
  shell: {
    nav: {
      primary: "Primary",
      overview: "Overview",
      issues: "Issues",
      milestones: "Milestones",
    },
    skipLink: "Skip to content",
    footer: "Milestones are editable here · every other change goes through the CLI",
    openIssueCount: (n: number): string => `${n} open ${n === 1 ? "issue" : "issues"}`,
    storeRevision: (n: number) => `${n} store revision`,
    theme: { label: "Colour scheme", light: "Light", dark: "Dark" },
    language: { label: "Language", en: "English", zh: "中文" },
    store: {
      sessionOnly: "This browser blocks storage, so these choices last for this session only.",
    },
  },

  common: {
    previous: "Previous",
    next: "Next",
    clear: "Clear filters",
    anyOption: "Any",
    notKnown: "Not known",
    dateUnknown: "Date unknown",
    none: "None",
    dash: "—",
  },

  overview: {
    identityRead: (at: string) => `read ${at}`,
    screenSubtitle: (open: number, clock: string | null) =>
      `${open} open ${open === 1 ? "issue" : "issues"}${clock === null ? "" : ` · ${clock}`}`,
    pageTitle: "Overview",
    trendHeading: "Issue flow trend",
    trendRange: (from: string, to: string) => `${from} → ${to}`,
    trendChartTitle: (from: string, to: string) => `Cumulative captured and retired issues, ${from} to ${to}`,
    trendCaptured: "Captured (cumulative)",
    trendRetired: "Retired (cumulative)",
    trendLegend: (datedOpen: number, recordedOpen: number) =>
      `${datedOpen} dated open · ${recordedOpen} recorded open`,
    trendGap: (datedOpen: number, undated: number) =>
      undated === 0
        ? `Dated history closes at ${datedOpen} open.`
        : `Dated history closes at ${datedOpen} open; ${undated} events carry no recorded date.`,
    /**
     * see packages/ui/src/components/IssueFlowTable.tsx (the header cells) and
     * packages/ui/src/view-model/overview.ts (`flowModel`) — the prototype's short
     * `.mini-table` form of the same cumulative columns the chart draws, so the
     * "(cumulative)" qualifier stays in the legend instead of repeating in five headers.
     */
    flowDate: "Date",
    flowCaptured: "Captured",
    flowRetired: "Retired",
    flowOpen: "Open difference",
    flowOrigin: "Origin",
    residualsHeading: "Open residual issues",
    /**
     * The prototype's panel meta is a grouping descriptor, not a count: the tally inside the
     * panel already states every number it would repeat.
     */
    residualsTotal: () => "by severity",
    milestonesHeading: "Milestones",
    openMilestones: "Open milestones",
    milestonesSummary: (milestones: number, open: number) => `${milestones} milestones · ${open} open`,
    milestoneProgress: (done: number, total: number) => `${done}/${total}`,
    milestoneEffort: (sessions: number | null) => (sessions === null ? "unestimated" : `${sessions} sessions`),
    milestoneOpenCount: (open: number) => ` · ${open} open`,
    milestoneOpen: (open: number) => `${open} open`,
    severityLabels: {
      critical: "Critical",
      high: "High",
      medium: "Medium",
      low: "Low",
      nit: "Nit",
    },
  },

  issues: {
    filtersHeading: "Filters",
    pageTitle: "Issues",
    tableCaption: "Issues",
    columns: {
      id: "ID",
      title: "Title",
      severity: "Severity",
      disposition: "Disposition",
      kind: "Kind",
      milestone: "Milestone",
      lastActivity: "Last activity",
    },
    filters: {
      disposition: "Disposition",
      kind: "Kind",
      severity: "Severity",
      search: "Search",
      clear: "Clear filters",
    },
    // The prototype's screen meta (`packages/ui/design-system/prototype.html:1098`), stating the disposition
    // the filters actually select — `open` is only true for the default view.
    scope: (disposition: string) => (disposition === "" ? "all" : disposition),
    order: "severity desc, last activity desc, id asc",
    /** The Issues screen keeps its own dated-history disclosure (the Overview one is gone). */
    trendTableSummary: "Dated history (table alternative)",
    resultSummary: (total: number) => `${total} results`,
    range: (from: number, to: number, total: number) => `${from}–${to} of ${total}`,
  },

  issueDetail: {
    breadcrumb: { label: "Breadcrumb", current: "Issues" },
    identityHeading: "Identity",
    revisionLabel: "Revision",
    fields: {
      id: "ID",
      milestone: "Milestone",
      kind: "Kind",
      severity: "Severity",
      disposition: "Disposition",
      owner: "Owner",
      occurrences: "Occurrences",
      registeredAt: "Registered",
      closedAt: "Closed",
      noMilestone: "None",
      noOwner: "Unassigned",
    },
    /** The count is the surviving fact; the rows it used to summarise are gone. */
    occurrenceCount: (count: number) => `${count} seen`,
    impactHeading: "Impact",
    acceptanceHeading: "Acceptance criteria",
    closureNoteHeading: "Closure note",
    identityKeysHeading: "Identity keys",
    relationsHeading: "Relations",
    provenanceHeading: "Provenance",
    historyHeading: "Disposition history",
    occurrencesHeading: "Occurrences",
    occurrenceObservedAt: "Observed at",
    occurrenceLocation: "Location",
    occurrenceRecorded: "Recorded",
    historyColumns: { from: "From", to: "To", reason: "Reason", actor: "Actor", recorded: "Recorded" },
    historyNote: "Only recorded transitions appear. Intermediate states were never recorded and are not inferred.",
    provenanceColumns: { kind: "Kind", target: "Target", sourceHash: "Source hash", origin: "Origin", importedAt: "Imported at" },
    relationsColumns: { relation: "Relation", issue: "Issue", title: "Title" },
    sourceHeading: "Source",
    sourceKindLabel: "Source kind",
    sourceIdentityLabel: "Source identity",
    sourceLocationLabel: "Location",
    sourceRootCauseLabel: "Root cause key",
    sourceAcceptanceLabel: "Acceptance key",
    identityKeyLabel: "Identity key",
    providerLabel: "Provider",
  },

  milestones: {
    pageTitle: "Milestones",
    milestonesHeading: "Milestone board",
    milestonesUnit: "milestones",
    unassignedUnit: "unassigned issues",
    milestoneOpen: (open: number) => `${open} open`,
    effort: (sessions: number) => `${sessions} sessions`,
    unestimated: "unestimated",
    countLabels: { open: "open", resolved: "resolved", retired: "retired without resolution", total: "total" },
    unassigned: (count: number) => `${count} issues are not assigned to a milestone`,
    timelineUnassigned: "unassigned",
    timelineUnassignedIssues: (count: number) => `${count} ${count === 1 ? "issue" : "issues"}`,
    writes: {
      create: "Create",
      nameLabel: "Milestone name",
      effortLabel: "Sessions",
      effortInvalid: "The session count must be a whole number of at least 1, or left empty.",
      statusLabel: "Status",
      edit: "Edit",
      save: "Save",
      cancel: "Cancel",
      assign: "Assign issues",
      unassign: "Unassign",
      assignCap: "Showing the first 50 unassigned open issues. Narrow the issue list to see the rest.",
      assignLoading: "Loading assignable issues…",
      assignFailed: "The assignable issues could not be read:",
      assignRetry: "Retry",
      remove: "Remove",
      removeConfirm: "Remove this milestone?",
      refusalLead: "The store refused the change:",
    },
  },
} as const;

/**
 * The shape every locale must provide: `en`'s **key set and function signatures**
 * with the string literals widened.
 *
 * Without the widening, `as const` would type each English string as its own
 * literal and no translation could satisfy `Copy` — the type would demand
 * Chinese copy equal to the English. Widening keeps the structure exact (a missing
 * or extra key still fails) and leaves the function signatures alone, so a locale
 * cannot change `plansProgress`'s arity.
 */
type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => R
    : { readonly [K in keyof T]: Widen<T[K]> };


/** The copy tree every locale must provide. `zh.ts` is typed against it. */
export type Copy = Widen<typeof en>;
