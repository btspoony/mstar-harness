/**
 * The consumer contract's machine-checkable half: **this package's public surface
 * is browser-safe.**
 *
 * A host bundle pulls `src/index.ts` into a browser. Three things must never reach
 * that graph:
 *
 *  - a Node builtin (`node:fs`, `node:path`) — the renderer has no filesystem;
 *  - a host SDK (`@deepseek-ai/*`) — the shared layer must not depend on one host;
 *  - a *value* import from `@mstar-harness/engine` — the engine pulls SQLite, and a
 *    single non-type import would drag it into both bundles. Type-only engine
 *    imports are the only coupling the contract allows, and they erase at build
 *    time.
 *
 * The assertion runs `Bun.build` over the real entry point with `target: "browser"`,
 * so it fails for the same reason a host build would fail — not because a regex
 * disliked a line.
 * see packages/ui/README.md
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const PACKAGE_ROOT = join(import.meta.dir, "..", "..");

/**
 * A source with its type-only engine imports removed, so any remaining mention of the
 * specifier is a value import. Every legal `import type` form must go: named (one
 * line, or the `import type {` … `} from "@mstar-harness/engine"` block that
 * `view-model/iterations.ts` uses), default, namespace, and default-plus-named.
 *
 * One shape is out of scope: a line comment between `from` and the module
 * specifier, so the string starts on the next line. No file in this repository
 * writes an import that way, and the guard is advisory — a false positive is
 * immediately visible and cheap, like the indented imports the anchor rejects.
 */
// Mask rather than delete: newlines are kept so positions in the result still
// map to the same source lines (the diagnostic reports the offending line).
// Between tokens, block comments are as legal as whitespace, so the gap pattern
// accepts both (`import /*c*/ type /*c*/ { … } /*c*/ from /*c*/ "…"`). The
// `^import` anchor is deliberate: an import declaration is only legal at module
// top level, so an indented one is already invalid TypeScript and the guard
// need not accept it.
const TOKEN_GAP = String.raw`(?:\s|/\*[\s\S]*?\*/)`;
const withoutTypeOnlyEngineImports = (source: string): string =>
  source.replace(
    new RegExp(
      String.raw`^import${TOKEN_GAP}+type${TOKEN_GAP}+(?:[\w$]+(?:${TOKEN_GAP}*,${TOKEN_GAP}*(?:\{[^}]*\}|\*${TOKEN_GAP}+as${TOKEN_GAP}+[\w$]+))?|\*${TOKEN_GAP}+as${TOKEN_GAP}+[\w$]+|\{[^}]*\})${TOKEN_GAP}*from${TOKEN_GAP}*["']@mstar-harness\/engine(?:\/[a-z0-9-]+)*["'];?[^\S\n]*\n?`,
      "gm",
    ),
    (match) => match.replace(/[^\n]/g, " "),
  );

