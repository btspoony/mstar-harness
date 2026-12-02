/**
 * catalog.ts — catalog authority: the typed entity registry, its relations
 * and the catalog receipt/query surface.
 *
 * Authority: `state-projection-contract.md` §2 (migration-2 schema and APIs)
 * and §1 (field-level authority separation). Catalog metadata is DB
 * authority; document bodies stay files and execution state (status, phase,
 * progress, leases, frozen inputs) stays JSON. This module therefore stores
 * no execution status and builds no projection.
 *
 * Boundary notes (P1):
 * - Identity is the composite `(kind, id)`; kind-scoped uniqueness means
 *   plan/iteration IDs keep their existing namespace.
 * - Relation targets are checked against both the allowed-pair table and the
 *   target row (plus the schema's own FKs), so a dangling or ill-typed
 *   relation is refused rather than stored.
 * - `relativePath` is relative to the already-resolved root for `rootKind`.
 *   Mutations refuse absolute paths, traversal, NUL and symlink escapes;
 *   readers disclose a missing location instead of refusing it.
 * - Registration writes are workspace-scoped domain verbs. Workflow-scoped
 *   authority (root/workflow locks, the registration journal's prepared →
 *   execution-written → committed ordering, execution pins) belongs to the
 *   registration service, not here.
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, realpathSync, type Stats } from "node:fs";
import { dirname, join, resolve as resolvePath, sep } from "node:path";
import {
  assertSafePathComponent,
  canonicalizeNearestExisting,
  resolveIterationDir,
  resolveKnowledgeDir,
  resolvePlanDir,
  resolveProjectDir,
  resolveSpecsDir,
  resolveTrackedResultDir,
} from "./path.js";
import { mainWorktreeRoot, realpathNearest } from "./git-probe.js";
import { openStore, type StoreContext, type StoreDb, storeDbPath } from "./store-db.js";

// ---------------------------------------------------------------------------
// Vocabulary (contract §2)
// ---------------------------------------------------------------------------

export type CatalogEntityKind = "project" | "iteration" | "plan" | "document";
export type CatalogRootKind = "repository" | "harness" | "plans" | "iterations" | "specs" | "knowledge" | "projects";
export type CatalogDocumentKind = "spec" | "knowledge" | "guide" | "compass" | "plan" | "review" | "other";

/**
 * note: The ONE document-kind vocabulary, shared by the local catalog verbs and the remote contract:
 * a wire shape that admits a value this list omits would let a retired kind re-enter through a
 * surface that never learned it was retired.
 */
export const DOCUMENT_KIND_NAMES = ["spec", "knowledge", "guide", "compass", "plan", "review", "other"] as const;

export type CatalogLifecycle = "active" | "archived" | "superseded";
export type CatalogRelation =
  | "belongs-to"
  | "documents"
  | "spec-ref"
  | "knowledge-ref"
  | "derived-from"
  | "supersedes";

const ENTITY_KINDS: Record<CatalogEntityKind, true> = {
  project: true,
  iteration: true,
  plan: true,
  document: true,
};
/** Execution catalog rows: project identity is collaboration authority, so it is never a stored entity. */
const STORED_ENTITY_KINDS: Record<Exclude<CatalogEntityKind, "project">, true> = {
  iteration: true,
  plan: true,
  document: true,
};
const PROJECT_REGISTER_RECOVERY =
  "mstar project register --project <id> --title <title> [--description <text>] --operation <id> --expect-store <n>";
const ROOT_KINDS: Record<CatalogRootKind, true> = {
  repository: true,
  harness: true,
  plans: true,
  iterations: true,
  specs: true,
  knowledge: true,
  projects: true,
};
const DOCUMENT_KINDS: Record<CatalogDocumentKind, true> = {
  spec: true,
  knowledge: true,
  guide: true,
  compass: true,
  plan: true,
  review: true,
  other: true,
};
const LIFECYCLES: Record<CatalogLifecycle, true> = {
  active: true,
  archived: true,
  superseded: true,
};
const RELATIONS: Record<CatalogRelation, true> = {
  "belongs-to": true,
  documents: true,
  "spec-ref": true,
  "knowledge-ref": true,
  "derived-from": true,
  supersedes: true,
};

export type CatalogKey = { kind: CatalogEntityKind; id: string };

/**
 * Mutation input shared by the catalog verbs. `operationId` makes a retry
 * idempotent and `actor` names the seat/operator the request came from;
 * `expectedRevision` is enforced wherever the contract makes it mandatory
 * (a positional argument on `updateCatalogEntity`).
 */
export type CatalogOperation = {
  operationId: string;
  actor: string;
  expectedRevision?: number;
};

export type CatalogEntityInput = {
  kind: CatalogEntityKind;
  id: string;
  title: string;
  description?: string | null;
  rootKind: CatalogRootKind;
  relativePath: string;
  documentKind?: CatalogDocumentKind | null;
  lifecycle?: CatalogLifecycle;
  sourceHash?: string | null;
};

/** Catalog-only metadata/lifecycle patch; identity is never patched. */
export type CatalogEntityPatch = {
  title?: string;
  description?: string | null;
  rootKind?: CatalogRootKind;
  relativePath?: string;
  documentKind?: CatalogDocumentKind | null;
  lifecycle?: CatalogLifecycle;
  sourceHash?: string | null;
};

export type CatalogLinkInput = {
  from: CatalogKey;
  relation: CatalogRelation;
  to: CatalogKey;
  ordinal?: number | null;
};

export type CatalogReceipt = {
  kind: CatalogEntityKind;
  id: string;
  revision: number;
  catalogRevision: number;
};

/**
 * A catalog row plus its read-only location disclosure: `absolutePath` is
 * the resolved destination and `present` reports whether it currently exists
 * (contract §2 — a stored historical location may be missing, and readers
 * disclose that instead of failing). Neither is a stored column.
 */
export type CatalogEntity = {
  kind: CatalogEntityKind;
  id: string;
  title: string;
  description: string | null;
  rootKind: CatalogRootKind;
  relativePath: string;
  documentKind: CatalogDocumentKind | null;
  lifecycle: CatalogLifecycle;
  revision: number;
  registeredAt: string;
  updatedAt: string;
  sourceHash: string | null;
  absolutePath: string;
  present: boolean;
};

export type CatalogLink = {
  fromKind: CatalogEntityKind;
  fromId: string;
  relation: CatalogRelation;
  toKind: CatalogEntityKind;
  toId: string;
  ordinal: number | null;
};

export type CatalogFilter = {
  kind?: CatalogEntityKind;
  documentKind?: CatalogDocumentKind;
  lifecycle?: CatalogLifecycle;
  /** Membership by `belongs-to`: entities linked to this project. */
  projectId?: string;
  /** Membership by `belongs-to`: entities linked to this iteration. */
  iterationId?: string;
  limit?: number;
  offset?: number;
};

