/**
 * @mstar-harness/engine — public entry (exports map `.` → `dist/engine.js`).
 *
 * Engine = importable library for deterministic harness checks; the CLI and
 * OpenCode plugin consume it in-process. `core` is the shared type/version
 * base, `path` implements harness path resolution + scaffold + gitignore
 * checks, `status` implements the status.json schema and residual lifecycle,
 * `project` implements the findings-cleanup gate, `workflow` implements
 * the workflow snapshot schema and the integration merge mutex shape,
 * `dispatch` implements the Assignment field contract, default-branch
 * gate, QC seat mapping and tri-identity/anti-recursion prechecks, `lint`
 * implements marker/TDD-triple/plan-quality/frontmatter/STRATEGY checks and
 * ephemeral/provenance citation discovery,
 * `design-md` validates DESIGN.md token frontmatter + light/dark parity +
 * completeness levels, `audit` redacts secrets, scans credentials, runs
 * supply-chain checks and writes the codebase-audit review report into its
 * `{REVIEW_DIR}` run directory, and `compound` validates
 * knowledge-doc schema, reference existence, index rows and the
 * Maintain scope. `roles` validates the role reference mapping +
 * parameter tables and the load-order contract, `prreview` implements the
 * PR-review tally/score/verdict arithmetic and the merge-class/verdict
 * constants (mstar-audit pr-review.md § Tally and derived score), `qcreview`
 * is the QC seat-report contract (frontmatter fields + verbatim verdict
 * vocabulary + body-verdict agreement + Summary/Findings count parity +
 * truncation/verdict coherence, `mstar-review-qc` SKILL.md § 席位预算与截断), `host`
 * detects the active
 * host from tool shapes, resolves skill roots and defines the type-only
 * `HostAdapter` contract, `gates` is the host-neutral coordination-write
 * gate core (target classification + content/edit validation + reason
 * formatting, shared by the omp and ZCode host gates), and
 * `host-gate-paths` is the single-sourced gate path glue behind both — the
 * chained landing-path resolver plus the case-folded authority naming and
 * classification every host write gate imports (#442) — and `skill-authoring`
 * lints frontmatter +
 * 5-question bodies and resolves skill-relative asset paths, and
 * `cleanup` is the pure worktree/branch cleanup planner (immutable facts
 * in, stable `cleanup.*` remove/keep/refuse decisions out).
 */
export type { GateResult, Severity, ValidationResult } from "./core.js";
export { SEVERITY_ORDER, applyEnforcement, readDeclaredNodeFloor, warnUncheckableNodeFloor, readHarnessVersion, readJson, resolveProjectRoot, writeJson } from "./core.js";
export type {
  ResolveHarnessDirOptions,
  ResolveSpecsDirOptions,
  ResolveTrackedDirOptions,
  ReviewRunLevel,
  ReviewRunRequest,
  ReviewRunSpec,
  ScaffoldOptions,
} from "./path.js";
export type { LinearBinding, LinearBindingRefusal, LinearFacetMapping, MstarcConfig, MstarcStringKey, RepoLinearBinding } from "./mstarc.js";
export {
  COLLABORATION_SECTION,
  LINEAR_MAPPING_SECTION,
  LINEAR_SECTION,
  MSTARC_FILE,
  MSTARC_PROJECT_DIR_KEY,
  MSTARC_REVIEW_DIR_KEY,
  MSTARC_SECTION,
  MSTARC_WORKFLOW_DIR_KEY,
  BOOLEAN_FALSE,
  BOOLEAN_TRUE,
  defaultLinearMapping,
  findMstarc,
  loadMstarc,
  parseLinearBinding,
  parseMstarc,
  readRepoLinearBinding,
  resolveRepoRoot,
} from "./mstarc.js";
export type { MarkdownLinkDiagnostic, MarkdownLinkResult } from "./markdown-links.js";
export { checkMarkdownLinks, readTrackedMarkdown } from "./markdown-links.js";
export type { ParagraphAnchoringResult, ParagraphViolation } from "./markdown-wrap.js";
export { checkParagraphAnchoring } from "./markdown-wrap.js";
export type { CollaborationIdentityCode, CollaborationLocation, CollaborationMode } from "./collaboration-identity.js";
export {
  CollaborationIdentityError,
  collaborationLocationOfRepoKey,
  resolveCollaborationLocation,
} from "./collaboration-identity.js";
export type {
  CollaborationAdoption,
  CollaborationAuthority,
  CollaborationAuthorityProbe,
  CollaborationBinding,
  CollaborationStamp,
  CollaborationStoreHandle,
  CollaborationUpgradeReceipt,
  IssueRef,
} from "./collaboration-store.js";
export {
  adoptCollaborationBinding,
  assertIssueRef,
  COLLABORATION_MIGRATIONS,
  initializeCollaborationStore,
  ISSUE_REF_PATTERN,
  mintIssueRef,
  openCollaborationStore,
  openRemoteCache,
  probeCollaborationAuthority,
  readCollaborationAuthority,
  readCollaborationBinding,
  readRemoteCacheAuthority,
  upgradeCollaborationStore,
  upgradeExistingCollaborationStore,
  withCollaborationWrite,
  withRemoteCacheWrite,
  writeCollaborationBinding,
  writeRemoteCollaborationBinding,
} from "./collaboration-store.js";
export type {
  ObservationSubmission,
  ProviderIssueIdentity,
  ProviderProjectScope,
  RemoteAvailability,
  RemoteBindResult,
  RemoteCatalogEntity,
  RemoteCatalogLink,
  RemoteConfirmedEffect,
  RemoteMilestone,
  RemoteMstarIssue,
  RemoteObservationResult,
  RemoteObservedSubject,
  RemoteEvent,
  RemoteEventChange,
  RemoteIntent,
  RemoteIntentBinding,
  RemoteIntentExecutionKey,
  RemoteIntentRequest,
  RemoteIntentState,
  RemotePendingIntent,
  RemotePendingIntents,
  RemoteProjectStatus,
  RemoteSnapshot,
  RemoteAdoptionRequest,
  RemoteDispatchPermit,
  RemoteDispatchResult,
  ForkObservation,
  RemoteIntentRead,
  RemoteIssueWrite,
  RemoteNoChange,
  RemoteProjectWrite,
  RemoteReceiptOutcome,
  RemoteReceiptRecord,
  RemoteResolution,
  RemoteStatus,
  RemoteWriteOrigin,
  RemoteBatchAdmission,
  RemoteBatchAdmissionItem,
  RemoteBatchDispatch,
  RemoteBatchDispatchTarget,
  RemoteBatchLeftBehindItem,
  RemoteBatchReceiptItem,
  RemoteBatchReceiptResult,
  ScopeCapabilities,
  ScopeCheck,
  ScopeOutcome,
  SnapshotCoverage,
  VerificationBatch,
} from "./collaboration-remote.js";
export {
  abandonRemoteIntent,
  admitRemoteBatch,
  bindRemoteAuthority,
  dispatchRemoteBatch,
  dispatchRemoteIntent,
  frozenIntent,
  ingestRemoteObservation,
  pendingRemoteEffect,
  prepareRemoteAdoption,
  prepareRemoteIntent,
  prepareRemoteIssueWrite,
  prepareRemoteProjectWrite,
  prepareRemoteResolution,
  readPendingIntents,
  readRemoteIntent,
  readRemoteStatus,
  recordRemoteBatchReceipt,
  recordRemoteReceipt,
  reconcileRemoteIntent,
  remoteEventHead,
} from "./collaboration-remote.js";
export type { RemoteMigrationIssue, RemoteMigrationManifest } from "./collaboration-migration.js";
export { REMOTE_MIGRATION_BATCH_LIMIT, exportRemoteMigration, manifestDigestOf } from "./collaboration-migration.js";
export type {
  RemoteIssueRead,
  RemoteProjectEvidence,
  RemoteReadView,
} from "./collaboration-remote-read.js";
export { openRemoteReadView } from "./collaboration-remote-read.js";
export type {
  CutoverActivationOptions,
  CutoverManifest,
  CutoverReceipt,
  CutoverSource,
} from "./collaboration-cutover.js";
export {
  activateCollaborationCutover,
  applyCollaborationCutover,
  planCollaborationCutover,
} from "./collaboration-cutover.js";
export type { IssueMovePhase, IssueMoveRecord, IssueMoveRole, IssueMoveRoute } from "./cross-authority-move.js";
export type { MoveCounts, MoveReceipt, MoveRequest } from "./cross-authority-move.js";
export type {
  ExchangeReceipt,
  IssueMoveConfirmation,
  IssueMoveDocument,
  IssueMoveDocumentPhase,
  ObservedMoveSubject,
} from "./cross-authority-move.js";
export {
  discardAcrossAuthorities,
  discardMove,
  moveAcrossAuthorities,
  moveAcrossByDocument,
  moveDocumentOf,
} from "./cross-authority-move.js";
export {
  assertPlanWritingPath,
  canonicalizeNearestExisting,
  emitGitignoreSnippet,
  HarnessRootRetiredError,
  hasHarnessRootDeclaration,
  resolveAdrDir,
  resolveFixedHarnessDir,
  resolveHarnessDir,
  resolveIterationDir,
  resolveKnowledgeDir,
  resolvePlanDir,
  resolveProjectDir,
  resolveReviewDir,
  resolveReviewRunDir,
  resolveScaffoldDirs,
  resolveSddDir,
  resolveSpecsDir,
  trackedDirCandidates,
  REVIEW_RUN_LEVELS,
  resolveTrackedResultDir,
  resolveWorkflowDir,
  reviewRunDirName,
  scaffoldHarness,
  validateGitignore,
} from "./path.js";
// Path ownership: the Git-backed probe decides whether a harness path is owned
// as expected — process state inside the control checkout, tracked results
// committable at all. `mstar path check` is its only consumer.
export type {
  PathOwnershipCheck,
  PathOwnershipCode,
  PathOwnershipFinding,
  PathOwnershipProbe,
  PathOwnershipTarget,
  PathOwnershipWarning,
} from "./path-check.js";
export { checkPathOwnership, isResultPath, nearestExistingDir, pathOwnershipWarning, probePathOwnership } from "./path-check.js";
// The one registered-plan path contract (prerequisite contract §4): iteration
// registration, the catalog registration preflight, the Prepare append and the
// readiness readers import THIS resolver instead of restating the
// `{PLAN_DIR}/<plan-id>.md` convention — one parser, one refusal type.
export type { PlanPathRefusalCode, RegisteredPlanFile, RegisteredPlanFileInput } from "./plan-path.js";
export { PlanPathError, planDeclaredHeaders, resolveRegisteredPlanFile } from "./plan-path.js";
export type {
  PlanRow,
  ResidualEntry,
  StatusDoc,
  StatusV2Doc,
  WorkflowEntry,
} from "./status.js";
export { STATUS_V2_PAYLOAD_SCHEMA } from "./status.js";

