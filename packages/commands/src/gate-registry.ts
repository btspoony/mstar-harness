/**
 * see docs/specs/architecture/agent-navigation.md — the gate registry data: one risk
 * declaration per canonical command id.
 *
 * This module imports kernel types and no family module, so it never closes an
 * ESM cycle back through `definitions.ts`. Every live command is classified
 * here exactly once; `definitions.ts` validates both directions at catalogue
 * load, so a command added without a record (or a record left behind by a
 * removed command) fails closed instead of defaulting to "read".
 *
 * A `destructive-or-privileged` record names the code its own gate refusal
 * raises (`recovery.registrationId`). Where that code is in the #1049 recovery
 * surface, the registration supplies the repair argv; the registry copies none.
 */
import type { GateRecord } from "@mstar-harness/engine/kernel";

/** see docs/specs/architecture/agent-navigation.md — elevated gates carry the facts a reviewer acts on. */
const ELEVATED: readonly Extract<GateRecord, { risk: "destructive-or-privileged" }>[] = [
  {
    id: "pr.review.post",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "publishes a review comment to a pull request",
    protectedRisk: "an external, publicly visible review body posted to the wrong PR or with unresolved findings",
    recovery: { registrationId: "pr.review.post.wrong-target" },
    testSelector: "packages/commands/test/pr-review.test.ts::a publisher registered under a second id posts through --provider with no gh call",
  },
  {
    id: "pr.merge-gate",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "clears a pull request for merge",
    protectedRisk: "a merge admitted with unresolved threads or an invalid two-confirmation record",
    recovery: { registrationId: "pr.merge-gate.unresolved" },
    testSelector: "packages/commands/test/pr.test.ts::refuses unresolved threads and accepts a matching two-confirmation record",
  },
  {
    id: "issue-sync.apply",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "records what the host's provider tools reported for planned items",
    protectedRisk: "a delivery marked confirmed when the remote write never landed, or a second create for one local issue",
    recovery: { registrationId: "collaboration.stale-binding" },
    testSelector: "packages/commands/test/issue-sync.test.ts::apply refuses a stale collaboration binding with collaboration.stale-binding",
  },
  {
    id: "issue-sync.ingest",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "imports native provider records and associates marked issues with local issues",
    protectedRisk: "a marker-keyed association that pairs a remote issue with the wrong local record",
    recovery: { registrationId: "collaboration.stale-binding" },
    testSelector: "packages/commands/test/issue-sync.test.ts::ingest refuses a stale collaboration binding with collaboration.stale-binding",
  },
  {
    id: "store.upgrade",
    risk: "destructive-or-privileged",
    owner: "ops-engineer",
    trigger: "upgrades a store's schema to this build",
    protectedRisk: "a store written by a newer build silently downgraded, or a one-way migration applied over live authority",
    recovery: { registrationId: "store.schema-unsupported" },
    testSelector: "packages/engine/src/kernel/collaboration-store-contract.test.ts::a newer ledger with a changed inventory reports the upgrade verdict",
  },
  {
    id: "store.collaboration.restore",
    risk: "destructive-or-privileged",
    owner: "ops-engineer",
    trigger: "restores a collaboration lane from a backup",
    protectedRisk: "a restore that reinstates rows the live authority has already superseded",
    recovery: { registrationId: "collaboration.backup-incomplete" },
    testSelector: "packages/engine/src/application/store-activation.test.ts::a manifest claiming another collaboration generation is refused",
  },
  {
    id: "store.collaboration.adopt",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "adopts an observed remote binding as this checkout's authority",
    protectedRisk: "a binding adopted while the observed remote state is stale or foreign",
    recovery: { registrationId: "collaboration.stale-binding" },
    testSelector: "packages/commands/test/issue-sync.test.ts::apply refuses a stale collaboration binding with collaboration.stale-binding",
  },
  {
    id: "store.collaboration.bind",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "records the repository's external Linear project mirror binding",
    protectedRisk: "a rebind that repoints already-mirrored issues at a different remote project",
    recovery: { registrationId: "linear.rebind-refused" },
    testSelector: "packages/engine/src/domains/collaboration/project-bindings.test.ts::rebinding the identical scope is a no-op while a changed scope or provider is refused",
  },
  {
    id: "store.collaboration.withdraw",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "withdraws this checkout's collaboration selector observation",
    protectedRisk: "a withdrawal that drops a binding other lanes still address",
    recovery: { registrationId: "collaboration.cutover-required" },
    testSelector: "packages/commands/src/refusal-recovery-self-loop.test.ts::collaboration.cutover-required remains terminal with no argv",
  },
  {
    id: "store.collaboration.remote.bind",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "binds the remote authority provider for this repository",
    protectedRisk: "a remote authority bound to a provider identity the caller does not control",
    recovery: { registrationId: "collaboration.stale-binding" },
    testSelector: "packages/commands/test/issue-sync.test.ts::apply refuses a stale collaboration binding with collaboration.stale-binding",
  },
  {
    id: "store.collaboration.remote.observe",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "ingests an observed remote list into the ledger",
    protectedRisk: "an observation recorded as current after the remote already moved",
    recovery: { registrationId: "collaboration.observation-stale" },
    testSelector: "packages/engine/src/domains/collaboration/project-bindings.test.ts::complete observations and gate violation codes stay unchanged while stale decisions refuse",
  },
  {
    id: "review.run",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "creates a review run record and its materials",
    protectedRisk: "a review run recorded against an unusable or moved comparison range",
    recovery: { registrationId: "review.run.unusable-range" },
    testSelector: "packages/commands/test/review.test.ts::an unrelated range is refused instead of advertising a failing size",
  },
  {
    id: "review.prepare",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "prepares the review worktree and its materials",
    protectedRisk: "a review worktree prepared for an ambiguous or unresolved target",
    recovery: { registrationId: "prreview.setup.rollback-incomplete" },
    testSelector: "packages/commands/test/review-prepare-rollback-recovery.test.ts::dirty and moved/unproven residuals preserve work before removal and retry",
  },
  {
    id: "review.cleanup",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "removes the recorded PR-review worktree and branch",
    protectedRisk: "a review worktree or branch removed without its saved report or against another recorded branch",
    recovery: { registrationId: "worktree.cleanup.refused" },
    testSelector: "packages/engine/src/kernel/refusal-recovery.test.ts::worktree.cleanup.refused resolves the cleanup recovery",
  },
  {
    id: "view.serve",
    risk: "destructive-or-privileged",
    owner: "ops-engineer",
    trigger: "opens a review workbench listener and exposes its owner-decision append route",
    protectedRisk: "a long-lived local service that appends owner decisions to bundle files after the operator believed the workbench was read-only or narrowed to another target",
    recovery: { registrationId: "view.harness-unavailable" },
    testSelector: "packages/commands/test/view.test.ts::serve and decisions refuse without a harness root before touching effects",
  },
];

