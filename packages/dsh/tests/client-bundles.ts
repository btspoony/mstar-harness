/**
 * Loader shim for the REAL dsh client packages' browser bundles in the bun
 * test runtime.
 *
 * The real `@deepseek-ai/dsh-client-ui-renderer/client` and
 * `@deepseek-ai/dsh-client-locale/client` subpath entries are
 * `window.__ModuleLoader__.load({ id, factory })` BROWSER bundles (the dsh
 * web loader module-table format) — they are not Node/bun ESM modules, so a
 * static named import fails to link. This helper installs a minimal
 * `window.__ModuleLoader__` that captures each bundle's factory, then
 * executes the factory with a `require` shim that resolves the bundle's
 * dependencies (the vendor cordis, the Node-ESM main entries of the
 * @deepseek-ai client packages, and npm react) — returning the SAME
 * module.exports the dsh web loader would produce.
 *
 * Specs import this helper INSTEAD of value-importing the `/client`
 * subpaths (type-only imports of the real packages stay untouched — the
 * plugin's panel types come from `lib/types/client/*`).
 */
import { createRequire } from 'node:module'

const nodeRequire = createRequire(import.meta.url)

type BundleRequire = ((id: string) => unknown) & { asset(reference: string): string }
type BundleFactory = (require: BundleRequire) => { exports: unknown }
interface BundleEntry {
  id: string
  chunk?: string
  deps?: readonly string[]
  factory: BundleFactory
}

const factories = new Map<string, BundleFactory>()
/**
 * Chunk-named factories (`<package id>#<chunk file>`) a main bundle requires
 * relatively; see docs/knowledge/tooling-decisions/dsh-peer-stub-dev-strategy.md.
 */
const chunkFactories = new Map<string, BundleFactory>()
const chunkExports = new Map<string, unknown>()

;(globalThis as unknown as Record<string, unknown>).window = globalThis
const windowObj = globalThis as unknown as { __ModuleLoader__: { load(entry: BundleEntry): void } }
windowObj.__ModuleLoader__ = {
  load(entry: BundleEntry) {
    if (entry.chunk === undefined) factories.set(entry.id, entry.factory)
    else chunkFactories.set(`${entry.id}#${entry.chunk.replace(/^\.\//, '')}`, entry.factory)
  },
}
// The real LocaleRuntime resolves the initial locale from the browser
// `navigator` (bun exposes a global navigator whose `language` is undefined,
// which `localeKey()` cannot read). Install an English browser face on top of
// bun's navigator: the panel specs select their active locale explicitly, and
// other suites' locale defaults stay English as in a bare bun process.
// See docs/knowledge/tooling-decisions/dsh-peer-stub-dev-strategy.md.
const navigatorBase = (globalThis as unknown as { navigator?: object }).navigator
const browserNavigator = Object.assign(Object.create(navigatorBase ?? null) as object, {
  language: 'en',
  languages: ['en'],
})
Object.defineProperty(globalThis, 'navigator', {
  value: browserNavigator,
  configurable: true,
  writable: true,
})
if ((globalThis as unknown as Record<string, unknown>).localStorage === undefined) {
  const store = new Map<string, string>()
  ;(globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value) },
    removeItem: (key: string) => { store.delete(key) },
    clear: () => { store.clear() },
    key: (index: number) => [...store.keys()][index] ?? null,
    get length() { return store.size },
  }
}
// The alpha.4 `ui-primitives` bundle reads `document.timeline` (animation
// clock) and attaches composition listeners at module init. The specs render
// static markup, so a minimal inert document is enough to execute the module.
// See docs/knowledge/tooling-decisions/dsh-peer-stub-dev-strategy.md.
if ((globalThis as unknown as Record<string, unknown>).document === undefined) {
  const noop = (): void => {}
  const element = (): Record<string, unknown> => ({
    style: {},
    dataset: {},
    setAttribute: noop,
    removeAttribute: noop,
    appendChild: noop,
    removeChild: noop,
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
  })
  ;(globalThis as unknown as Record<string, unknown>).document = {
    timeline: { currentTime: 0 },
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: element,
    body: element(),
    documentElement: element(),
    defaultView: globalThis,
  }
}