export type CatalogAuthorityState = "staged" | "active";

export type CatalogPage = {
  items: CatalogEntity[];
  /** Every link incident to a listed item (either endpoint). */
  links: CatalogLink[];
  total: number;
  catalogRevision: number;
  authorityState: CatalogAuthorityState;
};

export type CatalogDetail = {
  entity: CatalogEntity;
  /** Every link incident to this entity (either endpoint). */
  links: CatalogLink[];
  catalogRevision: number;
  authorityState: CatalogAuthorityState;
};

/** Stable refusal codes; `store.*` are the shared issue-store codes. */
export type CatalogErrorCode =
  | "catalog.not-found"
  | "catalog.invalid-entity"
  | "catalog.invalid-filter"
  | "catalog.duplicate"
  | "catalog.revision-conflict"
  | "catalog.link-refused"
  | "catalog.path-refused"
  | "store.not-active"
  | "store.corrupt"
  | "store.operation-conflict";

export class CatalogError extends Error {
  readonly code: CatalogErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: CatalogErrorCode, message: string, details?: Record<string, unknown>) {
    super(`[${code}] ${message}`);
    this.name = "CatalogError";
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Location authority — resolved roots, normalization, escape refusal
// ---------------------------------------------------------------------------

/**
 * The already-resolved root for a `root_kind`. The harness root is the same
 * selected root as the database; process callers discover it before building
 * the StoreContext. The repository root is the main worktree that owns the
 * harness (its parent only when Git cannot name one) — the checkout the
 * `.agents/` corpora belong to. `.mstarc` overrides apply through the shared
 * resolvers.
 */
export function catalogRootDir(context: StoreContext, rootKind: CatalogRootKind): string {
  if (!Object.hasOwn(ROOT_KINDS, rootKind)) {
    throw new CatalogError(
      "catalog.path-refused",
      `"${String(rootKind)}" is not a configured catalog root kind; expected one of ${Object.keys(ROOT_KINDS).join(", ")}`,
    );
  }
  const harness = dirname(storeDbPath(context));
  const mainRoot = dirname(harness);
  // The repository root follows the caller's checkout for the same reason
  // tracked results do; another repository's checkout keeps its own root.
  // The harness may sit below the repository root (a nested `.mstar`), so
  // the repository root is the main worktree that owns the harness. The
  // `.agents/` corpora default there, never beside a harness that lives
  // outside the checkout.
  const repoRoot = mainWorktreeRoot(harness) ?? mainRoot;
  switch (rootKind) {
    case "repository": {
      if (context.checkoutRoot === undefined) return repoRoot;
      const callerMain = mainWorktreeRoot(context.checkoutRoot);
      return callerMain !== null && realpathNearest(callerMain) === realpathNearest(repoRoot)
        ? realpathNearest(context.checkoutRoot)
        : repoRoot;
    }
    case "harness":
      return harness;
    case "plans":
      return resolvePlanDir(harness);
    case "iterations":
      return resolveIterationDir(harness);
    // `create: false` — resolving a catalog location never creates a dir.
    // Tracked results follow the caller's checkout; only a context without one
    // falls back to the process harness.
    case "specs":
      return context.checkoutRoot === undefined
        ? resolveSpecsDir(harness, { create: false, repoRoot })
        : resolveTrackedResultDir(context.checkoutRoot, harness, "specsDir");
    case "knowledge":
      return context.checkoutRoot === undefined
        ? resolveKnowledgeDir(harness, { create: false, repoRoot })
        : resolveTrackedResultDir(context.checkoutRoot, harness, "knowledgeDir");
    case "projects":
      return resolveProjectDir(harness, { harnessDir: harness });
  }
}

/** Every configured root, resolved once per call (no repeated FS probing). */
function catalogRoots(context: StoreContext): Record<CatalogRootKind, string> {
  return {
    repository: catalogRootDir(context, "repository"),
    harness: catalogRootDir(context, "harness"),
    plans: catalogRootDir(context, "plans"),
    iterations: catalogRootDir(context, "iterations"),
    specs: catalogRootDir(context, "specs"),
    knowledge: catalogRootDir(context, "knowledge"),
    projects: catalogRootDir(context, "projects"),
  };
}

function pathRefused(message: string): CatalogError {
  return new CatalogError(
    "catalog.path-refused",
    `${message} -- no catalog write was made. Correct the --path value to a root-relative, non-traversing, non-empty path with no symlink escape (the user corrects the input value; no hidden-state repair needed).`,
  );
}

/**
 * Normalize a stored `relative_path` (contract §2): `/` separators, no
 * traversal, no NUL, never absolute. Returns the canonical stored form.
 */
function normalizeCatalogRelativePath(relativePath: string): string {
  if (typeof relativePath !== "string") {
    throw pathRefused("relativePath must be a string");
  }
  if (relativePath.includes("\0")) {
    throw pathRefused("relativePath contains a NUL byte");
  }
  const unified = relativePath.replace(/\\/g, "/");
  if (unified.startsWith("/") || /^[A-Za-z]:/.test(unified)) {
    throw pathRefused(`relativePath ${JSON.stringify(relativePath)} is absolute; it must be relative to its declared root`);
  }
  const segments: string[] = [];
  for (const segment of unified.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      throw pathRefused(`relativePath ${JSON.stringify(relativePath)} contains a parent ("..") segment`);
    }
    segments.push(segment);
  }
  if (segments.length === 0) {
    throw pathRefused(`relativePath ${JSON.stringify(relativePath)} resolves to the root itself`);
  }
  return segments.join("/");
}

/**
 * Refuse a mutation destination that escapes its declared root: absolute or
 * traversing input (already removed by normalization), a canonical target
 * outside the canonical root (`..` through an existing symlinked ancestor),
 * or a symlinked component whose realpath is outside the root — including a
 * dangling symlink, whose destination cannot be proven inside the root and
 * whose write would land on the link target.
 */
