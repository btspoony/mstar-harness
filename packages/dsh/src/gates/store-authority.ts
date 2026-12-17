/**
 * invariant: Store-authority route (issue-governance cutover G4b; plan QC fix wave FW-1)
 * — the dsh host's entry into the shared `evaluateHostWriteGate`. The shared
 * gate owns the path classification, the store/execution authority refusals,
 * the document validation and the enforcement application; this module keeps
 * only the dsh caller's source-root-first authority order and the
 * `ValidationResult[]` refusal shape.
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
 * answer for the session's resolved harness root); the shared gate
 * re-classifies the path, while `directKind`/`resolvedHarnessDir` select the
 * dsh source-root-first authority order below.
 * see docs/specs/architecture/store-authority.md
 */
import {
  evaluateHostWriteGate,
  type ExecutionWriteRoute,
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
async function readExecutionWriteRoute(harnessDir: string): Promise<ExecutionWriteRoute> {
  try {
    await resolveExecutionReadRoute({ harnessDir })
    return { kind: 'active' }
  } catch (error) {
    return { kind: 'unavailable', ...refusalOf(error) }
  }
}

/** Inputs for {@link storeAuthorityRefusals}. */
export interface StoreAuthorityInput {
  /** The session's resolved `{HARNESS_DIR}` (null when the resolver found none). */
  readonly resolvedHarnessDir: string | null
  /**
   * The caller's OWN direct classification of the target against the session's
   * resolved harness root (the status gate's `harnessDocKindOfTarget` answer).
   * A non-null kind selects the source-root-first authority order: the session
   * root's verdict answers before any landed alias root.
   * see docs/specs/architecture/store-authority.md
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
 * TWO authority classes are decided by the shared gate, in this order: the
 * runtime-owned store bytes and the EXECUTION authority's retired coordination
 * documents (root `status.json` / `workflows/<id>/snapshot.json`). In every
 * class the decision is made on the path the write really LANDS on (S-G4b-03)
 * — §4.3: "Maintain canonical target checks for old protected artifact paths
 * even when the new authority refuses writing them" — so a symlink alias of a
 * retired coordination document is refused like the document itself.
 *
 * dsh keeps its source-root-first order: the caller's own resolved harness
 * root answers before the landed alias root, so a pre-activation source's
 * unreadable authority vetoes the write even when the bytes land on another
 * harness's ACTIVE document. The shared gate probes landed documents first,
 * so the route callback answers with the session root's verdict whenever the
 * caller classified the requested path itself.
 */
export async function storeAuthorityRefusals(input: StoreAuthorityInput): Promise<ValidationResult[]> {
  const sessionRoute = input.directKind !== null && input.resolvedHarnessDir !== null
    ? await readExecutionWriteRoute(input.resolvedHarnessDir)
    : null
  const decision = await evaluateHostWriteGate(
    { tool: 'write', targets: [{ path: input.rawPath }] },
    {
      resolveExecutionWriteRoute: async (harnessDir) => sessionRoute ?? readExecutionWriteRoute(harnessDir),
    },
  )
  return decision.blocked ? [...decision.violations] : []
}