/**
 * see docs/specs/architecture/agent-navigation.md — writes that stay reversible locally:
 * each records its own operation receipt in
 * the execution or collaboration lane, so the effect is committed once under one
 * operation id and replays without a second audit row. A command whose only
 * proof would be a file it wrote is NOT here: a file is not an audit record, so
 * it carries the protected tier instead (see FILE_WRITERS below).
 */
const REVERSIBLE_WRITES: readonly (readonly [string, "execution_operations" | "collaboration_operations"])[] = [
  ["issue.add", "collaboration_operations"],
  ["issue.occurrence", "collaboration_operations"],
  ["issue.triage", "collaboration_operations"],
  ["issue.close", "collaboration_operations"],
  ["issue.reopen", "collaboration_operations"],
  ["issue.waive", "collaboration_operations"],
  ["issue.duplicate", "collaboration_operations"],
  ["issue.supersede", "collaboration_operations"],
  ["issue.link", "collaboration_operations"],
  ["issue.batch", "collaboration_operations"],
  ["milestone.add", "collaboration_operations"],
  ["milestone.update", "collaboration_operations"],
  ["milestone.assign", "collaboration_operations"],
  ["issue-sync.pending", "collaboration_operations"],
];

/**
 * see docs/specs/architecture/agent-navigation.md — writers whose only durable effect is
 * a file (or a directory tree) they create
 * or truncate. They are protected, not reversible: a plain file write records no
 * operation receipt, so it cannot satisfy the reversible tier's transaction and
 * audit obligation (AC-3). Each entry names the gate the handler actually
 * enforces and the test that proves it.
 * see docs/adr/implemented/architecture/2026-12-21-keep-unreceipted-writers-elevated.md
 */