function assertPathContained(root: string, relativePath: string): void {
  const canonicalRoot = canonicalizeNearestExisting(root);
  let walked = root;
  for (const segment of relativePath.split("/")) {
    walked = join(walked, segment);
    let stats: Stats;
    try {
      stats = lstatSync(walked);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") break; // lexical tail — nothing further exists
      throw pathRefused(`relativePath cannot be checked against ${root}: ${(error as Error).message}`);
    }
    if (!stats.isSymbolicLink()) continue;
    let resolved: string;
    try {
      resolved = realpathSync(walked);
    } catch {
      throw pathRefused(`relativePath crosses ${walked}, a dangling symlink, so its destination is not inside ${canonicalRoot}`);
    }
    if (resolved !== canonicalRoot && !resolved.startsWith(`${canonicalRoot}${sep}`)) {
      throw pathRefused(`relativePath crosses the symlink ${walked} -> ${resolved}, outside ${canonicalRoot}`);
    }
    walked = resolved;
  }
  const canonicalTarget = canonicalizeNearestExisting(join(root, relativePath));
  if (canonicalTarget !== canonicalRoot && !canonicalTarget.startsWith(`${canonicalRoot}${sep}`)) {
    throw pathRefused(`relativePath resolves to ${canonicalTarget}, outside ${canonicalRoot}`);
  }
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

function requestHash(kind: string, payload: unknown): string {
  return createHash("sha256").update(`${kind}\n${JSON.stringify(payload)}`, "utf8").digest("hex");
}

function nowRfc3339(): string {
  return new Date().toISOString();
}

function invalid(message: string): CatalogError {
  return new CatalogError("catalog.invalid-entity", message);
}

function requireEntityKind(kind: unknown, code: CatalogErrorCode = "catalog.invalid-entity"): CatalogEntityKind {
  if (typeof kind !== "string" || !Object.hasOwn(ENTITY_KINDS, kind)) {
    throw new CatalogError(
      code,
      `"${String(kind)}" is not a catalog entity kind; expected one of ${Object.keys(ENTITY_KINDS).join(", ")}`,
    );
  }
  return kind as CatalogEntityKind;
}

/**
 * A stored catalog row's kind. Project identity belongs to collaboration's
 * `projects` table, so a project here is the retired route, refused with the
 * verb that now owns it (agent-facing recovery).
 */
function requireStoredEntityKind(kind: unknown, code: CatalogErrorCode = "catalog.invalid-entity"): Exclude<CatalogEntityKind, "project"> {
  if (kind === "project") {
    throw new CatalogError(
      code,
      "Project identity is collaboration authority, not an execution catalog row; use the project verb. Nothing was written.",
      { kind: "project", recovery: PROJECT_REGISTER_RECOVERY },
    );
  }
  if (typeof kind !== "string" || !Object.hasOwn(STORED_ENTITY_KINDS, kind)) {
    throw new CatalogError(
      code,
      `"${String(kind)}" is not a catalog entity kind; expected one of ${Object.keys(STORED_ENTITY_KINDS).join(", ")}`,
    );
  }
  return kind as Exclude<CatalogEntityKind, "project">;
}

function requireDocumentKind(
  kind: unknown,
  code: CatalogErrorCode = "catalog.invalid-entity",
): CatalogDocumentKind {
  if (typeof kind !== "string" || !Object.hasOwn(DOCUMENT_KINDS, kind)) {
    throw new CatalogError(
      code,
      `"${String(kind)}" is not a document kind; expected one of ${Object.keys(DOCUMENT_KINDS).join(", ")}`,
    );
  }
  return kind as CatalogDocumentKind;
}

function requireLifecycle(lifecycle: unknown, code: CatalogErrorCode = "catalog.invalid-entity"): CatalogLifecycle {
  if (typeof lifecycle !== "string" || !Object.hasOwn(LIFECYCLES, lifecycle)) {
    throw new CatalogError(
      code,
      `"${String(lifecycle)}" is not a catalog lifecycle; expected one of ${Object.keys(LIFECYCLES).join(", ")}`,
    );
  }
  return lifecycle as CatalogLifecycle;
}

function requireNonblank(label: string, value: unknown, code: CatalogErrorCode = "catalog.invalid-entity"): string {
  if (typeof value !== "string" || value.trim() === "") throw new CatalogError(code, `${label} must be nonblank`);
  return value.trim();
}

/**
 * Identity is a name, not a path: it keeps the harness's existing safe
 * path-component convention so a catalog id can never be interpolated into a
 * location by a later consumer. Kind-scoped uniqueness is unchanged.
 */
function requireCatalogId(label: string, value: unknown): string {
  const id = requireNonblank(label, value);
  try {
    assertSafePathComponent(id, label);
  } catch (error) {
    throw invalid(`${label} ${JSON.stringify(id)} is not a safe catalog id (${(error as Error).message})`);
  }
  return id;
}

function requireKey(label: string, key: CatalogKey | undefined): CatalogKey {
  if (!key || typeof key !== "object") throw invalid(`${label} must be a {kind, id} catalog key`);
  return { kind: requireEntityKind(key.kind), id: requireCatalogId(`${label}.id`, key.id) };
}

function normalizeDescription(description: unknown): string | null {
  if (description === undefined || description === null) return null;
  if (typeof description !== "string") throw invalid("description must be a string or null");
  const trimmed = description.trim();
  return trimmed === "" ? null : trimmed;
}

function normalizeSourceHash(sourceHash: unknown): string | null {
  if (sourceHash === undefined || sourceHash === null) return null;
  if (typeof sourceHash !== "string" || sourceHash.trim() === "") {
    throw invalid("sourceHash must be a nonblank string or null");
  }
  return sourceHash.trim();
}

/** The stored shape of a registration input, after every refusal. */
type EntityRecord = {
  kind: Exclude<CatalogEntityKind, "project">;
  id: string;
  title: string;
  description: string | null;
  rootKind: CatalogRootKind;
  relativePath: string;
  documentKind: CatalogDocumentKind | null;
  lifecycle: CatalogLifecycle;
  sourceHash: string | null;
};

/**
 * `document_kind` classifies a document row only (§2): required for
 * `kind=document` (identity includes its kind, §1) and refused on every
 * other entity kind.
 */
function normalizeDocumentKind(kind: CatalogEntityKind, documentKind: unknown): CatalogDocumentKind | null {
  if (kind === "document") {
    if (documentKind === undefined || documentKind === null) {
      throw invalid("a document entity requires documentKind (spec|knowledge|guide|compass|plan|review|other)");
    }
    return requireDocumentKind(documentKind);
  }
  if (documentKind !== undefined && documentKind !== null) {
    throw invalid(`documentKind is only valid on a document entity, not on a ${kind} entity`);
  }
  return null;
}

function normalizeEntityInput(context: StoreContext, input: CatalogEntityInput): EntityRecord {
  if (!input || typeof input !== "object") throw invalid("a catalog registration input is required");
  const kind = requireStoredEntityKind(input.kind);
  const id = requireCatalogId("id", input.id);
  const title = requireNonblank("title", input.title);
  const rootKind = input.rootKind;
  if (typeof rootKind !== "string" || !Object.hasOwn(ROOT_KINDS, rootKind)) {
    throw new CatalogError(
      "catalog.path-refused",
      `"${String(rootKind)}" is not a configured catalog root kind; expected one of ${Object.keys(ROOT_KINDS).join(", ")}`,
    );
  }
  const relativePath = normalizeCatalogRelativePath(input.relativePath);
  assertPathContained(catalogRootDir(context, rootKind as CatalogRootKind), relativePath);
  return {
    kind,
    id,
    title,
    description: normalizeDescription(input.description),
    rootKind: rootKind as CatalogRootKind,
    relativePath,
    documentKind: normalizeDocumentKind(kind, input.documentKind),
    lifecycle: input.lifecycle === undefined ? "active" : requireLifecycle(input.lifecycle),
    sourceHash: normalizeSourceHash(input.sourceHash),
  };
}

/** The patch as written, before the target row supplies its effective values. */
type EntityPatchRecord = {
  title?: string;
  description?: string | null;
  rootKind?: CatalogRootKind;
  relativePath?: string;
  documentKind?: CatalogDocumentKind | null;
  lifecycle?: CatalogLifecycle;
  sourceHash?: string | null;
};

function normalizePatch(input: CatalogEntityPatch | undefined): EntityPatchRecord {
  if (!input || typeof input !== "object") throw invalid("an update patch is required");
  const patch: EntityPatchRecord = {};
  if (input.title !== undefined) patch.title = requireNonblank("title", input.title);
  if (input.description !== undefined) patch.description = normalizeDescription(input.description);
  if (input.rootKind !== undefined) {
    if (typeof input.rootKind !== "string" || !Object.hasOwn(ROOT_KINDS, input.rootKind)) {
      throw new CatalogError(
        "catalog.path-refused",
        `"${String(input.rootKind)}" is not a configured catalog root kind; expected one of ${Object.keys(ROOT_KINDS).join(", ")}`,
      );
    }
    patch.rootKind = input.rootKind as CatalogRootKind;
  }
  if (input.relativePath !== undefined) patch.relativePath = normalizeCatalogRelativePath(input.relativePath);
  if (input.documentKind !== undefined) {
    patch.documentKind = input.documentKind === null ? null : requireDocumentKind(input.documentKind);
  }
  if (input.lifecycle !== undefined) patch.lifecycle = requireLifecycle(input.lifecycle);
  if (input.sourceHash !== undefined) patch.sourceHash = normalizeSourceHash(input.sourceHash);
  if (Object.keys(patch).length === 0) throw invalid("the update patch changes nothing");
  return patch;
}

function requireOperation(operation: CatalogOperation | undefined): { operationId: string; actor: string } {
  if (!operation || typeof operation !== "object") {
    throw new CatalogError("store.operation-conflict", "a catalog mutation requires an operationId and an actor");
  }
  return { operationId: requireNonblank("operationId", operation.operationId), actor: requireNonblank("actor", operation.actor) };
}

function requireExpectedRevision(expectedRevision: unknown): number {
  if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
    throw new CatalogError(
      "catalog.revision-conflict",
      "expectedRevision is mandatory for a catalog update and must be the revision read from the catalog",
    );
  }
  return expectedRevision;
}

