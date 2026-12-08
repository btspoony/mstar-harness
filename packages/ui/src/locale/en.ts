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
      pointer: "The concept exists elsewhere in this project.",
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
      workflows: "Workflows",
      iterations: "Iterations",
      projects: "Projects",
    },
    skipLink: "Skip to content",
    footer: "Milestones are editable here · every other change goes through the CLI",
    openIssueCount: (n: number): string => `${n} open ${n === 1 ? "issue" : "issues"}`,
    storeRevision: (n: number) => `${n} store revision`,
    theme: { label: "Colour scheme", light: "Light", dark: "Dark" },
    scope: { label: "Project scope", all: "All projects" },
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
    identityBuilt: (at: string) => `built ${at}`,
    identityBuiltUnknown: "never built",
    identityRead: (at: string) => `read ${at}`,
    screenScopeAll: "All projects",
    noProjectReason: "no project resolves for this read",
    screenSubtitle: (scope: string, open: number, clock: string | null) =>
      `${scope} · ${open} open issues${clock === null ? "" : ` · ${clock}`}`,
    pageTitle: "Overview",
    projectsHeading: "Projects",
    /**
     * Scoped honestly: the collaboration read's `projects` member is all projects
     * under a local lane and only the collaboration scope's projects under a remote
     * one. These rows are not the unscoped catalogue (`/api/projects` is), so the
     * meta names the scope beside the total.
     */
    projectsMeta: (total: number) =>
      `${total} ${total === 1 ? "project" : "projects"} · this read's collaboration scope`,
    projectsTruncated: (shown: number, total: number) => `Showing ${shown} of ${total} projects`,
    projectOpenIssues: (open: number) => `${open} open`,
    noDescription: "—",
    noLifecycle: "no lifecycle",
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
    /** The dated-history table's own column labels (the prototype's `flow.thCaptured` family); the series above is cumulative — see packages/ui/src/components/IssueFlowTable.tsx */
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
    residualsScope: "all projects",
    milestoneProjectUnattributed: "unattributed",
    milestonesHeading: "Milestones",
    milestonesSummary: (milestones: number, open: number) => `${milestones} milestones · ${open} open`,
    milestoneProgress: (done: number, total: number) => `${done}/${total}`,
    milestoneEffort: (sessions: number | null) => (sessions === null ? "unestimated" : `${sessions} sessions`),
    milestoneOpenCount: (open: number) => ` · ${open} open`,
    milestoneOpen: (open: number) => `${open} open`,
    projection: {
      current: "current",
      stale: "stale",
      unavailable: "unavailable",
    },
    /**
     * The bounded absence notice (I-001078): a count plus a small named sample,
     * never one concatenated paragraph of internal paths.
     */
    projectionNotice: {
      affected: (sources: number): string => `${sources} ${sources === 1 ? "source" : "sources"} affected`,
      missing: (sources: number): string => (sources === 1 ? "1 missing" : `${sources} missing`),
      samples: (samples: readonly string[]): string => samples.join(", "),
      omitted: (sources: number): string => (sources === 1 ? "1 more" : `${sources} more`),
      generic: "The projection read reported a problem this page cannot name.",
    },
    severityLabels: {
      critical: "Critical",
      high: "High",
      medium: "Medium",
      low: "Low",
      nit: "Nit",
    },
  },

  focus: {
    pageTitle: "Focus",
    branchBase: "Base",
    branchSource: "Source",
    branchTarget: "Target",
    bindingBound: (workflowId: string) => `Bound to ${workflowId}`,
    bindingTerminal: (workflowId: string) => `${workflowId} is terminal`,
    bindingUnbound: "No workflow is bound to this session.",
    bindingIdle: "No workflow is running in this session.",
    idleHint: "Start a plan or iteration and its plan board appears here.",
    pickerLabel: "Pick a workflow",
    boardHeading: "Plans",
    boardEmpty: "Plans",
    groupHeading: (status: string, count: number) => `${status} · ${count}`,
    plansProgress: (done: number, total: number) => `${done}/${total}`,
    /** The plan's RECORDED next move. Never "the first uncompleted step" (D26). */
    progressLabel: "Recorded progress",
    /** The plan's RECORDED blocked reason. */
    blockedLabel: "Recorded blocked reason",
    progressAbsent: "This plan records no progress.",
    planStatusAbsent: "Status not recorded",
    deliveryHeading: "Latest iteration",
    deliveryLine: (iterationId: string, step: number, of: number) => `${iterationId} · step ${step} of ${of}`,
    deliveryNoIteration: "No iteration",
    deliveryUnknownStep: "Iteration · no delivery step recorded",
    enforcementLabel: (flag: string) => `Enforcement ${flag}`,
  },

  runtime: {
    pageTitle: "Runtime",
    totalMeta: (n: number) => `${n} ${n === 1 ? "workflow" : "workflows"}`,
    readAt: (clock: string) => `read ${clock}`,
    plansLabel: (n: number): string => (n === 1 ? "plan" : "plans"),
    typeLabel: "Type",
    openWorkflow: "Open workflow",
    branchBase: "Base",
    /**
     * see packages/ui/src/view-model/runtime.ts - The DTO's `branch.source` is the
     * delivery/work branch, so the middle anchor says so; it is never a "source
     * branch".
     */
    branchWork: "Work branch",
    branchTarget: "Target",
    planColumns: { plan: "Plan", status: "Status", progress: "Progress", done: "Done" },
    planTableCaption: "Plans under this workflow",
    planStatusAbsent: "Status not recorded",
    planProgressAbsent: "Records no progress.",
    dash: "—",
    truncated: (shown: number, total: number) => `Showing ${shown} of ${total}`,
    registryNote: (terminal: number) =>
      `${terminal} terminal ${terminal === 1 ? "workflow" : "workflows"} not in the active registry`,
    adoptedNote: (adopted: number) =>
      `${adopted} terminal ${adopted === 1 ? "workflow" : "workflows"} adopted into the registry`,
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
      project: "Project",
      milestone: "Milestone",
      lastActivity: "Last activity",
    },
    filters: {
      disposition: "Disposition",
      project: "Project",
      kind: "Kind",
      severity: "Severity",
      search: "Search",
      clear: "Clear filters",
    },
    // The prototype's screen meta (`prototype.html:1098`), stating the disposition
    // the filters actually select — `open` is only true for the default view. A
    // partial page cannot count the projects it never saw, so the span drops
    // rather than guessing.
    scope: (disposition: string, projects: number | null) => {
      const word = disposition === "" ? "all" : disposition;
      if (projects === null) return word;
      return projects === 1 ? `${word} across 1 project` : `${word} across ${projects} projects`;
    },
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
      project: "Project",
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

  workflows: {
    pageTitle: "Workflows",
    totalMeta: (n: number): string => `${n} ${n === 1 ? "workflow" : "workflows"}`,
    activeRegistrationsMeta: (n: number): string =>
      `${n} active ${n === 1 ? "registration" : "registrations"}`,
    projectedFrom: (revision: number): string => `projected from store rev ${revision}`,
    filters: {
      status: "Status",
      type: "Type",
      search: "Search workflow id or title",
      clear: "Clear filters",
      any: "Any",
      results: (shown: number, total: number) => shown === total ? `${shown} results` : `${shown} of ${total} results`,
    },
    tableCaption: "Workflows",
    registryNote: (terminal: number) => `${terminal} terminal workflow${terminal === 1 ? "" : "s"} not in the active registry`,
    columns: {
      id: "Workflow",
      title: "Document title",
      status: "Status · phase",
      root: "Document path",
      updated: "Projected updated",
      plans: "Plans",
    },
    plansProgress: (done: number, total: number) => `${done}/${total} plans`,
    truncated: (shown: number, total: number) => `Showing ${shown} of ${total}`,
    noTitle: "No document",
    noRoot: "—",
    /** The degradation reason, not a badge. */
    executionUnavailable: "The execution projection for this workflow could not be read.",
  },

  workflowDetail: {
    leasesHeading: "Leases",
    leasesCount: (n: number) => `${n} active · exclusive`,
    leasesEmpty: "No lease is held on this workflow.",
    leaseColumns: { plan: "Plan", kind: "Lease kind", holder: "Holder", worktree: "Worktree path", expires: "Expires" },
    updatedMeta: (when: string) => `updated ${when}`,
    activeRegistration: "active registration",
    breadcrumb: { label: "Breadcrumb", root: "Workflows", current: "Workflow" },
    executionHeading: "Execution",
    planTableHeading: "Plans",
    documentHeading: "Document",
    fields: {
      id: "ID",
      type: "Type",
      status: "Status",
      phase: "Phase",
      startedAt: "Started",
      endedAt: "Ended",
      updatedAt: "Updated",
      branchBase: "Branch base",
      branchSource: "Branch source",
      branchTarget: "Branch target",
      title: "Title",
      documentKind: "Document kind",
      path: "Path",
      commit: "Commit",
      uncommitted: "not committed",
      sha256: "SHA-256",
      noDocument: "No document",
      notStarted: "Not started",
    },
    planColumns: { planId: "Plan", title: "Title", status: "Status", pin: "Pin", progress: "Progress", doneAt: "Done at" },
    planProgressAbsent: "Records no progress.",
    executionUnavailableLead: "Execution unavailable",
    absence: {
      "not-applicable": {
        labelWord: "n/a",
        heading: "Workflow",
        body: "No project resolves for this read, so the workflow is undetermined.",
      },
      absent: {
        labelWord: "not declared",
        heading: "Workflow",
        body: "This workflow is not here. It may have been retired or never registered.",
        pointer: "The workflow list shows what the store holds.",
      },
      empty: {
        labelWord: "empty",
        heading: "Workflow",
        body: "The read succeeded and this workflow records nothing yet.",
        hint: "Its first plan registration creates the record.",
      },
      unavailable: { labelWord: "unavailable", heading: "Workflow", body: "This workflow could not be read." },
    },
  },

  iterations: {
    membershipNote: "Each row is a compass document discovered in Git; execution is a projection over it.",
    filters: {
      lifecycle: "Lifecycle",
      search: "Search iteration id or title",
      clear: "Clear filters",
      any: "Any",
      results: (shown: number, total: number) => shown === total ? `${shown} results` : `${shown} of ${total} results`,
    },
    pageTitle: "Iterations",
    totalMeta: (n: number): string => `${n} ${n === 1 ? "iteration" : "iterations"}`,
    activeMeta: (n: number): string => `${n} active`,
    headNote: "discovered compass documents, independent of execution",
    tableCaption: "Iterations",
    columns: {
      id: "Iteration",
      title: "Document title",
      lifecycle: "Lifecycle",
      execution: "Projected execution",
      delivery: "Delivery",
      plans: "Plans",
      started: "Started",
    },
    gateStep: (step: number, of: number) => `step ${step} of ${of}`,
    noCompass: "No compass",
    noExecution: "No execution",
    /** see packages/ui/src/locale/en.ts - Said in place of every execution fact when the execution overlay could not be read. */
    executionUnavailable: "execution unavailable",
    plansProgress: (done: number, total: number) => `${done}/${total} plans`,
  },

  iterationDetail: {
    breadcrumb: { label: "Breadcrumb", root: "Iterations", current: "Iteration" },
    compassHeading: "Compass",
    compassStarted: (at: string) => `started ${at}`,
    planTableHeading: "Plans",
    plansCount: (n: number): string => `${n} ${n === 1 ? "plan" : "plans"}`,
    plansMeta: (n: number): string => `${n} ${n === 1 ? "plan" : "plans"}`,
    documentHeading: "Document",
    executionUnavailable: "execution unavailable",
    activeRegistration: "active registration",
    executionHeading: "Execution",
  compassColumns: { milestone: "Milestone", target: "Target", status: "Status" },
    fields: {
      id: "Iteration",
      title: "Title",
      document: "Document",
      documentKind: "Document kind",
      path: "Path",
      commit: "Commit",
      uncommitted: "not committed",
      sha256: "SHA-256",
      noDocument: "No document",
      root: "Root",
      compassStatus: "Compass status",
      startedAt: "Started",
      endedAt: "Ended",
      workflow: "Workflow",
      status: "Status",
      phase: "Phase",
      executionLifecycle: "Execution lifecycle",
      noWorkflow: "None",
      noCompass: "No compass",
      noSummary: "No summary recorded",
      notStarted: "Not started",
    },
    gateStep: (step: number, of: number) => `step ${step} of ${of}`,
    /** All five steps are named; the read can only mark one of the first four. */
    gateStepLabels: {
      start: "Start",
      execute: "Execute",
      close: "Close",
      "pr-delivery": "PR delivery",
      "merge-ready": "Merge ready",
    },
    gateNoCompass: "Delivery",
    planColumns: { planId: "Plan", title: "Title", status: "Status", progress: "Progress", doneAt: "Done at" },
    planProgressAbsent: "Records no progress.",
  },

  projects: {
    listHeading: "Projects",
    listMeta: "Select a project to open its milestones and issues",
    lifecycleNote: "Lifecycle is the project record's, never the execution state.",
    noLifecycle: "no lifecycle",
    pageTitle: "Projects",
    totalMeta: (n: number): string => `${n} ${n === 1 ? "project" : "projects"}`,
    openIssuesMeta: (n: number): string => `${n} open ${n === 1 ? "issue" : "issues"}`,
    headNote: "a project owns its milestones and its issues",
    tableCaption: "Projects",
    openIssues: (count: number) => `${count} open`,
    noDescription: "—",
  },

  projectDetail: {
  openIssuesUnit: "open issues",
    breadcrumb: { label: "Breadcrumb", trail: "Projects" },
    tabLabel: "Project features",
    /** see packages/ui/src/locale/en.ts - The fixed list features, in their fixed order (IA §4). */
    features: { issues: "Issues" },
    milestones: {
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
    scope: {
      label: (projectId: string) => `project: ${projectId}`,
      clear: "Clear the project scope",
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
