/**
 * invariant: Store-authority route (issue-governance cutover G4b; plan QC fix wave FW-1)
 * — the dsh copy of the authority classification the omp `tool_call` gate
 * (`packages/omp/src/hooks/pre/mstar-gates.ts` Gate 1b) and the ZCode
 * PreToolUse write gate (`hooks/src/mstar-write-gate.ts`) implement. Residual
 * R4 documents the deliberate triplication of this route: the three host
 * entries are separate copies by design (this wave does NOT consolidate them
 * into one home) and MUST keep implementing the same classification
 * semantics.
 *
 * Refusals (UNCONDITIONAL — an authority invariant, not the document-validity
 * axis the hard/soft enforcement flag governs):
 * - `store.direct-write-refused` — a hand write of `{HARNESS_DIR}/store.db`
 *   (or its `-wal`/`-shm` sidecars) directly at a harness root: those bytes
 *   are owned by the runtime;
 * - `execution.direct-write-refused` — a write of a coordination document the
 *   EXECUTION authority retired as a persistence route (root `status.json`,
 *   `workflows/<id>/snapshot.json`) while that authority is ACTIVE (§4.3): the
 *   retired bytes must not become a second authority, valid JSON or not;
 * - `store.authority-unavailable` — a coordination-document write while the
 *   execution authority cannot be read at all (below-floor runtime / missing
 *   `node:sqlite` capability / corrupt / drifted / busy): fail-closed, never
 *   silently applied.
 *
 * Authority classification is decided on the path a write really LANDS on
 * (S-G4b-03, omp/ZCode parity): the caller's own path first, then its
 * canonical (symlink-resolved) form — an alias outside the harness tree
 * resolving to a harness-root `store.db` or a retired coordination document is
 * refused like the file itself. Only authority decisions are canonicalized;
 * the document lint keeps the caller's path.
 *
 * Authority-NAME matching is CASE-INSENSITIVE (plan QC fix wave FW-3, omp/
 * ZCode parity): on a case-insensitive volume (Darwin/APFS) a case-variant
 * basename (`Store.db`) lands on the same authority bytes and must not bypass
 * the store predicates `realpath` does not fold. The document lint keeps its
 * exact-case classification.
 *
 * Module boundary: no barrel and no gates-module cycle — the caller passes
 * its own direct classification (the status gate's `harnessDocKindOfTarget`
 * answer for the session's resolved harness root); this module only reaches
 * the engine's marker-probe classifier for an alias landing outside it.
 */
import { resolve } from 'node:path'
import {
  harnessDocKindOfTarget,
  isStoreAuthorityTarget,
  landedPathOf,
  SymlinkResolutionError,
} from '@mstar-harness/engine/workflow'
import { resolveExecutionReadRoute } from '@mstar-harness/engine/application'
import type { ValidationResult } from '@mstar-harness/engine/kernel'

/** Refusal codes (G4b), in the frozen store authority vocabulary. */
export const STORE_DIRECT_WRITE_CODE = 'store.direct-write-refused'
export const STORE_AUTHORITY_UNAVAILABLE_CODE = 'store.authority-unavailable'
/** §4.3/§5: a write to a coordination document the EXECUTION authority
 * retired as a persistence route (root `status.json`, `workflows/<id>/snapshot.json`)
 * while that authority is ACTIVE. */
export const EXECUTION_DIRECT_WRITE_CODE = 'execution.direct-write-refused'

/** Stable code + message of a thrown refusal (engine `StoreError` /
 * `StoreReadError` carry `code`; anything else is reported as itself). */
function refusalOf(error: unknown): { code: string; message: string } {
  const message = error instanceof Error ? error.message : String(error)
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : ''
  return { code: code === '' ? 'store.authority-unreadable' : code, message }
}

/**
 * The ACTIVE execution authority's effect on a coordination-document write.
 * An absent or non-active store is not an execution file route: these files
 * are not read as execution authority. The distinct inactive state only means
 * that this gate has no ACTIVE-authority veto to apply.
 */
type ExecutionWriteRoute =
  | { kind: 'active' }
  | { kind: 'unavailable'; code: string; message: string }

async function readExecutionWriteRoute(harnessDir: string): Promise<ExecutionWriteRoute> {
  try {
    const route = await resolveExecutionReadRoute({ harnessDir })
    return route === 'execution'
      ? { kind: 'active' }
      : { kind: 'unavailable', code: 'execution.not-active', message: 'the pre-activation file route is retired' }
  } catch (error) {
    return { kind: 'unavailable', ...refusalOf(error) }
  }
}

/** One refusal as the engine violation shape (the same
 * `[severity] code: message (fix: …)` dialect the engine validators emit). */
function authorityViolation(code: string, message: string): ValidationResult {
  return { ok: false, severity: 'high', code, message }
}

function storeDirectWriteRefusal(targetPath: string): ValidationResult {
  return authorityViolation(
    STORE_DIRECT_WRITE_CODE,
    `${targetPath} is the execution store database and is owned by the runtime — a direct ` +
      'hand write is refused (the schema and its WAL are managed in-process). Schema changes go through ' +
      '`mstar store init|upgrade|migrate`, workflow/plan state through the public `mstar` verbs',
  )
}