export {
  normalizeSeverity,
  resolveCompassEnforcement,
  resolveMstarcEnforcement,
  resolveRepoEnforcement,
  validatePlanRow,
  validateResidual,
  validateStatus,
  validateStatusV2,
  validateWorkflowEntry,
} from "./status.js";
export type {
  DeliveryRegistrationEvidence,
  IntegrationMergeLease,
  RegisterIterationWorkflowOptions,
  RegisterPlanWorkflowOptions,
  WorkflowCompoundOutcome,
  WorkflowDeliveryEvidence,
  WorkflowDeliveryKind,
  WorkflowExecutionPolicy,
  WorkflowLifecycleStatus,
  WorkflowLifecycleType,
  WorkflowSnapshot,
} from "./workflow.js";
export {
  assertDeliveryRegistrationCoherence,
  consultDeliveryEvidence,
  deliveryBranchOf,
  isTerminalSnapshot,
  LEGACY_WORKTREE_PATH_CODE,
  deliveryEvidenceViolations,
  canonicalIterationCompassRef,
  normalizeIterationCompassRef,
  validateIntegrationMergeLease,
  WORKFLOW_COMPOUND_OUTCOMES,
  WORKFLOW_DELIVERY_KINDS,
  WORKFLOW_LIFECYCLE_STATUSES,
  WORKFLOW_LIFECYCLE_TYPES,
  WORKFLOW_SNAPSHOT_FILE,
  WORKFLOW_TERMINAL_STATUSES,
  validateWorkflowSnapshot,
} from "./workflow.js";
export { WORKFLOW_SNAPSHOT_PAYLOAD_SCHEMA } from "./workflow.js";