/**
 * Execute one captured browser bundle factory with the resolve shim. The
 * bundles declare their PACKAGE id (`@deepseek-ai/dsh-client-ui-renderer`,
 * `@deepseek-ai/dsh-client-locale`) — the same keys the dsh web loader's
 * module table uses — not the `/client` subpath.
 *
 * @param id - the captured bundle's package id.
 * @param overrides - optional module-table substitutions handed to the
 *   factory's `require` (a spec that must render a collapsed-state component
 *   expanded supplies its own `react`, so the REAL component tree is rendered
 *   under a controlled hook state instead of being re-implemented).
 * @returns the bundle's `module.exports`.
 */
export function clientExports(id: string, overrides?: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const factory = factories.get(id)
  if (factory === undefined) throw new Error(`no captured client bundle for ${id} (import the bundle through this module first)`)
  const requireShim = ((dep: string) => bundleRequire(dep, overrides, id)) as BundleRequire
  // dsh's loader resolves a package-asset reference through its carrier, defaulting to the reference unchanged.
  requireShim.asset = (reference: string) => reference
  return factory(requireShim) as unknown as Record<string, unknown>
}

/** Resolve one browser-bundle dependency: bundles recurse, everything else resolves as Node ESM. */
function bundleRequire(id: string, overrides?: Readonly<Record<string, unknown>>, ownerId?: string): unknown {
  if (overrides !== undefined && id in overrides) return overrides[id]
  // A relative `./<chunk>.js` names a chunk of the REQUIRING package's bundle
  // (alpha.4 splits `ui-primitives` into the main factory + language/runtime
  // chunks that the npm package does not ship as separate files). The chunk
  // factories are captured from the same `client.js`, so execute them here.
  // See docs/knowledge/tooling-decisions/dsh-peer-stub-dev-strategy.md.
  if (id.startsWith('./') && ownerId !== undefined) {
    const key = `${ownerId}#${id.slice(2)}`
    if (chunkFactories.has(key)) {
      if (!chunkExports.has(key)) {
        const chunkRequire = ((dep: string) => bundleRequire(dep, overrides, ownerId)) as BundleRequire
        chunkRequire.asset = (reference: string) => reference
        chunkExports.set(key, chunkFactories.get(key)!(chunkRequire))
      }
      return chunkExports.get(key)
    }
  }
  if (factories.has(id)) return clientExports(id, overrides)
  // A `/client` subpath names the package's browser bundle: resolve it through
  // the captured factory (its `module.exports` is what the web loader serves).
  // See docs/knowledge/tooling-decisions/dsh-peer-stub-dev-strategy.md.
  if (id.endsWith('/client')) {
    const packageId = id.slice(0, -'/client'.length)
    if (factories.has(packageId)) return clientExports(packageId, overrides)
  }
  // The vendor cordis (shim), the client packages' Node-ESM main entries
  // (ui-slots, ui-primitives), and npm react — all resolvable via the repo's
  // node_modules (bun's require() of an ESM module returns its namespace).
  return nodeRequire(nodeRequire.resolve(id))
}

// Self-registering browser bundles (the /client subpath files run
// `window.__ModuleLoader__.load(...)` at import time). `ui-slots` became an
// `immediately: true` dynamic plugin in dsh 0.2.3-alpha.3: its browser values
// (`SlotCore`, registry helpers) live only in the `/client` bundle, so the
// renderer's `require('@deepseek-ai/dsh-client-ui-slots/client')` must resolve
// through the captured factory.
// See docs/knowledge/tooling-decisions/dsh-peer-stub-dev-strategy.md.
await import('@deepseek-ai/dsh-client-ui-slots/client')
await import('@deepseek-ai/dsh-client-ui-renderer/client')
await import('@deepseek-ai/dsh-client-locale/client')
await import('@deepseek-ai/dsh-client-ui-primitives/client')
