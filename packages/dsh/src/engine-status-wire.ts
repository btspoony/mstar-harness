/**
 * The ONE declaration of the panel's wire addresses, shared by both halves of
 * every channel: the host half composes the `/api` typert endpoint descriptors
 * from these literals, and the browser half calls the same addresses through
 * `connection.rpc.call(...)`.
 *
 * WHY a separate module: the two halves live in two bundle graphs (the host
 * runs from `dist/index.js`, the panel from the closure-factory
 * `dist/client.js`), and a rename on either side used to leave both suites
 * green while the panel silently degraded to `transport-error` — each half's
 * spec pinned only its own copy of the literals. Importing one module makes the
 * rename impossible to land half-done, and `engine-status-wire.spec.ts` pins the
 * descriptor the host registers against the address the client calls.
 *
 * CLIENT-SAFE BY CONSTRUCTION: no imports, no `node:` builtins, no side effects
 * — only string literals and types. The client bundle's purity gate rejects
 * non-inline-safe `@deepseek-ai/*` value imports; this module has nothing to
 * inline but the constants.
 *
 * see packages/dsh/tests/engine-status-wire.spec.ts
 * @module @mstar-harness/dsh/engine-status-wire
 */

/** The gateway channel every endpoint is served on (the host's shared `/api`). */
export const ENGINE_STATUS_CHANNEL = '/api'
/**
 * Wire namespace of the plugin's invocations — the `mstar` family. The
 * engine-status service's cordis key mirrors it (it is the wire namespace's
 * service), while `mstar/viewMount` is served from its own service key.
 */
export const MSTAR_ENGINE_STATUS_NAMESPACE = 'mstar'
/**
 * Wire method of the panel's workflow-selection control -> `/api/mstar/selectWorkflow`.
 * A session-scoped UI control (never a model workflow-execution tool): the host
 * commits the pick durably, and the next panel read rebuilds its selection from
 * the acknowledged binding.
 */
export const MSTAR_SELECT_WORKFLOW_METHOD = 'selectWorkflow'
/** The endpoint path the client calls for a workflow pick. */
export const SELECT_WORKFLOW_ENDPOINT = `${MSTAR_ENGINE_STATUS_NAMESPACE}/${MSTAR_SELECT_WORKFLOW_METHOD}`
/**
 * The contributing dsh package id — the `package` of the ONE host typert
 * contribution and the prefix of every invocation id it declares.
 */
export const MSTAR_CONTRIBUTING_PACKAGE = '@mstar-harness/dsh'
/**
 * Wire namespace of the sidebar's view-mount channel. It keeps the `mstar`
 * namespace (one plugin, one address family) while being served from its own
 * host service key.
 */
export const MSTAR_VIEW_MOUNT_NAMESPACE = 'mstar'
/** Wire method that starts or reuses the embedded workbench -> `/api/mstar/viewMount`. */
export const MSTAR_VIEW_MOUNT_METHOD = 'viewMount'
/** The endpoint path the sidebar shell calls to obtain the workbench URL. */
export const VIEW_MOUNT_ENDPOINT = `${MSTAR_VIEW_MOUNT_NAMESPACE}/${MSTAR_VIEW_MOUNT_METHOD}`