// Lifecycle-phase derivation and sparse registration intent are shared by migration and ACTIVE workflow operations.
export type { DerivedPlanRegistration, LifecyclePhaseDerivation } from "./workflow.js";
export {
  CLOSE_PHASE,
  DERIVED_PHASE_CODE,
  EXECUTE_PHASE,
  PREPARE_PHASE,
  deriveLifecyclePhase,
  derivePlanRegistration,
} from "./workflow.js";
export type {
  CleanupDecision,
  CleanupFacts,
  CleanupTarget,
  CleanupTargetKind,
} from "./cleanup.js";
export { planWorktreeCleanup } from "./cleanup.js";
export type {
  AssignmentBranchForms,
  AssignmentFields,
  AssignmentSourceResult,
  ComposeDispatchGateOptions,
  ComposeDispatchGateResult,
  AssignmentFrontmatterParse,
  DefaultBranchOptions,
  EnforcementFlag,
  EnforcementSource,
  ExecutionModeToNOptions,
  ExecutionModeToNResult,
  ValidateAssignmentFieldsOptions,
} from "./dispatch.js";
export {
  BUDGET_LABELS,
  RETURN_SHAPE_LABELS,
  REVIEW_SEAT_ROLES,
  antiRecursionPrecheck,
  assertDefaultBranchProtected,
  assertTriIdentity,
  assignmentHeaderRegion,
  assignmentBranchFormsOf,
  assignmentFrontmatterEntries,
  assignmentFrontmatterParse,
  classifyReviewOrAuditRound,
  composeDispatchGate,
  declaredAssignmentBranches,
  executionModeToN,
  isReadOnlyAssignmentRole,
  legacyAssignmentShape,
  legacyFormatViolation,
  parseAssignmentBranchForms,
  parseAssignmentFields,
  parseAssignmentFieldsFromFrontmatter,
  parseBranchPolicyDirectOnBranch,
  parseEnforcementFlag,
  parseEnforcementFlagFromFrontmatter,
  validateAssignmentFields,
  validateControlWriteAssignment,
  readAssignmentSource,
} from "./dispatch.js";
export type {
  BranchProbeOptions,
  CommitBoundaryInput,
  CommitBoundaryOptions,
  L1PreDispatchInput,
  L2PreDispatchInput,
  MainWorktreeInfo,
  QcAlignmentAssignment,
  QcSnapshotAssignment,
  WorkflowEntryPreDispatchInput,
  WorkflowEntryPreDispatchResult,
  WorktreeTrack,
} from "./worktree.js";
export {
  assertBranchAlignment,
  assertControlClean,
  assertControlVsFeaturePath,
  assertMainWorktreeResidency,
  assertQcAlignment,
  commitBoundaryCheck,
  workflowEntryPreDispatchCheck,
  hasHarnessRoot,
  isDistinctCheckout,
  l1PreDispatchCheck,
  l2PreDispatchCheck,
  probeCheckoutRoot,
  readMainWorktree,
  singleReviewSnapshot,
} from "./worktree.js";
export type {
  ImplementerSessionLedger,
  ReviewPackageOptions,
  SddAction,
  SddActionKind,
  SddExecutionContext,
  SddWorkspaceOptions,
  StickyRulesInput,
  StickyRulesResult,
  TaskBriefOptions,
} from "./sdd.js";
export {
  GIT_CAPTURE_MAX_BYTES,
  SddScriptError,
  assertBaseSha,
  checkSddAction,
  implementerSessionStickyRules,
  readProgressLedger,
  resolveSddExecutionContext,
  reviewPackage,
  runInSddContext,
  sddWorkspace,
  taskBrief,
  taskReportExists,
} from "./sdd.js";
export type {
  CatalogCompletenessGap,
  CatalogCompletenessReport,
  CatalogCompletenessRoot,
  CompassDoc,
  PhaseGateOptions,
  PhaseGateResult,
  PhaseTransition,
  SnapshotDoc,
} from "./iteration.js";
export {
  assertCatalogCompleteness,
  evaluatePhaseGate,
  evaluatePostMergeCloseFromExecutionAuthority,
  readRegisteredWorkflowFromExecutionAuthority,
  parseCompassFrontmatter,
  parseCompassFrontmatterText,
  pushCadenceProbe,
  readCatalogCompleteness,
  validateCompassFrontmatter,
} from "./iteration.js";
export type {
  BindingErrorCode,
  CollaborationObservation,
  CollaborationProviderScope,
  CollaborationScope,
  FindingsObservation,
  ProjectBinding,
  ProjectBindingMutation,
  ProjectBindingRead,
  ProjectBindingReceipt,
  ProjectBindingTarget,
  ProjectErrorCode,
  ProjectIdentity,
  ProjectIdentityLifecycle,
  ProjectMutation,
  ProjectPatch,
  ProjectReceipt,
  ProjectRegisterDoc,
  ProjectRegisterEntry,
  ProjectRegisterInput,
} from "./project.js";
export {
  BindingError,
  PROJECT_REFERENCES_DIR,
  PROJECT_REGISTER_FILE,
  ProjectError,
  _DEFAULT_PROJECT,
  bindProject,
  findingsCleanupGate,
  listProjectReferenceFiles,
  observePlanFindings,
  projectExists,
  readProjectBinding,
  readProjectIdentity,
  registerProject,
  updateProject,
  validateProjectRegister,
} from "./project.js";
export type { HarnessDocKind, ValidateStatusWriteDocOptions } from "./gates.js";
export {
  MAX_STATUS_CONTENT_LENGTH,
  eventTargetPaths,
  formatStatusWriteBlockReason,
  harnessDocKindOfTarget,
  isHarnessRootDir,
  validateStatusWriteDoc,
  violationLine,
} from "./gates.js";
export type { FrontmatterAndBody, FrontmatterEntry, JsonObject } from "./document-frontmatter.js";
export {
  DocumentFrontmatterError,
  extractFrontmatterAndBody,
  fencedCodeTracker,
  parseDocumentFrontmatterEntries,
  parseDocumentFrontmatter,
  parseSimpleFrontmatter,
} from "./document-frontmatter.js";
export type { DocumentField, DocumentFieldType, DocumentKind, DocumentSchema } from "./document-schema.js";
export { documentSchema, validateDocumentFrontmatter } from "./document-schema.js";
// Git-backed document discovery: the corpus roots are read directly and metadata
// is derived from the path and frontmatter, so no registration or cache stands
// between a document and its listing. `document-schema.ts` already exports its
// own `DocumentKind` (plan/assignment/sdd-brief/pm-acceptance), so this entry
// names the corpus vocabulary `CorpusDocumentKind`; documents.ts keeps the
// brief's `DocumentKind` name for direct module imports.
export type {
  DocumentDetail,
  DocumentErrorCode,
  DocumentKind as CorpusDocumentKind,
  DocumentLifecycle,
  DocumentRef,
  DocumentRootKind,
  DocumentSummary,
  ListDocumentsOptions,
} from "./documents.js";
export { DOCUMENT_KIND_NAMES, DocumentError, getDocument, listDocuments } from "./documents.js";
// Git input pins: a prepared execution freezes one commit, the
// repository-relative path of each input and the SHA-256 of its blob, so a
// later edit is verifiable drift instead of silently substituted bytes.
export type { GitInputPin, GitInputPinCheck, GitInputPinErrorCode, GitInputRef } from "./git-input-pin.js";
export { GitInputPinError, freezeGitInputs, readGitInputPin, verifyGitInputPin } from "./git-input-pin.js";
export {
  MAX_SYMLINK_HOPS,
  STORE_AUTHORITY_FILES,
  STORE_AUTHORITY_NAMES,
  SYMLINK_RESOLUTION_REFUSED_CODE,
  SymlinkResolutionError,
  caseFoldedDocKind,
  caseFoldedRegisterRoot,
  isStoreAuthorityName,
  isStoreAuthorityTarget,
  landedPathOf,
} from "./host-gate-paths.js";
export type {
  DeliveryLiftDeclaration,
  DeliveryLiftDeclarations,
  LegacyV1Conversion,
  MigrateSnapshot,
} from "./migrate.js";
export {
  DeliveryDeclarationError,
  MIGRATE_STATUS_FILE,
  NOTES_LEDGER_FILE,
  convertLegacyV1Tree,
} from "./migrate.js";
export type {
  CompletenessItem,
  CompletenessLevel,
  CompletenessPlaceholder,
  CompletenessResult,
  DesignFrontmatter,
} from "./design-md.js";
export {
  assertLightDarkParity,
  completenessLevel,
  parseDesignFrontmatter,
  validateDesignTokenFrontmatter,
} from "./design-md.js";
export type {
  AuditCategory,
  AuditConfidence,
  AuditEffort,
  AuditEvidence,
  AuditFinding,
  AuditPriority,
  AuditRisk,
  AuditSeverity,
  AuditSeverityRank,
  AuditTraceKind,
  AuditTraceStep,
  RedactResult,
  ScaffoldAuditReportOptions,
  ScaffoldAuditReportResult,
  ScannedSecret,
  SecretFinding,
  SupplyChainFinding,
  SupplyChainFindingKind,
  SupplyChainResult,
} from "./audit.js";
export {
  AUDIT_CATEGORIES,
  AUDIT_CONFIDENCES,
  AUDIT_EFFORTS,
  AUDIT_PRIORITIES,
  AUDIT_RISKS,
  scaffoldAuditReport,
  scanSecrets,
  supplyChainChecks,
  validateAuditFindingGates,
} from "./audit.js";
export {
  KNOWLEDGE_BUG_PROBLEM_TYPES,
  KNOWLEDGE_CATEGORY_MAP,
  KNOWLEDGE_KNOWLEDGE_PROBLEM_TYPES,
  KNOWLEDGE_PROBLEM_TYPES,
  KNOWLEDGE_REQUIRED_FIELDS,
  KNOWLEDGE_RESOLUTION_TYPES,
  KNOWLEDGE_SEVERITIES,
  assertKnowledgeCatalogCompleteness,
  compoundRefreshScope,
  referenceExists,
  scopeGuard,
  validateSchemaYaml,
} from "./compound.js";
export type { ReferenceCheckResult } from "./compound.js";