const FILE_WRITERS: readonly Extract<GateRecord, { risk: "destructive-or-privileged" }>[] = [
  {
    id: "store.backup",
    risk: "destructive-or-privileged",
    owner: "ops-engineer",
    trigger: "writes a backup manifest to a create-only destination",
    protectedRisk: "an existing recovery point overwritten by a later, possibly damaged, copy",
    recovery: { registrationId: "collaboration.backup-incomplete" },
    testSelector: "packages/engine/src/application/store-activation.test.ts::a manifest claiming another collaboration generation is refused",
  },
  {
    id: "verify.init",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "initializes or refreshes verification evidence state for a workflow",
    protectedRisk: "a verification manifest overwritten for a different plan id or cadence, breaking checkpoint tracking",
    recovery: { registrationId: "verify.manifest-conflict" },
    testSelector: "packages/commands/test/verify.test.ts::verify.init supports minimal flags, soft-lands final cadence, and refuses plan conflict",
  },
  {
    id: "verify.packet",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "writes a blind verification packet into workflow evidence storage",
    protectedRisk: "a contaminated review, diff, or source artifact admitted into an independent verification packet",
    recovery: { registrationId: "verify.packet-contaminated" },
    testSelector: "packages/commands/test/verify.test.ts::verify.packet builds a clean blind packet, supports inline text and soft-lint warnings, and refuses hard leaks",
  },
  {
    id: "verify.record",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "appends an immutable verification attempt and optional Steering Memo",
    protectedRisk: "a duplicate attempt id colliding with prior evidence or missing report pointers recorded as verified",
    recovery: { registrationId: "verify.attempt-duplicate" },
    testSelector: "packages/commands/test/verify.test.ts::verify.record accepts minimal flags with optional report and summary",
  },
  {
    id: "verify.resolve-memo",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "resolves an open Steering Memo inside workflow evidence storage",
    protectedRisk: "an open Steering Memo closed without valid recovery proof or owner rationale",
    recovery: { registrationId: "verify.recovery-invalid" },
    testSelector: "packages/commands/test/verify.test.ts::verify.resolve-memo refuses invalid recovery and auto-binds same-CP on-track recovery",
  },
  {
    id: "verify.lock-tests",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "adds protected paths to .mstar/locked-paths.json",
    protectedRisk: "a path traversal or symlink escape written into the tamper-lock manifest",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/verify.test.ts::verify.lock-tests locks repo-contained paths, supports repeatable --path, and refuses traversal",
  },
  {
    id: "verify.unlock-tests",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "removes protected paths from .mstar/locked-paths.json and appends audit entries",
    protectedRisk: "a tamper-lock cleared without a recorded rationale and actor audit entry",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/verify.test.ts::verify.unlock-tests requires --reason, unlocks matching paths or --all, and records audit entries",
  },
  {
    id: "verify.bootstrap",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "scaffolds a project-local .agents/skills/verify-<app>/ verification checklist directory",
    protectedRisk: "an unsafe app slug escaping the project directory or overwriting an existing verification checklist without --force",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/verify.test.ts::verify.bootstrap scaffolds verify-<app>, skips existing files without --force, and overwrites with --force",
  },
  {
    id: "design-md.init-skill",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "seeds .agents/skills/design-system/SKILL.md and refreshes an existing root AGENTS.md repo-skills marker block",
    protectedRisk: "overwriting an existing design-system skill without --force or writing through a symlink under .agents/skills/design-system",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/design-md-loop.test.ts::design-md init-skill seeds, respects --force, refuses symlinks, and refreshes only AGENTS.md marker interior",
  },
  {
    id: "verify.journey",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "executes or records a hermetic behavioral journey into the verification manifest",
    protectedRisk: "a unit-only test runner accepted as behavioral evidence or a failing journey missing a Steering Memo",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/verify.test.ts::verify.journey runs hermetic commands, refuses unit-only probes, records ability-to-fail, and emits memos on failure",
  },
  {
    id: "audit.report",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "writes the audit run report into its run directory",
    protectedRisk: "an audit report written into a directory the caller did not declare, over evidence it did not produce",
    recovery: { registrationId: "audit.scaffold.refused" },
    testSelector: "packages/commands/test/scaffolds-audit.test.ts::audit report keeps the scaffold domain code for a missing findings file",
  },
  {
    id: "audit.decision-eval",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "scaffolds blind packets and sealed ground truth under the decision-eval directory in init mode",
    protectedRisk: "an existing decision-eval cohort overwritten without --force or written through a symlinked path",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/audit-decision-eval.test.ts::refuses foreign mode flags, missing --arm-b, and undeclared launch directory",
  },
  {
    id: "audit.override-review",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "appends a review entry to {HARNESS_DIR}/decision-override-reviews.json to settle an active owner-decisions.md override/note receipt",
    protectedRisk: "settling a receipt that is not an active candidate, or overwriting an unreadable settlement ledger without a refusal",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/audit-override-review-hardening.test.ts::refuses whitespace-only reviewer and reason before writing the ledger",
  },
  {
    id: "harness.init",
    risk: "destructive-or-privileged",
    owner: "ops-engineer",
    trigger: "creates the harness directory tree and its default project",
    protectedRisk: "a harness scaffolded into an MCP server's undeclared launch directory instead of a named workspace",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/local.test.ts::harness.config refuses an undeclared launch directory for project writes",
  },
  {
    id: "harness.sync-agents",
    risk: "destructive-or-privileged",
    owner: "ops-engineer",
    trigger: "syncs the mstar:repo-skills index block in root AGENTS.md with --apply",
    protectedRisk: "writing through symlinked AGENTS.md or .agents/skills, leaking plugin skills, or modifying CLAUDE.md / .agents/AGENTS.md",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/repo-skills-and-sync-agents.test.ts::refuses symlinked root AGENTS.md (live and dangling)",
  },
  {
    id: "harness.config",
    risk: "destructive-or-privileged",
    owner: "ops-engineer",
    trigger: "writes [language].process to project or global config.ini",
    protectedRisk: "a language preference written through a symlink or into an undeclared launch directory instead of the caller's config.ini",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/local.test.ts::harness.config refuses an undeclared launch directory for project writes",
  },
  {
    id: "view.decide",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "appends an Owner decision receipt to a bundle owner-decisions.md file",
    protectedRisk: "an unreceipted owner decision appended against the wrong bundle, a fuzzy title match, a read-only iteration packet, a standalone note, or a stale revision",
    recovery: { registrationId: "view.harness-unavailable" },
    testSelector: "packages/commands/test/view.test.ts::view.decide refuses without a harness root and enforces exact bundle boundaries",
  },
  {
    id: "artifact.pack",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "packs anchor, evidence, owner-decision and tamper-lock inputs into a new portable artifact bundle",
    protectedRisk: "an existing bundle directory or archive overwritten, or a symlink or escaping input path admitted into the portable bundle",
    recovery: { registrationId: "artifact.bundle-refused" },
    testSelector: "packages/commands/test/artifact.test.ts::pack and unpack refuse existing output with artifact.bundle-refused and recovery",
  },
  {
    id: "artifact.unpack",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "unpacks a verified portable artifact bundle into a fresh output directory",
    protectedRisk: "an existing non-empty output directory overwritten, or an archive path escaping the output root written to disk",
    recovery: { registrationId: "artifact.bundle-refused" },
    testSelector: "packages/commands/test/artifact.test.ts::pack and unpack refuse existing output with artifact.bundle-refused and recovery",
  },
  {
    id: "skill-draft.generate",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "writes a skill draft into {NOTES_DIR}/<date>/skill-drafts/<slug>/",
    protectedRisk: "an existing draft overwritten without --overwrite, or a draft written from a non-regular input file outside the caller's explicit --input list",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/skill-draft.test.ts::skill-draft generate refuses existing draft overwrite without --overwrite, non-regular inputs and invalid usage",
  },
  {
    id: "skill-draft.promote",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "copies a lint-passing skill draft into a project skill directory",
    protectedRisk: "an existing target skill directory overwritten without --force, a lint-failing draft promoted, or a symlink followed outside the draft directory",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/skill-draft.test.ts::skill-draft promote refuses existing targets without --force, lint-failing drafts and symlink entries with invalid usage",
  },
  {
    id: "run.init",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "creates {HARNESS_DIR}/runs/<run-id>/ledger.json and ledger.md",
    protectedRisk: "an existing run ledger overwritten by a new run id collision",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/run.test.ts::run commands reject malformed input with command.invalid-input",
  },
  {
    id: "run.track",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "adds or updates a track in the run ledger",
    protectedRisk: "two active tracks claiming the same worktree, branch or owned path",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/run.test.ts::run commands reject malformed input with command.invalid-input",
  },
  {
    id: "run.land",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "records a track as landed after proving it in Git",
    protectedRisk: "a track recorded landed without proof or before its stacked predecessor",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/run.test.ts::run commands reject malformed input with command.invalid-input",
  },
  {
    id: "run.archive",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "marks a run terminal in ledger.json and ledger.md",
    protectedRisk: "a run archived while another track still holds its live merge lock",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/run.test.ts::run commands reject malformed input with command.invalid-input",
  },
  {
    id: "planboard.add",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "writes a captured pointer or candidate into {HARNESS_DIR}/planboard.md",
    protectedRisk: "an existing board overwritten or an entry appended past its section cap",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/planboard.test.ts::planboard commands reject malformed input with command.invalid-input",
  },
  {
    id: "planboard.done",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "removes one entry from {HARNESS_DIR}/planboard.md",
    protectedRisk: "an ambiguous selector removing the wrong board entry",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/planboard.test.ts::planboard commands reject malformed input with command.invalid-input",
  },
  {
    id: "planboard.prune",
    risk: "destructive-or-privileged",
    owner: "pm",
    trigger: "removes stale and missing entries from {HARNESS_DIR}/planboard.md",
    protectedRisk: "a board rewritten from unverified collaboration reads",
    recovery: { registrationId: "command.invalid-input" },
    testSelector: "packages/commands/test/planboard.test.ts::planboard commands reject malformed input with command.invalid-input",
  },
];

