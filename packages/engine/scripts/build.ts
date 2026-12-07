/**
 * Engine dist build — `bun run --cwd packages/engine build`.
 *
 * Two things a plain `bun build --target node` invocation cannot do:
 *
 * 1. **Resolve the graph's CommonJS nodes to ESM** (`./esm-aliases.ts`).
 *    `yaml` (`markdown-links.ts`) and `debug` (imported by `micromark` under its
 *    `development` export condition) are CommonJS; bundling either emits the
 *    `createRequire(import.meta.url)` interop banner plus `__commonJS(…)`
 *    wrappers whose eager `require("tty")`/`require("util")` run while the
 *    module graph initializes, throwing wherever `import.meta.url` is undefined
 *    (workerd) — issue #491. Bun 1.4.0 has no `alias` option, so a resolver
 *    plugin is the available mechanism; `--external` and `--production` were
 *    measured and rejected (production changes the rest of the bundle).
 * 2. **Assert the shipped-artifact invariant** after the bundles are written, so
 *    a reintroduced CommonJS interop shim fails the build instead of shipping.
 *    The artifacts are gitignored and every CI consumer builds them first, so an
 *    absent artifact is a failure here — never a silent skip.
 *
 * The invariant is about the artifact at initialization, not about source
 * style: the engine legitimately acquires `node:sqlite` through a *lazy,
 * function-scoped* `createRequire(import.meta.url)("node:sqlite")` on Node. So
 * the guard checks that property instead of any call shape — it imports a
 * scratch copy of each artifact with every `import.meta.url` forced to
 * `undefined` (what the artifact sees under workerd, where the property is not
 * defined) and fails on any throw. A deferred function-scoped acquisition never
 * runs there; the banner's `var __require = createRequire(…)`, a module-scope
 * binding, and a module-scope *immediately invoked* acquisition all do,
 * whatever they look like, and `bun build` may hoist a module-scope binding
 * into an indented `__esm(...)` init body where a column-0 line scan would not
 * see it.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const PACKAGE_ROOT = join(import.meta.dir, "..");
const DIST = join(PACKAGE_ROOT, "dist");

const ENTRY_SPECS: Array<{ entrypoint: string; distRel: string }> = [
  { entrypoint: "src/index.ts", distRel: "engine.js" },
  { entrypoint: "src/audit.ts", distRel: "audit.js" },
  { entrypoint: "src/kernel/index.ts", distRel: "kernel/index.js" },
  { entrypoint: "src/domains/workflow/index.ts", distRel: "domains/workflow/index.js" },
  { entrypoint: "src/domains/issue/index.ts", distRel: "domains/issue/index.js" },
  { entrypoint: "src/domains/collaboration/index.ts", distRel: "domains/collaboration/index.js" },
  { entrypoint: "src/domains/review-qc/index.ts", distRel: "domains/review-qc/index.js" },
  { entrypoint: "src/domains/lint/index.ts", distRel: "domains/lint/index.js" },
  { entrypoint: "src/application/index.ts", distRel: "application/index.js" },
  { entrypoint: "src/application/issue.ts", distRel: "application/issue.js" },
];

function collectJsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectJsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out.sort();
}

/** see packages/engine/scripts/debug-esm.ts — resolve the graph's CommonJS
 * nodes to their ESM builds. */
const esmAliasPlugin: Bun.BunPlugin = {
  name: "engine-esm-aliases",
  setup(build) {
    build.onResolve({ filter: /^debug$/ }, () => ({ path: join(PACKAGE_ROOT, "scripts", "debug-esm.ts") }));
    // see packages/engine/src/markdown-links.ts — `yaml`'s `node` export
    // condition is the CommonJS build; its `default` (browser) build is ESM
    // and parses identically for the document reader.
    build.onResolve({ filter: /^yaml$/ }, () => ({ path: join(dirname(Bun.resolveSync("yaml/package.json", PACKAGE_ROOT)), "browser", "index.js") }));
  },
};

const result = await Bun.build({
  entrypoints: ENTRY_SPECS.map((spec) => join(PACKAGE_ROOT, spec.entrypoint)),
  root: join(PACKAGE_ROOT, "src"),
  outdir: DIST,
  target: "node",
  format: "esm",
  splitting: true,
  naming: {
    entry: "[dir]/[name].js",
    chunk: "chunks/[name]-[hash].js",
  },
  plugins: [esmAliasPlugin],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const rawIndexArtifact = join(DIST, "index.js");
const engineArtifact = join(DIST, "engine.js");
if (!existsSync(rawIndexArtifact)) {
  console.error("dist/index.js: missing after Bun.build (needed for rename to dist/engine.js)");
  process.exit(1);
}
renameSync(rawIndexArtifact, engineArtifact);

for (const output of result.outputs) {
  const rel = output.path === rawIndexArtifact ? "engine.js" : relative(DIST, output.path);
  console.log(`  ${rel}  ${(output.size / 1024).toFixed(2)} KB`);
}

/** Failures of the interop-free invariant, each with its measurement. */
const violations: string[] = [];
/** Scratch dir for the probe copies; never inside `dist/`, removed either way. */
const probeDir = mkdtempSync(join(tmpdir(), "mstar-engine-dist-probe-"));
try {
  for (const { distRel } of ENTRY_SPECS) {
    if (!existsSync(join(DIST, distRel))) {
      violations.push(`${distRel}: missing (the build must produce it)`);
    }
  }
  const distJsFiles = collectJsFiles(DIST);
  for (const artifact of distJsFiles) {
    const rel = relative(DIST, artifact);
    const source = readFileSync(artifact, "utf8");
    for (const token of ["__require(", "__commonJS("]) {
      const count = source.split("\n").filter((line) => line.includes(token)).length;
      if (count > 0) violations.push(`${rel}: ${count}x ${token}`);
    }
    const probe = join(probeDir, rel);
    mkdirSync(dirname(probe), { recursive: true });
    writeFileSync(probe, source.replaceAll("import.meta.url", "undefined"));
  }
  for (const { distRel } of ENTRY_SPECS) {
    const probe = join(probeDir, distRel);
    if (!existsSync(probe)) continue;
    try {
      const probeModule: object = await import(pathToFileURL(probe).href);
      const exportCount = Object.keys(probeModule).length;
      if (exportCount === 0) {
        violations.push(`${distRel}: imported without import.meta.url but exported 0 symbols`);
      } else {
        console.log(`  ${distRel}  probe ok: imports without import.meta.url, ${exportCount} exports`);
      }
    } catch (error) {
      violations.push(
        `${distRel}: throws at initialization without import.meta.url — ` +
          `${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
      );
    }
  }
} finally {
  rmSync(probeDir, { recursive: true, force: true });
}

if (violations.length > 0) {
  console.error(`dist-interop invariant violated:\n${violations.map((v) => `  - ${v}`).join("\n")}`);
  console.error(
    "The engine dist must carry no CJS interop: a CommonJS package left in the graph emits " +
      "createRequire(import.meta.url) plus __commonJS wrappers, and a literal dynamic import of a " +
      "node: builtin emits the same banner (issue #491).",
  );
  process.exit(1);
}