export type {
  AdrBucket,
  AdrLintFailure,
  AdrLintResult,
  CommentPointer,
  CommentedCodeFinding,
  EphemeralCitation,
  IterationCompassOptions,
  LintProfile,
  LintProfileOptions,
  PlanQualityFinding,
  PlanQualityResult,
  ProvenanceCitation,
  SimplifyMarker,
  TemporaryMarker,
  TemporaryMarkerResult,
  UnclassifiedComment,
  UntrackedTodo,
} from "./lint.js";
export {
  ADR_BUCKETS,
  ADR_CLASSES,
  CODE_FILE_EXTENSIONS,
  SPECS_REQUIRED_SECTIONS,
  assertSddTddTriple,
  findCommentedCode,
  findCommentPointers,
  findEphemeralCitations,
  findProvenanceCitations,
  findSimplifyMarkers,
  findTemporaryMarkers,
  findUnclassifiedComments,
  findUntrackedTodos,
  sourceDialect,
  lintAdrDoc,
  lintAdrTree,
  lintIterationCompass,
  lintSkillFrontmatter,
  lintSpecsDoc,
  lintSpecsTree,
  lintStrategySections,
  planQualityBar,
} from "./lint.js";
export type {
  DevTrackParam,
  QcReviewerParam,
  RoleFamily,
  RoleMappingEntry,
  RoleMappingOptions,
} from "./roles.js";
export {
  DEV_TRACK_PARAMS,
  LEGACY_ARCHIVE_SKILL,
  QC_REVIEWER_PARAMS,
  ROLE_MAPPING,
  SHARED_FAMILIES,
  collectLegacyArchiveReferenceTexts,
  lintLoadOrder,
  mergeLegacyArchiveReferences,
  validateRoleMapping,
} from "./roles.js";
export type { DetectResult, HostAdapter, HostId, SkillRootPaths, ToolSignal } from "./host.js";
export { detectHost, resolveSkillRoot } from "./host.js";
export type { FiveQuestionMode, FiveQuestionSection, SkillLintKind, SkillLintProfile } from "./skill-authoring.js";
export {
  classifySkillLint,
  FIVE_QUESTION_SECTIONS,
  RUNTIME_HEADING_ALIASES,
  lintFiveQuestion,
  lintFrontmatter,
  resolveAssetPath,
  stripFrontmatter,
} from "./skill-authoring.js";
export type {
  MergeClass,
  MstarReviewFinding,
  MstarReviewTally,
  MstarReviewV1,
  PrIncomplete,
  PrReportTarget,
  PrReviewRunFacts,
  PrReviewSeatPromptOptions,
  PrReviewSettlement,
  PrReviewSizing,
  PrReviewTier,
  PrTierKeyword,
  PrScoreBand,
  PrSizeBand,
  PrTallyInput,
  PrTallyResult,
  PrVerdict,
  ResolvePrReviewTierInput,
  ReviewChangesetMode,
  ReviewInlineComment,
  ReviewPostPlan,
  ReviewThreadFacts,
  ThreadGateConfirmation,
  ThreadGateDecision,
  ValidateFindingDocOptions,
} from "./prreview.js";
export {
  MERGE_CLASSES,
  PR_REVIEW_NUDGE_CADENCE,
  PR_REVIEW_TIER_BUDGETS,
  PR_SCORE_BANDS,
  PR_VERDICTS,
  REVIEW_EMOJI,
  computePrTally,
  decideThreadGate,
  parseReviewThreads,
  threadGateDigest,
  pickReviewBranchName,
  planReviewPost,
  preflightChangeset,
  prReviewReportPath,
  prReviewSeatPrompt,
  prReviewSizing,
  renderReviewMarkdown,
  resolvePrReviewSettlement,
  resolvePrReviewTier,
  scoreBand,
  synthesizeReview,
  validateFindingDoc,
  validateMstarReviewV1,
  validatePrReviewReport,
} from "./prreview.js";
export type { QcVerdict } from "./qcreview.js";
export { QC_VERDICTS, validateQcReport } from "./qcreview.js";
export { MSTAR_REVIEW_V1_PAYLOAD_SCHEMA } from "./qcreview.js";

/** Artifact kinds are `review` and `json` only (the `status` / `snapshot` /
 * `residuals` kinds are retired). */
export type { ArtifactDoc, ArtifactKind, ArtifactRef, ArtifactStore } from "./store.js";
export { persistPayloadContracts, PERSIST_PAYLOAD_CONTRACTS } from "./coordination.js";

export {
  createFsStore,
  getArtifactStore,
  guardInjectedStore,
  legacyStatusDocPath,
  loadStoreModule,
  resolveArtifactPath,
  setArtifactStore,
} from "./store.js";