/**
 * Allowed relation pairs (§2). A pair outside this table is refused before
 * the schema check ever sees it, so the refusal names the pair.
 */
function assertAllowedLink(from: CatalogKey, relation: CatalogRelation, to: CatalogKey): void {
  if (!Object.hasOwn(RELATIONS, relation)) {
    throw new CatalogError(
      "catalog.link-refused",
      `"${String(relation)}" is not a catalog relation; expected one of ${Object.keys(RELATIONS).join(", ")}`,
    );
  }
  if (from.kind === to.kind && from.id === to.id) {
    throw new CatalogError("catalog.link-refused", `a ${from.kind} cannot carry ${relation} to itself`);
  }
  const allowed =
    relation === "belongs-to"
      ? (to.kind === "project" && (from.kind === "plan" || from.kind === "iteration" || from.kind === "document")) ||
        (from.kind === "plan" && to.kind === "iteration")
      : relation === "documents"
        ? to.kind === "document" && (from.kind === "iteration" || from.kind === "project" || from.kind === "plan")
        : relation === "supersedes"
          ? from.kind === to.kind
          : // spec-ref | knowledge-ref | derived-from
            to.kind === "document" && (from.kind === "plan" || from.kind === "iteration" || from.kind === "document");
  if (!allowed) {
    throw new CatalogError(
      "catalog.link-refused",
      `${from.kind} --${relation}--> ${to.kind} is not an allowed catalog relation pair`,
    );
  }
}

function normalizeOrdinal(ordinal: unknown): number | null {
  if (ordinal === undefined || ordinal === null) return null;
  if (typeof ordinal !== "number" || !Number.isInteger(ordinal) || ordinal < 0) {
    throw invalid("ordinal must be a nonnegative integer or null");
  }
  return ordinal;
}

// ---------------------------------------------------------------------------
// Row mapping and reads
// ---------------------------------------------------------------------------

const ENTITY_COLUMNS =
  "kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at, source_hash";

type EntityRow = {
  kind: CatalogEntityKind;
  id: string;
  title: string;
  description: string | null;
  root_kind: CatalogRootKind;
  relative_path: string;
  document_kind: CatalogDocumentKind | null;
  lifecycle: CatalogLifecycle;
  revision: number;
  registered_at: string;
  updated_at: string;
  source_hash: string | null;
};

function toCatalogEntity(row: EntityRow, roots: Record<CatalogRootKind, string>): CatalogEntity {
  const absolutePath = join(roots[row.root_kind], row.relative_path);
  return {
    kind: row.kind,
    id: row.id,
    title: row.title,
    description: row.description,
    rootKind: row.root_kind,
    relativePath: row.relative_path,
    documentKind: row.document_kind,
    lifecycle: row.lifecycle,
    revision: row.revision,
    registeredAt: row.registered_at,
    updatedAt: row.updated_at,
    sourceHash: row.source_hash,
    absolutePath,
    present: existsSync(absolutePath),
  };
}

function readEntity(db: StoreDb, kind: Exclude<CatalogEntityKind, "project">, id: string): EntityRow | undefined {
  return db.prepare(`select ${ENTITY_COLUMNS} from catalog_entities where kind = ? and id = ?`).get(kind, id) as
    | EntityRow
    | undefined;
}

function findEntityByLocation(
  db: StoreDb,
  kind: Exclude<CatalogEntityKind, "project">,
  rootKind: CatalogRootKind,
  relativePath: string,
): EntityRow | undefined {
  return db
    .prepare(`select ${ENTITY_COLUMNS} from catalog_entities where kind = ? and root_kind = ? and relative_path = ?`)
    .get(kind, rootKind, relativePath) as EntityRow | undefined;
}

type LinkRow = {
  from_kind: CatalogEntityKind;
  from_id: string;
  relation: CatalogRelation;
  to_kind: CatalogEntityKind;
  to_id: string;
  ordinal: number | null;
};

const LINK_COLUMNS = "from_kind, from_id, relation, to_kind, to_id, ordinal";