/** §4.3: root status and workflow snapshots are no longer a persistence route
 * once the execution authority is ACTIVE — persisting them would create a
 * second authority, so the write is refused even when its bytes are valid. */
function executionDirectWriteRefusal(targetPath: string): ValidationResult {
  return authorityViolation(
    EXECUTION_DIRECT_WRITE_CODE,
    `${targetPath} is retired as a persistence route while the control harness's execution authority is ACTIVE — ` +
      'the root status and the workflow snapshots live in the execution store ({HARNESS_DIR}/store.db, owned by ' +
      'the runtime). Nothing was written: use the execution DB route (the coordination verbs), not a file writer. ' +
      'This write is refused',
  )
}

function authorityUnavailableRefusal(
  route: { code: string; message: string },
  authority: string,
  write: string,
): ValidationResult {
  return authorityViolation(
    STORE_AUTHORITY_UNAVAILABLE_CODE,
    `${authority} could not be read ([${route.code}] ${route.message}) — the ${write} is refused ` +
      'rather than applied against an unreadable authority; no older-runtime or JSON fallback exists',
  )
}

/** Inputs for {@link storeAuthorityRefusals}. */
export interface StoreAuthorityInput {
  /** The session's resolved `{HARNESS_DIR}` (null when the resolver found none). */
  readonly resolvedHarnessDir: string | null
  /**
   * The caller's OWN direct classification of the target against the session's
   * resolved harness root (the status gate's `harnessDocKindOfTarget` answer).
   */
  readonly directKind: 'status' | 'snapshot' | null
  /** The raw target path of the write/edit intent. */
  readonly rawPath: string
}

/**
 * The store-authority refusals for ONE fs write/edit target, decided before
 * any document validation (FW-1). Returns the unconditional refusals — the
 * caller vetoes/refuses on any non-empty result in BOTH enforcement modes —
 * or `[]` when the target is not an authority path.
 *
 * TWO authority classes are decided here, in this order: the runtime-owned
 * store bytes and the EXECUTION authority's retired coordination documents
 * (root `status.json` / `workflows/<id>/snapshot.json`). In every class the
 * decision is made on the path the write really LANDS on (S-G4b-03) — §4.3:
 * "Maintain canonical target checks for old protected artifact paths even when
 * the new authority refuses writing them" — so a symlink alias of a retired
 * coordination document is refused like the document itself.
 *
 * A coordination document reached ONLY through a symlink alias (the landed
 * path differs from the caller's own and the direct classification missed) is
 * classified by the engine's marker probe on the landed path — omp/ZCode
 * parity.
 */
export async function storeAuthorityRefusals(input: StoreAuthorityInput): Promise<ValidationResult[]> {
  const resolved = resolve(input.rawPath)
  let landed: string
  try {
    landed = landedPathOf(resolved)
  } catch (error) {
    // A symlink cycle/overflow refuses fail-closed with the engine's code.
    if (error instanceof SymlinkResolutionError) return [authorityViolation(error.code, error.message)]
    throw error
  }
  const storeTarget = isStoreAuthorityTarget(resolved) ? resolved : isStoreAuthorityTarget(landed) ? landed : null
  if (storeTarget !== null) return [storeDirectWriteRefusal(storeTarget)]

  // §4.3/§5 the retired coordination documents. The classification covers the
  // caller's own path (the session root's `harnessDocKindOfTarget` answer) and
  // the landed path — and it covers BOTH harness roots: a status/snapshot
  // symlinked into ANOTHER harness's tree lands on THAT harness's document, so
  // EITHER root's verdict (ACTIVE or UNAVAILABLE) vetoes the write. A
  // single-root probe would let a pre-activation harness's alias bypass the
  // authority the bytes really belong to (an identical landed root costs no
  // second probe). The refusal is UNCONDITIONAL (an authority invariant, not
  // the hard/soft document axis) and an authority that exists and cannot be
  // read refuses fail-closed rather than falling through to the file route.
  const landedAlias = landed === resolved ? null : harnessDocKindOfTarget(landed)
  const directKind = input.directKind
  const executionDirs: string[] = []
  if ((directKind === 'status' || directKind === 'snapshot') && input.resolvedHarnessDir !== null) {
    executionDirs.push(input.resolvedHarnessDir)
  }
  if (landedAlias !== null && !executionDirs.includes(landedAlias.harnessDir)) {
    executionDirs.push(landedAlias.harnessDir)
  }
  for (const executionDir of executionDirs) {
    const executionRoute = await readExecutionWriteRoute(executionDir)
    if (executionRoute.kind === 'active') return [executionDirectWriteRefusal(resolved)]
    if (executionRoute.kind === 'unavailable') {
      return [authorityUnavailableRefusal(executionRoute, "the harness's execution authority", 'coordination-document write')]
    }
  }
  return []
}