export { activeLifecyclePlanId, collectActiveLifecycleBranches } from "./lifecycle-branches.js";
export type { ActiveLifecycleBranch } from "./lifecycle-branches.js";

export { WorkflowSnapshotValidationError } from "./workflow.js";

// Adapter-only execution identity (prerequisite contract §3.1): one shared
// tuple + scope validator every adapter and later DB consumer imports instead
// of declaring a second shape.
export type { ExecutionIdentity, ExecutionIdentityOptions, ExecutionIdentityRole, ExecutionIdentityScope } from "./session-identity.js";
export { SESSION_ID_MAX_LENGTH, assertSafeSessionId, validateExecutionIdentity } from "./session-identity.js";

export {
  CoordinationError,
  EXECUTION_PIN_CONFLICT_CODE,
  ExecutionPinConflictError,
  PLAN_PARALLELISM_VALUES,
  assertExecutionInputPin,
  executionInputHash,
  readExecutionInputPin,
  resolveProcessHarnessDir,
} from "./coordination.js";
export type {
  CoordinationRole,
  PlanCoordinationOperation,
  ResidualInput,
} from "./coordination.js";
// The retired FILE route's envelope bytes: the migration importer and the
// not-yet-cut issue-domain authorization read them as import sources, never as
// authority. The shape + one byte-witness reader live in `coordination-envelope`.
export { readSessionEnvelope } from "./coordination-envelope.js";
export type { CoordinationSession } from "./coordination-envelope.js";
export type {
  CompletionEvidence,
  CompletionRecord,
  IntegrationResultInput,
  PlanPrepareConfig,
  PlanProgress,
  PreparedCoordination,
  RowCoordination,
  AcceptanceGate,
  FindingsCleanupMode,
} from "./coordination-write.js";
export type { RootAssociation } from "./coordination.js";
export { resolveIntentRoot, resolveIntentTarget } from "./coordination.js";
export type { StoreContext, StoreErrorCode, StoreHandle, StoreRuntimeInfo, StoreDb } from "./store-db.js";
// Issue-store boundary: lazily acquires
// `node:sqlite` — importing this index never loads the driver or opens a DB.
//
export {
  MIGRATIONS,
  SCHEMA_VERSION_TABLE_SQL,
  StoreError,
  assertStoreRuntimeSupported,
  compareVersions,
  detectStoreRuntime,
  initializeStore,
  migrationChecksum,
  openStore,
  storeDbPath,
  upgradeStore,
} from "./store-db.js";
export type {
  DshSessionBinding,
  DshSessionBindingUpdate,
  DshStatusEmission,
  DshStatusEmissionRead,
  DshWorkflowEventInput,
  DshWriteResult,
  DshSelectedGeneration,
} from "./host-state-store.js";
export {
  advanceDshScanBound,
  appendDshLedgerRow,
  appendDshWorkflowEvent,
  readDshLedgerWindow,
  readDshScanBound,
  readDshStatusEmission,
  readDshSessionBinding,
  recordDshStatusEmission,
  writeDshSessionBinding,
} from "./host-state-store.js";
export { rowValidationRoute } from "./workflow.js";
export {
  advanceSchemaWithGeneratedAttestation,
  assertNoOpenCompositeReservations,
  upgradeStoreMinimal,
  type MinimalStoreUpgradeResult,
  type OpenCompositeReservation,
} from "./store-upgrade-minimal.js";
export {
  completeCatalogRelocation,
  preflightUpgrade,
  readCatalogRelocationReceipt,
  relocateCatalogHome,
  type CatalogRelocationPlan,
  type CatalogRelocationReceipt,
} from "./catalog-relocation.js";
// Coordinator-only execution authority: version tokens, registration,
// current coordinator binding and required workflow/plan reads.
export type {
  ActiveLifecycleBranchDoc,
  ExecutionCaller,
  ExecutionContext,
  ExecutionErrorCode,
  ExecutionKind,
  ExecutionPlanView,
  ExecutionRead,
  ExecutionReceipt,
  ExecutionSessionRef,
  ExecutionState,
  ExecutionToken,
} from "./execution-store.js";
export {
  ExecutionError,
  adoptTerminalWorkflow,
  bindExecutionSession,
  createExecutionWorkflow,
  initializeExecutionAuthority,
  readActiveLifecycleBranchDocs,
  readExecutionPlan,
  readExecutionState,
  readInactiveCoordinatorSessions,
  serializeExecutionValue,
} from "./execution-store.js";
export type { ExecutionBinding } from "./execution-session.js";
export {
  assertExecutionSessionCurrent,
  createLocalExecutionIdentity,
  decodeExecutionSessionRef,
  encodeExecutionSessionRef,
  executionContextFor,
  resumeExecutionSession,
} from "./execution-session.js";
// Coordinator-only direct plan operation union and transition entrypoint.
export type { CoordinationOperation, DeliveryRoute } from "./execution-coordination.js";
export { mutateExecutionPlan } from "./execution-coordination.js";
export type {
  CollaborationCompositeEffects,
  CollaborationEffectReceipt,
  CompositeAbandonReceipt,
  CompositeIntent,
  CompositeKey,
  CompositeKind,
} from "./collaboration-operations.js";
export {
  abandonCompositeReservation,
  remoteCompositeEntryOperationId,
  remoteCompositeOperationId,
} from "./collaboration-operations.js";
// §3 the WORKFLOW-level surface: the closed `WorkflowExecutionOperation` union
// (phase, lifecycle, execution-policy, integration-worktree, delivery) plus the
// explicit coordinator recovery bootstrap — the one transition that replaces a
// crashed/imported/revoked coordinator identity by named stop evidence instead
// of an old credential. Both consume the §3.1 envelope (operation id, session
// reference, exact token) and are exported only once complete.
// ADDITIVE export: the per-kind transition bodies and the pinned-witness
// helpers stay module-scoped.
export type { WorkflowExecutionOperation } from "./execution-workflow.js";
export { mutateExecutionWorkflow, recoverExecutionCoordinator, reopenExecutionWorkflow, workflowExecutionPolicyViolations } from "./execution-workflow.js";
export type {
  CaptureInput,
  ClosureEvidence,
  Disposition,
  IssueAction,
  IssueActionSpec,
  IssueDetail,
  IssueErrorCode,
  IssueFilter,
  IssueKind,
  IssueLink,
  IssueMove,
  IssuePage,
  IssueProvenanceKind,
  IssueReceipt,
  IssueRelationKind,
  IssueReopen,
  IssueTriage,
  MutationContext,
  OccurrenceInput,
  TerminalDisposition,
  IssuePayloadName,
  IssueProjectMove,
  PayloadFieldSchema,
} from "./issue.js";
export {
  IssueError,
  appendOccurrence,
  assertIssueWriteSeat,
  captureIssue,
  closeIssue,
  computeIdentityKey,
  getIssue,
  showIssue,
  linkIssue,
  listIssues,
  moveIssue,
  moveIssueOn,
  reopenIssue,
  reopenIssueOn,
  triageIssue,
  assignIssueMilestone,
  ISSUE_ACTIONS,
  ISSUE_ACTION_NAMES,
  ISSUE_DISPOSITIONS,
  ISSUE_KINDS,
  ISSUE_PROVENANCE_KINDS,
  ISSUE_RELATIONS,
  ISSUE_SEVERITIES,
  ISSUE_PAYLOAD_SCHEMAS,
  TERMINAL_DISPOSITIONS,
  vocabularyMap,
} from "./issue.js";
export {
  ISSUE_BATCH_JSON_SCHEMA,
  ISSUE_BATCH_LIMIT,
  ISSUE_BATCH_OPS,
  ISSUE_BATCH_SCHEMA,
  issuePayloadSchema,
  parseIssueBatch,
  parseIssuePayload,
  payloadForms,
  type IssueBatchManifest,
  type IssueBatchOpName,
  type IssueBatchOperation,
  type IssueBatchPayloadError,
  type IssuePayloadError,
  type IssuePayloadSpec,
  type PayloadForm,
} from "./issue-payload-schema.js";
export {
  batchIssues,
  type IssueBatchReceipt,
  type IssueBatchResult,
} from "./issue-batch.js";
export {
  moveHandoffDocumentSchema,
  remoteAdoptionDocumentSchema,
  remoteBatchReceiptDocumentSchema,
  remoteBindDocumentSchema,
  remoteForkObservationDocumentSchema,
  remoteMigrationManifestSchema,
  remoteObserveDocumentSchema,
  remoteReceiptDocumentSchema,
  remoteReconcileDocumentSchema,
  remoteResolutionDocumentSchema,
} from "./remote-documents.js";
// why: The remote record shapes the sync ledger consumes (issue-sync): what an
// agent's external issue tools hand back, normalized. The engine owns no
// transport and no credential, so no provider interface, page envelope or
// failure list lives here — a listing is the caller's own array.
export type { ProviderItem, ProviderWritePayload } from "./issue-sync/provider.js";
export type {
  AcquireRunInput,
  CursorInput,
  LedgerSummary,
  MarkFailedInput,
  MarkItemInput,
  MarkSkippedInput,
  MarkUnconfirmedInput,
  PlanItemInput,
  ReadItemInput,
  SyncDirection,
  SyncErrorCode,
  RunLease,
  SyncItem,
  SyncItemState,
  WriteCursorInput,
} from "./issue-sync.js";
export {
  SyncError,
  acquireRun,
  claimItem,
  isOlderInstant,
  markApplied,
  markFailed,
  markSkipped,
  markUnconfirmed,
  planItem,
  readCursor,
  readItem,
  readLedgerSummary,
  readRun,
  recordRefusal,
  releaseRun,
  replanItem,
  resetCursor,
  withSyncWrite,
  writeCursor,
} from "./issue-sync.js";
// why: One-way push (M1): candidates, the payload plan, the ledger protocol, the
// result recorder and ambiguous-create recovery by correlation marker. mstar
// makes no external call — the caller's own tools write, and these verbs own the
// local half.
export type {
  PlanOutcome,
  PushCandidate,
  PushContext,
  PushOutcome,
  PushPlan,
  PushResult,
  ReconcileReport,
} from "./issue-sync/push.js";
export {
  PUSH_DIRECTION,
  adoptItem,
  assertReleaseTargets,
  externalIdOf,
  identityConflict,
  // why: The push planner is exported as `planPushItem`: the ledger's own cycle
  // opener already owns the name `planItem` on this surface.
  planItem as planPushItem,
  reconcileWith,
  recordResults,
  requestHash,
  selectPushCandidates,
} from "./issue-sync/push.js";
// why: The correlation marker between a Linear issue and the local row it mirrors,
// plus the git identity that stamps it: repo (owner/name) + local issue id +
// pushing author. No store id and no token, so any clone of the repository can
// decide whether a remote issue is its own.
export type { MarkerFields } from "./issue-sync/marker.js";
export { decodeMarker, encodeMarker } from "./issue-sync/marker.js";
export type { RepoIdentity } from "./issue-sync/identity.js";
export { normalizeRepoRemote, readRepoIdentity } from "./issue-sync/identity.js";
// why: Ingest association: a listing the caller fetched with its own tools becomes
// ledger associations only — associated / drift / foreign / orphan / unmanaged.
// No local issue is created, updated or closed.
export type { IngestContext, IngestEntry, IngestReport } from "./issue-sync/ingest.js";
export { ingestRecords } from "./issue-sync/ingest.js";
// Catalog authority: catalog metadata is
// the DB authority for project/iteration/plan/document identity, locations,
// relations and archived/superseded lifecycle. No execution status, no
// projection, no Markdown index.
export type {
  CatalogDetail,
  CatalogDocumentKind,
  CatalogEntity,
  CatalogEntityInput,
  CatalogEntityKind,
  CatalogEntityPatch,
  CatalogErrorCode,
  CatalogFilter,
  CatalogKey,
  CatalogLifecycle,
  CatalogLink,
  CatalogLinkInput,
  CatalogOperation,
  CatalogPage,
  CatalogReceipt,
  CatalogRelation,
  CatalogRootKind,
} from "./catalog.js";
export {
  CatalogError,
  catalogRootDir,
  getCatalog,
  linkCatalogEntities,
  listCatalog,
  registerCatalogEntity,
  updateCatalogEntity,
} from "./catalog.js";
// see packages/engine/src/index.ts - // The `{HARNESS_DIR}/planboard.md` grammar and the findings `mstar planboard
// check` reports. Pointers only: the planboard holds no state, and its read
// touches the issue store without writing either side.
export type { PlanboardFinding, PlanboardFindingCode, PlanboardFindings } from "./planboard.js";
export { PLANBOARD_FINDING_CODES, PLANBOARD_FILE, PLANBOARD_SECTION_CAP, checkPlanboard, parsePlanboard } from "./planboard.js";
// Catalog import/discovery/portability: discovery is a read-only proposal,
// import applies a reviewed plan through the catalog domain verbs, export is
// versioned transport. The CLI family
// (contract §2 `mstar catalog ...`) consumes exactly this surface.
export type {
  CatalogExport,
  CatalogImportConflict,
  CatalogImportDrift,
  CatalogImportEntityMapping,
  CatalogImportEntityProposal,
  CatalogImportErrorCode,
  CatalogImportEvidence,
  CatalogImportInput,
  CatalogImportLinkProposal,
  CatalogImportPartialState,
  CatalogImportPlan,
  CatalogImportProvenance,
  CatalogImportReceipt,
  CatalogImportReviewedLink,
  CatalogImportRetirementSection,
  CatalogImportSourceDigest,
  CatalogImportUnknown,
  CatalogImportUnknownCode,
  CatalogImportVerification,
} from "./catalog-import.js";
export {
  CATALOG_EXPORT_VERSION,
  CATALOG_IMPORT_PLAN_VERSION,
  CatalogImportError,
  catalogExportToInputs,
  discoverCatalog,
  exportCatalog,
  importCatalog,
  planCatalogImport,
  verifyCatalogImport,
} from "./catalog-import.js";
// Legacy registration-journal recovery: the ONE service that lists, aborts and
// purges a half-written journal created before the ACTIVE-only cutover.
// ADDITIVE export: the engine package's exports map is the only reachable
// surface for the CLI transport and for the readers that must refuse a pending
// operation.
export type {
  CatalogExecutionAbort,
  CatalogExecutionBinding,
  CatalogExecutionBindingKind,
  CatalogExecutionKind,
  CatalogExecutionPhase,
  CatalogRegistrationErrorCode,
  PendingCatalogRegistration,
  PurgeCatalogRegistrationReceipt,
} from "./catalog-registration.js";
export {
  CATALOG_REGISTRATION_JOURNAL_VERSION,
  CatalogRegistrationError,
  abortCatalogExecution,
  assertCatalogExecutionCommitted,
  listPendingCatalogRegistrations,
  readCatalogRevisions,
  purgeCatalogRegistration,
} from "./catalog-registration.js";
export {
  assertRegisteredCompassDocument,
  assertRegisteredPlanDocuments,
  canonicalRegistrationIdentity,
  normalizeIterationPlanPaths,
  resolveRegistrationPlan,
  validateRegistrationRequest,
  workflowEntryOf,
  type RegistrationKind,
  type RegistrationPlan,
  type RegistrationReceipt,
  type RegistrationRequest,
  type RegistrationWorkflow,
} from "./execution-registration-request.js";
export { registerShippedCatalogExecution } from "./execution-registration.js";
// Section 7 the ACTIVE registration route: the ONE verb that publishes the
// execution lifecycle it registers — header, registry membership, plan rows,
// sealed frozen inputs and the operation receipt. `registerShippedCatalogExecution`
// (execution-registration.ts) composes onto the atomic
// `commitExecutionRegistration`, deriving the root creation token internally;
// identity is transport-resolved. No document registry, delta, binding or
// revision is written: `prepare` freezes Git inputs and documents are read from
// Git directly.
export { commitExecutionRegistration } from "./execution-registration.js";
// §5 the single source READ adapter: one read transaction, an exact
// workflow/plan address and the token of the scope that was actually read
// (root / workflow / plan). `legacy` and `staged` keep the unchanged file
// route — which the route helper below reports — while a store that exists and
// cannot answer (corrupt, drifted, busy, unsupported) is always a refusal.
// ADDITIVE export: the DB adapter, the consumer route decision and the
// selection type are the whole published surface; the stored-row assembly and
// the token grammar stay module-scoped in `execution-store.ts`.
export type { ExecutionReadSelection } from "./execution-read.js";
export { readExecutionAuthority, readExecutionCleanupState } from "./execution-read.js";
// Disposable execution/roadmap projections: the ONE source-I/O boundary
// (`refreshProjections`) over the JSON execution authority, plus its two
// halves -- the pure validated capture and the atomic publication/last-good
// path. ADDITIVE export: the engine package's exports map is the only
// reachable surface for the store read boundary and for the CLI/dashboard
// transport.
export type {
  ProjectedCompass,
  ProjectedLease,
  ProjectedPlan,
  ProjectedWorkflow,
  ProjectionCapture,
  ProjectionErrorCode,
  ProjectionFreshness,
  ProjectionMetadata,
  ProjectionRows,
  ProjectionSourceDigest,
  ProjectionSourceKind,
  ProjectionSourceState,
  RefreshReport,
  SourceDiagnostic,
} from "./projection.js";
export {
  PROJECTION_FORMAT_VERSION,
  ProjectionError,
  captureProjectionSources,
  publishProjectionCapture,
  refreshProjections,
} from "./projection.js";
// Issue-store read boundary: the ONE read entry for dashboard and rollup
// consumers -- one handle per request, every view query in one read
// transaction, and an honest projection disclosure in the envelope. It also
// carries the §5 execution-SOURCE route decision (`resolveExecutionReadRoute` /
// `readExecutionSource`): the DB adapter answers an ACTIVE authority, the
// pre-activation file route stays file-authoritative, and a store that exists
// and cannot answer refuses instead of falling back. `resolveCurrentAuthority`
// is that route decision as a value (S2/E02): the durable authority generation
// a DB-route caller re-asserts before it commits. ADDITIVE export: the engine
// package's exports map is the only reachable surface for the CLI transport
// (`packages/cli/src/store-read.ts`) and for the dashboard consumers; no
// producer surface is changed.
export type {
  CatalogIdentityDTO,
  CompassDTO,
  DashboardBadge,
  DashboardFilters,
  DashboardView,
  DashboardViewData,
  ExecutionObservation,
  ExecutionReadRoute,
  ExecutionSourceRead,
  IssueFlow,
  IssueFlowBucket,
  IterationDTO,
  IterationExecutionLifecycle,
  IterationGateStep,
  IterationListDTO,
  IterationPlanDTO,
  LeaseDTO,
  MilestoneDTO,
  OpenIssueRollup,
  OverviewDTO,
  OverviewMember,
  ProjectListDTO,
  ProjectListItem,
  ReadEnvelope,
  ReadProjection,
  ResidualCounts,
  StoreReadErrorCode,
  StoreReadQuery,
  StoreReadSources,
  WorkflowDTO,
  WorkflowListDTO,
  WorkflowPlanDTO,
} from "./store-read.js";
export {
  StoreReadError,
  queryDashboard,
  queryIssueFlow,
  queryOpenIssueRollup,
  readExecutionSource,
  readProjectCatalogRow,
  resolveCurrentAuthority,
  resolveExecutionReadRoute,
  withStoreRead,
} from "./store-read.js";
// Dashboard view layer: the generic request half of the dashboard read
// transport -- a view name becomes validated `DashboardFilters`, then one
// `withStoreRead` envelope. It carries no transport knowledge, so the CLI's
// loopback HTTP server and the dsh panel endpoint each keep their own argument
// surface and call this one implementation, which makes the refusal messages
// and the read-boundary semantics identical for both. ADDITIVE export.
export {
  MAX_DASHBOARD_SEARCH_LENGTH,
  dashboardFailure,
  dashboardFilters,
  readDashboardView,
  refuse,
  requireSafeId,
} from "./dashboard-view.js";
// Read-only migration planner plus the staged apply/receipt/replay half: the
// migration transport of the store migration protocol (issue contract §7). It
// enumerates the legacy residual registers through the configured project
// resolver, classifies every row against the declared legacy vocabulary,
// embeds the catalog dry-run inventory, and applies a reviewed manifest in one
// transaction with a persistent ID mapping. Preview creates no DB and no
// receipt; retiring the legacy sources is a separate, authorized step.
// ADDITIVE export: the engine package's exports map is the only reachable
// surface for the CLI transport.
export type {
  MigrationEntryMapping,
  MigrationHistoryRow,
  MigrationIdMapping,
  MigrationManifest,
  MigrationReceipt,
  MigrationRetirement,
  MigrationSourceFile,
  MigrationSourceIdentity,
  MigrationUnknown,
  MigrationVocabulary,
  StoreMigrationErrorCode,
} from "./store-migrate.js";
export {
  MIGRATION_MANIFEST_VERSION,
  MIGRATION_VOCABULARY,
  applyStoreMigration,
  migrationManifestHash,
  planStoreMigration,
  StoreMigrationError,
} from "./store-migrate.js";
// Activation barrier, legacy-source retirement and the consistent backup: the
// second half of the §7 protocol (apply≠activate≠retire, D19). `activateStore`
// flips the authority generation atomically against a strict installed-consumer
// attestation, `retireStoreSources` moves exact reviewed bytes under a
// resumable ledger, and `backupStore` records a quiesced `VACUUM INTO` recovery
// point with its identity. ADDITIVE export: the engine package's exports map is
// the only reachable surface for the CLI transport (`packages/cli/`), and the
// migrated verbs are exercised live only in G6's authorized ops window.
export type {
  ActivationAttestation,
  ActivationReceipt,
  AttestationConsumerKind,
  AttestationDisposition,
  BackupExecutionMeta,
  BackupReceipt,
  CollaborationBackupImage,
  InstalledConsumerAttestation,
  LegacyRetirementEntry,
  LegacyRetirementRow,
  PreCutoverBackupReceipt,
  RepositoryBackupReceipt,
  RetiredRegister,
  RetiredSection,
  RetirementReceipt,
  ReviewedBackupAuthority,
  StoppedSessionAttestation,
  StoreActivationErrorCode,
  StoreAuthorityHandle,
} from "./store-activation.js";
export {
  CONSUMER_KINDS,
  DISPOSITIONS,
  SESSION_STATES,
  ACTIVATION_PROTOCOL_VERSION,
  activateStore,
  activationReceiptFor,
  appliedReceiptFor,
  assertAuthorityCurrent,
  assertBackupDescribesStore,
  backupPreCutoverStore,
  backupRepositoryStores,
  backupStore,
  currentAuthorityHandle,
  ensureCollaborationAuthority,
  assertDiscardLegacyApplicable,
  activateStagedExecutionStore,
  markLegacyRetirementCause,
  markLegacyRetirementMoved,
  planLegacyRetirement,
  readLegacyRetirement,
  retireLegacyInputs,
  restoreCollaborationBackup,
  retireStoreSources,
  StoreActivationError,
  validateActivationAttestation,
  validateRecoveryAttestation,
} from "./store-activation.js";
// §5 F1 the retained workflow-notes ledger: the append-only record writer plus
// its pure coverage normalizer. The record shape, the receipt and the coverage
// facts are the whole published surface, and the write path stays behind the
// engine's own authorization.
export type {
  WorkflowNote,
  WorkflowNoteAppendReceipt,
  WorkflowNoteHistoricalRecord,
  WorkflowNoteRecord,
  WorkflowNotesCompactionMarker,
  WorkflowNotesCoverageFacts,
  WorkflowNotesReadWindow,
} from "./execution-ledgers.js";
export {
  ExecutionLedgerError,
  EXECUTION_LEDGER_ERROR_CODES,
  WORKFLOW_NOTES_COMPACTION_MARKER_KIND,
  WORKFLOW_NOTES_LEDGER_MAX_BYTES,
  WORKFLOW_NOTES_LEDGER_READ_BYTES,
  appendWorkflowNote,
  normalizeWorkflowNotesCoverage,
  workflowNotesLedgerPath,
} from "./execution-ledgers.js";
// Execution disaster recovery: standalone store-backup inspection, explicit
// whole-store restore from that image, and live-state diagnostic export.
// `previewExecutionRestore` is read-only; `restoreExecutionBackup` verifies
// the operator-approved loss digest and backup before replacing the store;
// `exportExecutionState` emits canonical reporting data without session
// identity or credential paths. `inspectBackupCopy` is shared by backup and
// restore validation. The package export map is the public surface.
export type { BackupInspection } from "./store-activation.js";
export type {
  ProjectMilestoneStatus,
  ProjectMilestoneDTO,
  MilestoneAssignment,
  MilestoneAdd,
  MilestonePatch,
  MilestoneMutation,
  MilestoneReceipt,
  MilestoneIssueDTO,
  MilestoneRead,
  MilestoneNamesRead,
} from "./milestone-store.js";
export {
  MilestoneError,
  addMilestone,
  updateMilestone,
  removeMilestone,
  readMilestonesOn,
  queryMilestones,
  queryMilestoneNames,
} from "./milestone-store.js";
export type {
  ExecutionDiagnosticExport,
  ExecutionRecoveryAuthorityDifference,
  ExecutionRecoveryErrorCode,
  ExecutionRecoveryPreview,
  ExecutionRestoreReceipt,
} from "./execution-recovery.js";
export {
  ExecutionRecoveryError,
  EXECUTION_RECOVERY_PROTOCOL_VERSION,
  exportExecutionState,
  previewExecutionRestore,
  restoreExecutionBackup,
} from "./execution-recovery.js";
// Recovery-first intent contract (S1): the sparse `IntentContext` a public
// lifecycle operation accepts, the `RecoveryProblem`/`RecoveryDetails`
// sidecar it reports (`recovery` on success, `error.details.recoveryFacts` on a
// refusal) and the shared per-operation semantic selections
// (`PLAN_OPERATION_SEMANTICS` / `WORKFLOW_OPERATION_SEMANTICS`,
// `selectSemanticFields`) the freshness/replay frames compare instead of
// whole-document hashes. The same module carries the resolution vocabulary a
// sparse caller reads back — `RootResolution` / `TargetResolution` /
// `AuthorityVerdict` and the `resolvedFrom` / `warnings` element shapes (S2/E02)
// — while `unresolvedRecovery` stays module-scoped: only the engine constructs
// that sidecar, a consumer reads it. Types and the selection table land here
// before any caller widens; ADDITIVE export — the engine package's exports map
// is the only reachable surface for consumers.
export type {
  AuthorityRoute,
  AuthorityVerdict,
  IntentContext,
  RecoveryDetails,
  RecoveryProblem,
  ResolutionSource,
  ResolutionWarning,
  RootResolution,
  SemanticSelection,
  TargetResolution,
} from "./recovery-intent.js";
export {
  PLAN_OPERATION_SEMANTICS,
  selectSemanticFields,
  WORKFLOW_OPERATION_SEMANTICS,
} from "./recovery-intent.js";

// why: No Linear credential and no OAuth flow live in the engine: mstar performs no
// Linear request, and the bearer belongs to the host's own credential store.