const LINK_ORDER = "order by from_kind asc, from_id asc, relation asc, to_kind asc, to_id asc";

/** Every link incident to any of `keys`, either endpoint, deterministic order. */
function incidentLinks(db: StoreDb, keys: readonly CatalogKey[]): CatalogLink[] {
  if (keys.length === 0) return [];
  const tuples = keys.map(() => "(?, ?)").join(", ");
  const params = keys.flatMap((key) => [key.kind, key.id]);
  const rows = db
    .prepare(
      `select ${LINK_COLUMNS} from catalog_links ` +
        `where (from_kind, from_id) in (values ${tuples}) or (to_kind, to_id) in (values ${tuples}) ${LINK_ORDER}`,
    )
    .all(...params, ...params) as LinkRow[];
  return rows.map((row) => ({
    fromKind: row.from_kind,
    fromId: row.from_id,
    relation: row.relation,
    toKind: row.to_kind,
    toId: row.to_id,
    ordinal: row.ordinal,
  }));
}

/** §2 the store's revisions as one read: the issue/catalog shared counter, the catalog's own counter and the authority state. */
export type CatalogStoreVersions = { storeRevision: number; catalogRevision: number; authorityState: string };

/**
 * The same versions, read through a handle the caller ALREADY owns. The catalog
 * lives in `store.db`, so the registration's one execution transaction and the
 * public catalog verbs read the same `store_meta` row instead of opening a
 * second connection — one reader for every caller.
 */
export function readCatalogStoreVersionsOn(db: StoreDb): CatalogStoreVersions {
  const row = db
    .prepare("select authority_state, revision, catalog_revision from store_meta where id = 1")
    .get() as { authority_state?: unknown; revision?: unknown; catalog_revision?: unknown } | undefined;
  if (typeof row?.authority_state !== "string" || typeof row.revision !== "number" || typeof row.catalog_revision !== "number") {
    throw new CatalogError("store.not-active", "store_meta is missing; the catalog requires the execution store. Run mstar store init (fresh scope) or mstar store upgrade --operator <name>, then retry.");
  }
  return { storeRevision: row.revision, catalogRevision: row.catalog_revision, authorityState: row.authority_state };
}

function assertCatalogActive(db: StoreDb): void {
  const versions = readCatalogStoreVersionsOn(db);
  if (versions.authorityState !== "active") {
    throw new CatalogError(
      "store.not-active",
      `The catalog store is ${versions.authorityState}; the catalog requires an active store (\u00a72 issues contract: a staged store is read-only to ordinary domain verbs). Run mstar store upgrade --operator <name> (one-command minimal activation) or mstar store activate --manifest <migration.json> --attestation <file.json>, then retry.`,
    );
  }
}

/**
 * Only a published catalog mutation advances the catalog revision (§2). The
 * shared `store_meta.revision` is deliberately untouched: a document registration
 * must not invalidate a coordinator's `--expect` token (O8-B).
 */
function bumpCatalogRevisions(db: StoreDb): CatalogStoreVersions {
  db.prepare("update store_meta set catalog_revision = catalog_revision + 1 where id = 1").run();
  return readCatalogStoreVersionsOn(db);
}

type CatalogDelta = { mutation: string; action: string; key: CatalogKey | { from: CatalogKey; relation: string; to: CatalogKey } };

function commitOperation(
  db: StoreDb,
  operation: { operationId: string },
  hash: string,
  receipt: CatalogReceipt,
  before: CatalogStoreVersions,
  after: CatalogStoreVersions,
  delta: CatalogDelta,
): CatalogReceipt {
  const at = nowRfc3339();
  db.prepare(
    "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, after_versions_json, result_json, created_at, updated_at) " +
      "values (?, ?, 'committed', ?, ?, ?, ?, ?, ?)",
  ).run(
    operation.operationId,
    hash,
    JSON.stringify(delta),
    JSON.stringify({ storeRevision: before.storeRevision, catalogRevision: before.catalogRevision }),
    JSON.stringify({ storeRevision: after.storeRevision, catalogRevision: after.catalogRevision }),
    JSON.stringify(receipt),
    at,
    at,
  );
  return receipt;
}

function lookupOperation(
  db: StoreDb,
  operationId: string,
): { request_hash: string; result_json: string | null; after_versions_json: string } | undefined {
  return db
    .prepare("select request_hash, result_json, after_versions_json from catalog_operations where operation_id = ?")
    .get(operationId) as
    | { request_hash: string; result_json: string | null; after_versions_json: string }
    | undefined;
}

function journalObject(label: string, raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CatalogError(
      "store.corrupt",
      `catalog_operations.${label} is not valid JSON; the journal row cannot be replayed. Nothing was changed.`,
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CatalogError(
      "store.corrupt",
      `catalog_operations.${label} is not a JSON object; the journal row cannot be replayed. Nothing was changed.`,
    );
  }
  return parsed as Record<string, unknown>;
}

/**
 * Duplicate operation + identical request returns the receipt that operation
 * actually committed at. A row relocated from a 5.0.1 lane still carries the
 * retired `result_json.storeRevision`; the catalog revision comes from the row's
 * own `after_versions_json`, never from that collaboration counter.
 */
function replayOperation(
  existing: { request_hash: string; result_json: string | null; after_versions_json: string },
  hash: string,
): CatalogReceipt {
  if (existing.request_hash !== hash || existing.result_json === null) {
    throw new CatalogError(
      "store.operation-conflict",
      "The same operationId was reused with a different request; the original catalog receipt is retained.",
    );
  }
  const result = journalObject("result_json", existing.result_json);
  const after = journalObject("after_versions_json", existing.after_versions_json);
  if (typeof after.catalogRevision !== "number") {
    throw new CatalogError(
      "store.corrupt",
      "catalog_operations.after_versions_json carries no numeric catalogRevision; the journal row cannot be replayed. Nothing was changed.",
    );
  }
  if (typeof result.kind !== "string" || typeof result.id !== "string" || typeof result.revision !== "number") {
    throw new CatalogError(
      "store.corrupt",
      "catalog_operations.result_json does not name the committed row's kind, id and revision; the journal row cannot be replayed. Nothing was changed.",
    );
  }
  return {
    kind: result.kind as CatalogEntityKind,
    id: result.id,
    revision: result.revision,
    catalogRevision: after.catalogRevision,
  };
}

function receiptOf(row: EntityRow, catalogRevision: number): CatalogReceipt {
  return { kind: row.kind, id: row.id, revision: row.revision, catalogRevision };
}

/**
 * The public catalog verbs are execution-domain writes: they open `store.db`'s
 * one transaction. The import is dynamic because `coordination.ts`, on
 * `execution-store.ts`'s static graph, imports `CatalogError` from here — a static
 * import would close that cycle.
 */