describe("the public surface is browser-safe", () => {
  test("it bundles for a browser target with no Node builtin and no host SDK", async () => {
    const result = await Bun.build({
      entrypoints: [join(import.meta.dir, "index.ts")],
      target: "browser",
      // A bundle, not a library: this is what a host's renderer build does.
      outdir: join(PACKAGE_ROOT, "..", "..", ".tmp", "purity-out"),
    });
    expect(result.success).toBe(true);

    const banned = ["node:", "@deepseek-ai/", "bun:sqlite", "bun:ffi", "@mstar-harness/commands"];
    for (const output of result.outputs) {
      if (!output.path.endsWith(".js")) continue;
      const text = await output.text();
      const found = banned.filter((token) => text.includes(token));
      expect(found).toEqual([]);
    }
  }, 30_000);

  test("every engine import in the package is type-only", () => {
    // A value import would survive bundling and drag the engine in. Reading the
    // sources is the honest check: the bundle test above would pass for a
    // tree-shaken value import that no screen happens to call yet. Type-only imports
    // are stripped first, in every form, so a multi-line value import — which the
    // previous line-by-line scan could not see — is an offender too.
    const files = [...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: import.meta.dir })].filter(
      (file) => !file.endsWith(".test.ts") && !file.endsWith(".test.tsx"),
    );
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      const rest = withoutTypeOnlyEngineImports(source);
      const at = rest.indexOf("@mstar-harness/engine");
      if (at !== -1) offenders.push(`${file}:${rest.slice(0, at).split("\n").length}`);
    }
    expect(offenders).toEqual([]);
  });

  test("the guard accepts every legal type-only form and still sees every value form", () => {
    // The blind spot this pins: a multi-line value import mentions the specifier only on
    // its last line, which the old scan skipped as a bare `} from "…"` line; and a
    // type-only import is any legal `import type` form, not just named braces.
    const typeOnly = [
      'import type {\n  EngineType,\n} from "@mstar-harness/engine";\n',
      'import type EngineType from "@mstar-harness/engine";\n',
      'import type * as engine from "@mstar-harness/engine";\n',
      'import type Default, { EngineType } from "@mstar-harness/engine";\n',
      "import type { EngineType } from '@mstar-harness/engine';\n",
      "import type EngineType from '@mstar-harness/engine';\n",
      'import /* why */ type /* still type-only */ { EngineType } /* gap */ from /* gap */ "@mstar-harness/engine";\n',
      'import type { OverviewDTO } from "@mstar-harness/engine/application";\n',
      'import type { IssueDetail } from "@mstar-harness/engine/application/issue";\n',
    ];
    for (const source of typeOnly) {
      expect(withoutTypeOnlyEngineImports(source)).not.toContain("@mstar-harness/engine");
    }
    const value = [
      'import {\n  engineValue,\n} from "@mstar-harness/engine";\n',
      'import engineValue from "@mstar-harness/engine";\n',
      'import * as engine from "@mstar-harness/engine";\n',
      'import /* not type-only */ { engineValue } /* gap */ from /* gap */ "@mstar-harness/engine";\n',
      'import { engineValue } from "@mstar-harness/engine/application";\n',
    ];
    for (const source of value) {
      expect(withoutTypeOnlyEngineImports(source)).toContain("@mstar-harness/engine");
    }
    // A preceding (possibly multiline) type-only import must not shift the
    // reported line: masking keeps newlines, so the offender stays on its
    // original source line.
    const shifted = withoutTypeOnlyEngineImports(
      'import type {\n  EngineType,\n} from "@mstar-harness/engine";\nimport { engineValue } from "@mstar-harness/engine";\n',
    );
    const at = shifted.indexOf("@mstar-harness/engine");
    expect(shifted.slice(0, at).split("\n").length).toBe(4);
  });

  test("the entry point exposes the consumer surface and nothing host-specific", async () => {
    const surface = await import("./index.ts");
    // The tokens/base sheets are side-effect imports of the entry point, so a host
    // that imports the package gets the CSS contract too.
    const required = [
      "MS_THEME_ATTRIBUTE",
      "MS_CONTAINER_NAME",
      "MS_CONTAINER_CLASS",
      "MS_TONES",
      "LocaleProvider",
      "useCopy",
      "copyFor",
      "en",
      "zh",
      "Overview",
      "Issues",
      "IssueDetail",
      "Milestones",
      "overviewModel",
      "issueListModel",
      "milestonesModel",
      "milestonesArm",
      "createMilestoneDraftStore",
      "isAssignableList",
      "milestoneDraftTargetKey",
      "resolveMember",
      "resolveRecord",
      "resolveSubjectMember",
      "parseIssueQuery",
      "issueQuery",
    ];
    const missing = required.filter((name) => !(name in surface));
    expect(missing).toEqual([]);
    const retired = [
      "Projects",
      "ProjectDetail",
      "projectListModel",
      "projectRow",
      "projectIdentity",
      "projectIdentityFor",
      "Focus",
      "Workflows",
      "WorkflowDetail",
      "Iterations",
      "IterationDetail",
      "Runtime",
      "focusModel",
      "runtimeModel",
      "workflowListModel",
      "iterationListModel",
    ];
    expect(retired.filter((name) => name in surface)).toEqual([]);
  });
});