/**
 * see docs/specs/architecture/agent-navigation.md — reads perform no state write and hold
 * no external service. A read may still open a Git
 * or process probe to answer its question; that touches no authority.
 */
const READS: readonly string[] = [
  "status.snapshot",
  "issue.tech-debt",
  "pr.checks",
  "issue.list",
  "issue.show",
  "issue.export",
  "milestone.list",
  "milestone.status",
  "run.status",
  "planboard.show",
  "store.collaboration.show",
  "store.collaboration.remote.status",
  "verify.status",
  "verify.doctor",
  "audit.scan",
  "audit.validate",
  "audit.drift",
  "audit.health",
  "roles.dispatch",
  "worktree.verify",
  "lint",
  "roles.validate",
  "roles.direct",
  "review.size",
  "review.seat-prompt",
  "review.budget",
  "review.tally",
  "review.report-path",
  "review.verify",
  "harness.paths",
  "doctor",
  "host.plugin",
  "host.detect",
  "host.skill-root",
  "harness.report",
  "view.decisions",
  "view.list",
  "artifact.verify",
  "schema",
];

/**
 * Every declaration, BEFORE the id map: the raw list is what catalogue load
 * validates, so two records for one id refuse as duplicates instead of the
 * later one silently overwriting the earlier in `Object.fromEntries`.
 */
export const GATE_RECORD_LIST: readonly GateRecord[] = [
  ...READS.map((id): GateRecord => ({ id, risk: "read" })),
  ...REVERSIBLE_WRITES.map(([id, receipt]): GateRecord => ({ id, risk: "reversible-local-write", receipt })),
  ...ELEVATED,
  ...FILE_WRITERS,
];

/** One record per canonical command id (lookup map built from the raw list). */
export const GATE_RECORDS: Readonly<Record<string, GateRecord>> = Object.fromEntries(
  GATE_RECORD_LIST.map((record): [string, GateRecord] => [record.id, record]),
);