async function withCatalogWrite<T>(context: StoreContext, fn: (db: StoreDb) => T): Promise<T> {
  const { withExecutionTransaction } = await import("./execution-store.js");
  return withExecutionTransaction(context, (tx) => fn(tx.db));
}

// ---------------------------------------------------------------------------
// Mutations (contract §2)
// ---------------------------------------------------------------------------

/**
 * Create a catalog row, or attach to the one that already owns the canonical
 * location. The composite `(kind, id)` is the identity: re-registering the
 * same identity at the same location is an idempotent no-op, an existing
 * identity at a different location is refused (never relocated behind the
 * caller's back), and a *different* id at an already-registered location
 * attaches to that row instead of minting a duplicate (`(kind, root_kind,
 * relative_path)` is unique). The operation is journalled in every branch,
 * so a replay returns the original receipt.
 */
export async function registerCatalogEntity(
  context: StoreContext,
  input: CatalogEntityInput,
  operation: CatalogOperation,
): Promise<CatalogReceipt> {
  return withCatalogWrite(context, (db) => registerCatalogEntityOn(db, context, input, operation));
}

/**
 * One register mutation's facts: the receipt the caller returns, the versions
 * it started and ended at, and the journal delta an explicit verb records.
 */
type CatalogMutation = Readonly<{
  receipt: CatalogReceipt;
  before: CatalogStoreVersions;
  after: CatalogStoreVersions;
  delta: CatalogDelta;
}>;

/**
 * The create/attach rule itself: the identity/location/uniqueness checks and
 * the row write, without the journal. The explicit verb records a journal row
 * around it; the registration transaction applies it as a transaction-local
 * mutation and records nothing but its own execution receipt.
 */
function registerEntityMutation(db: StoreDb, record: ReturnType<typeof normalizeEntityInput>): CatalogMutation {
  const before = readCatalogStoreVersionsOn(db);
  const existing = readEntity(db, record.kind, record.id);
  if (existing) {
    if (existing.root_kind !== record.rootKind || existing.relative_path !== record.relativePath) {
      throw new CatalogError(
        "catalog.duplicate",
        `${record.kind} ${record.id} is already registered at ${existing.root_kind}/${existing.relative_path}; ` +
          `existing IDs are preserved -- updateCatalogEntity is the only verb that relocates one. Discover the current revision with mstar catalog show <kind> <id>, then relocate it with mstar catalog update <kind> <id> --path <new> [--root-kind <k>] --expect <revision> --operation-id <id> --actor <role>.`,
      );
    }
    return {
      receipt: receiptOf(existing, before.catalogRevision),
      before,
      after: before,
      delta: { mutation: "registerCatalogEntity", action: "noop-identical", key: { kind: record.kind, id: record.id } },
    };
  }

  const located = findEntityByLocation(db, record.kind, record.rootKind, record.relativePath);
  if (located) {
    return {
      receipt: receiptOf(located, before.catalogRevision),
      before,
      after: before,
      delta: { mutation: "registerCatalogEntity", action: "attach-existing-location", key: { kind: located.kind, id: located.id } },
    };
  }

  const at = nowRfc3339();
  db.prepare(
    "insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at, source_hash) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
  ).run(
    record.kind,
    record.id,
    record.title,
    record.description,
    record.rootKind,
    record.relativePath,
    record.documentKind,
    record.lifecycle,
    at,
    at,
    record.sourceHash,
  );
  const after = bumpCatalogRevisions(db);
  return {
    receipt: { kind: record.kind, id: record.id, revision: 1, catalogRevision: after.catalogRevision },
    before,
    after,
    delta: { mutation: "registerCatalogEntity", action: "created", key: { kind: record.kind, id: record.id } },
  };
}

/**
 * §2 the same create/attach rule on a handle the caller ALREADY owns, recorded
 * as one committed journal row (the explicit `catalog register` verb). A
 * replay returns the original receipt.
 */
export function registerCatalogEntityOn(
  db: StoreDb,
  context: StoreContext,
  input: CatalogEntityInput,
  operation: CatalogOperation,
): CatalogReceipt {
  assertCatalogActive(db);
  const op = requireOperation(operation);
  const record = normalizeEntityInput(context, input);
  const hash = requestHash("registerCatalogEntity", { record, ...op });
  const existingOp = lookupOperation(db, op.operationId);
  if (existingOp) return replayOperation(existingOp, hash);
  const mutation = registerEntityMutation(db, record);
  return commitOperation(db, op, hash, mutation.receipt, mutation.before, mutation.after, mutation.delta);
}

/**
 * The registration's transaction-local register: same checks and write, no
 * journal row and no operation id of its own — the execution receipt is the
 * only replay address.
 */
export function registerCatalogEntityWithoutJournal(
  db: StoreDb,
  context: StoreContext,
  input: CatalogEntityInput,
): CatalogReceipt {
  assertCatalogActive(db);
  return registerEntityMutation(db, normalizeEntityInput(context, input)).receipt;
}

/**
 * Change catalog-only metadata/lifecycle. `expectedRevision` must be the
 * revision the caller read: a stale or absent expectation refuses
 * `catalog.revision-conflict` and the transaction rolls back with nothing
 * changed. A relocation is revalidated against the containing root and the
 * location uniqueness rule.
 */
export async function updateCatalogEntity(
  context: StoreContext,
  key: CatalogKey,
  patch: CatalogEntityPatch,
  expectedRevision: number,
  operation: CatalogOperation,
): Promise<CatalogReceipt> {
  const op = requireOperation(operation);
  const target = requireKey("key", key);
  const storedKind = requireStoredEntityKind(target.kind);
  const expected = requireExpectedRevision(expectedRevision);
  const record = normalizePatch(patch);
  const hash = requestHash("updateCatalogEntity", { target, record, expected, ...op });

  return withCatalogWrite(context, (db) => {
    assertCatalogActive(db);
    const before = readCatalogStoreVersionsOn(db);
    const existingOp = lookupOperation(db, op.operationId);
    if (existingOp) return replayOperation(existingOp, hash);

    const row = readEntity(db, storedKind, target.id);
    if (!row) throw new CatalogError("catalog.not-found", `${target.kind} ${target.id} is not registered`);
    if (row.revision !== expected) {
      throw new CatalogError(
        "catalog.revision-conflict",
        `${target.kind} ${target.id} is at revision ${row.revision}, not the expected ${expected}; nothing was changed.`,
      );
    }

    const rootKind = record.rootKind ?? row.root_kind;
    const relativePath = record.relativePath ?? row.relative_path;
    if (record.rootKind !== undefined || record.relativePath !== undefined) {
      assertPathContained(catalogRootDir(context, rootKind), relativePath);
      const collision = findEntityByLocation(db, storedKind, rootKind, relativePath);
      if (collision && collision.id !== target.id) {
        throw new CatalogError(
          "catalog.duplicate",
          `${collision.kind} ${collision.id} already owns ${rootKind}/${relativePath}; relocation refused.`,
        );
      }
    }
    const documentKind =
      record.documentKind !== undefined
        ? normalizeDocumentKind(target.kind, record.documentKind)
        : row.document_kind;

    const at = nowRfc3339();
    const revision = row.revision + 1;
    db.prepare(
      "update catalog_entities set title = ?, description = ?, root_kind = ?, relative_path = ?, document_kind = ?, lifecycle = ?, source_hash = ?, revision = ?, updated_at = ? " +
        "where kind = ? and id = ?",
    ).run(
      record.title ?? row.title,
      record.description !== undefined ? record.description : row.description,
      rootKind,
      relativePath,
      documentKind,
      record.lifecycle ?? row.lifecycle,
      record.sourceHash !== undefined ? record.sourceHash : row.source_hash,
      revision,
      at,
      target.kind,
      target.id,
    );
    const after = bumpCatalogRevisions(db);
    return commitOperation(
      db,
      op,
      hash,
      { kind: target.kind, id: target.id, revision, catalogRevision: after.catalogRevision },
      before,
      after,
      { mutation: "updateCatalogEntity", action: "updated", key: { kind: target.kind, id: target.id } },
    );
  });
}

/**
 * Record a relation between two registered entities. Both endpoints must
 * exist and the pair must be in the allowed table (§2), so an unknown kind,
 * a dangling target or an ill-typed relation is refused rather than stored;
 * the schema's composite FKs and pair check back the same rules. Replaying
 * an existing link is idempotent; supplying a different `ordinal` updates it.
 * `operation.expectedRevision` is enforced against the `from` entity when
 * supplied.
 */
export async function linkCatalogEntities(
  context: StoreContext,
  link: CatalogLinkInput,
  operation: CatalogOperation,
): Promise<CatalogReceipt> {
  if (!link || typeof link !== "object") throw invalid("a catalog link is required");
  const from = requireKey("link.from", link.from);
  const to = requireKey("link.to", link.to);
  assertAllowedLink(from, link.relation, to);
  // note: Project identity is collaboration authority; this is the ONE catalog verb that opens the lane, read-only,
  // and only when an endpoint is a project. Non-project links never open it.
  for (const endpoint of [from, to]) {
    if (endpoint.kind !== "project") continue;
    const { projectExists } = await import("./project.js");
    if (!(await projectExists(context, endpoint.id))) {
      throw new CatalogError(
        "catalog.link-refused",
        `Project ${endpoint.id} is not registered in the collaboration projects authority; register it with \`mstar project register\` or correct the endpoint. Nothing was written.`,
      );
    }
  }
  return withCatalogWrite(context, (db) => linkCatalogEntitiesOn(db, context, link, operation));
}

/** The validated operands of one link, before any row is read. */
function normalizeLinkInput(link: CatalogLinkInput): { from: CatalogKey; to: CatalogKey; ordinal: number | null } {
  if (!link || typeof link !== "object") throw invalid("a catalog link is required");
  const from = requireKey("link.from", link.from);
  const to = requireKey("link.to", link.to);
  assertAllowedLink(from, link.relation, to);
  return { from, to, ordinal: normalizeOrdinal(link.ordinal) };
}

/**
 * The relation mutation itself: endpoint existence, the optional `from`
 * revision expectation and the link/ordinal write, without the journal.
 */
function linkEntitiesMutation(
  db: StoreDb,
  link: CatalogLinkInput,
  normalized: ReturnType<typeof normalizeLinkInput>,
  expectedRevision: number | undefined,
): CatalogMutation {
  const { from, to, ordinal } = normalized;
  const before = readCatalogStoreVersionsOn(db);
  const fromRow = from.kind === "project" ? undefined : readEntity(db, from.kind, from.id);
  if (from.kind !== "project" && !fromRow) throw new CatalogError("catalog.link-refused", `${from.kind} ${from.id} is not registered`);
  if (to.kind !== "project" && !readEntity(db, to.kind, to.id)) {
    throw new CatalogError(
      "catalog.link-refused",
      `${to.kind} ${to.id} is not registered; a catalog relation may not dangle (\u00a72).`,
    );
  }
  // note: A project endpoint was proven by `projectExists` before this transaction; its revision is collaboration
  // authority, so it has no execution revision to compare here.
  if (expectedRevision !== undefined && fromRow !== undefined) {
    const expected = requireExpectedRevision(expectedRevision);
    if (fromRow.revision !== expected) {
      throw new CatalogError(
        "catalog.revision-conflict",
        `${from.kind} ${from.id} is at revision ${fromRow.revision}, not the expected ${expected}; nothing was changed.`,
      );
    }
  }

  const existingLink = db
    .prepare(`select ${LINK_COLUMNS} from catalog_links where from_kind = ? and from_id = ? and relation = ? and to_kind = ? and to_id = ?`)
    .get(from.kind, from.id, link.relation, to.kind, to.id) as LinkRow | undefined;
  const delta: CatalogDelta = {
    mutation: "linkCatalogEntities",
    action: "linked",
    key: { from, relation: link.relation, to },
  };

  if (existingLink && existingLink.ordinal === ordinal) {
    return {
      receipt:
        fromRow === undefined
          ? { kind: "project", id: from.id, revision: 0, catalogRevision: before.catalogRevision }
          : receiptOf(fromRow, before.catalogRevision),
      before,
      after: before,
      delta: { ...delta, action: "noop-identical" },
    };
  }

  const at = nowRfc3339();
  if (existingLink) {
    db.prepare(
      "update catalog_links set ordinal = ? where from_kind = ? and from_id = ? and relation = ? and to_kind = ? and to_id = ?",
    ).run(ordinal, from.kind, from.id, link.relation, to.kind, to.id);
  } else {
    db.prepare(
      "insert into catalog_links(from_kind, from_id, relation, to_kind, to_id, ordinal) values (?, ?, ?, ?, ?, ?)",
    ).run(from.kind, from.id, link.relation, to.kind, to.id, ordinal);
  }
  const revision = fromRow === undefined ? 0 : fromRow.revision + 1;
  if (fromRow !== undefined) {
    db.prepare("update catalog_entities set revision = ?, updated_at = ? where kind = ? and id = ?").run(
      revision,
      at,
      from.kind,
      from.id,
    );
  }
  const after = bumpCatalogRevisions(db);
  return {
    receipt: { kind: from.kind, id: from.id, revision, catalogRevision: after.catalogRevision },
    before,
    after,
    delta: existingLink ? { ...delta, action: "ordinal-updated" } : delta,
  };
}

/**
 * §2 the same relation rule on a handle the caller ALREADY owns, recorded as one
 * committed journal row (the explicit `catalog link` verb).
 */
export function linkCatalogEntitiesOn(
  db: StoreDb,
  context: StoreContext,
  link: CatalogLinkInput,
  operation: CatalogOperation,
): CatalogReceipt {
  assertCatalogActive(db);
  const op = requireOperation(operation);
  const normalized = normalizeLinkInput(link);
  // The key order is the pre-cutover order and part of the persisted fingerprint:
  // an unchanged retry of a receipt written before this release must replay.
  const hash = requestHash("linkCatalogEntities", {
    from: normalized.from,
    relation: link.relation,
    to: normalized.to,
    ordinal: normalized.ordinal,
    operationId: op.operationId,
    actor: op.actor,
    expectedRevision: operation.expectedRevision,
  });
  const existingOp = lookupOperation(db, op.operationId);
  if (existingOp) return replayOperation(existingOp, hash);
  const mutation = linkEntitiesMutation(db, link, normalized, operation.expectedRevision);
  return commitOperation(db, op, hash, mutation.receipt, mutation.before, mutation.after, mutation.delta);
}

/**
 * The registration's transaction-local link: same checks and write, no journal
 * row and no operation id of its own — the execution receipt is the only replay
 * address.
 */
export function linkCatalogEntitiesWithoutJournal(
  db: StoreDb,
  context: StoreContext,
  link: CatalogLinkInput,
): CatalogReceipt {
  assertCatalogActive(db);
  return linkEntitiesMutation(db, link, normalizeLinkInput(link), undefined).receipt;
}

// ---------------------------------------------------------------------------
// Queries (contract §2, §6 ordering)
// ---------------------------------------------------------------------------

function bindCatalogFilter(filter: CatalogFilter | undefined): { where: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter?.kind !== undefined) {
    clauses.push("catalog_entities.kind = ?");
    params.push(requireStoredEntityKind(filter.kind, "catalog.invalid-filter"));
  }
  if (filter?.documentKind !== undefined) {
    clauses.push("catalog_entities.document_kind = ?");
    params.push(requireDocumentKind(filter.documentKind, "catalog.invalid-filter"));
  }
  if (filter?.lifecycle !== undefined) {
    clauses.push("catalog_entities.lifecycle = ?");
    params.push(requireLifecycle(filter.lifecycle, "catalog.invalid-filter"));
  }
  // Membership is the catalog's own `belongs-to` relation — never a
  // directory scan, and never a filename convention.
  if (filter?.projectId !== undefined) {
    clauses.push(
      "exists (select 1 from catalog_links l where l.relation = 'belongs-to' and l.to_kind = 'project' and l.to_id = ? " +
        "and l.from_kind = catalog_entities.kind and l.from_id = catalog_entities.id)",
    );
    params.push(requireNonblank("projectId", filter.projectId, "catalog.invalid-filter"));
  }
  if (filter?.iterationId !== undefined) {
    clauses.push(
      "exists (select 1 from catalog_links l where l.relation = 'belongs-to' and l.to_kind = 'iteration' and l.to_id = ? " +
        "and l.from_kind = catalog_entities.kind and l.from_id = catalog_entities.id)",
    );
    params.push(requireNonblank("iterationId", filter.iterationId, "catalog.invalid-filter"));
  }
  return { where: clauses.length ? `where ${clauses.join(" and ")}` : "", params };
}

/**
 * List catalog rows with their incident links. `lifecycle` is unfiltered
 * unless asked (retention is explicit: archived/superseded rows stay
 * registered), ordering is the contract §6 deterministic kind/title/id.
 */
export async function listCatalog(
  context: StoreContext,
  filter: CatalogFilter = {},
): Promise<CatalogPage> {
  const limit = filter.limit ?? 50;
  const offset = filter.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) {
    throw new CatalogError("catalog.invalid-filter", "limit must be 1..200 and offset must be nonnegative");
  }
  const roots = catalogRoots(context);
  const handle = await openStore(context, "read");
  try {
    const db = handle.db;
    db.exec("begin");
    // note: A staged execution catalog is inspectable read-only (restore preview, between migrate-apply and
    // activate); only writes require the active authority.
    const versions = readCatalogStoreVersionsOn(db);
    if (filter.kind === "project") {
      // Project identity is collaboration authority: no execution catalog page projects it.
      db.exec("commit");
      return {
        items: [],
        links: [],
        total: 0,
        catalogRevision: versions.catalogRevision,
        authorityState: versions.authorityState as CatalogAuthorityState,
      };
    }
    const { where, params } = bindCatalogFilter(filter);
    const total = db.prepare(`select count(*) as n from catalog_entities ${where}`).get(...params) as { n: number };
    const rows = db
      .prepare(
        `select ${ENTITY_COLUMNS} from catalog_entities ${where} ` +
          `order by catalog_entities.kind asc, catalog_entities.title asc, catalog_entities.id asc limit ? offset ?`,
      )
      .all(...params, limit, offset) as EntityRow[];
    const links = incidentLinks(
      db,
      rows.map((row) => ({ kind: row.kind, id: row.id })),
    );
    db.exec("commit");
    return {
      items: rows.map((row) => toCatalogEntity(row, roots)),
      links,
      total: total.n,
      catalogRevision: versions.catalogRevision,
      authorityState: versions.authorityState as CatalogAuthorityState,
    };
  } catch (error) {
    try {
      handle.db.exec("rollback");
    } catch {
    }
    throw error;
  } finally {
    handle.close();
  }
}

/** One catalog row with every link incident to it. */
export async function getCatalog(
  context: StoreContext,
  key: CatalogKey,
): Promise<CatalogDetail> {
  const target = requireKey("key", key);
  const roots = catalogRoots(context);
  const handle = await openStore(context, "read");
  try {
    const db = handle.db;
    db.exec("begin");
    const versions = readCatalogStoreVersionsOn(db);
    if (target.kind === "project") {
      throw new CatalogError(
        "catalog.not-found",
        `Project ${target.id} is collaboration authority, not an execution catalog row; read its identity with \`mstar project show --project ${target.id}\`.`,
      );
    }
    const row = readEntity(db, target.kind, target.id);
    if (!row) throw new CatalogError("catalog.not-found", `${target.kind} ${target.id} is not registered`);
    const detail = {
      entity: toCatalogEntity(row, roots),
      links: incidentLinks(db, [target]),
      catalogRevision: versions.catalogRevision,
      authorityState: versions.authorityState as CatalogAuthorityState,
    };
    db.exec("commit");
    return detail;
  } catch (error) {
    try {
      handle.db.exec("rollback");
    } catch {
    }
    throw error;
  } finally {
    handle.close();
  }
}
