import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  analyzeEngineDeps,
  classifyEngineLayer,
  extractImportSpecifiers,
  findMultiNodeSccs,
} from "./lint-engine-deps.ts";

const SCRIPT = resolve(import.meta.dir, "lint-engine-deps.ts");

function withTempRepo(files: Record<string, string>, fn: (repoRoot: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "mstar-engine-deps-"));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const full = join(root, relPath);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, "utf8");
    }
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("extractImportSpecifiers", () => {
  test("extracts static, dynamic, type, and require specifiers while ignoring comments and strings", () => {
    const src = [
      "// import { x } from './commented.js';",
      'const msg = "import(\'./not-an-import.js\')";',
      'import { a } from "./alpha.js";',
      'import type { Beta } from "../kernel/beta.js";',
      'export { gamma } from "./gamma.js";',
      'type Move = import("./move.js").MoveReceipt;',
      "async function load() {",
      '  const m = await import("./dyn.js");',
      '  const r = require("@mstar-harness/engine");',
      "  return [m, r, msg];",
      "}",
    ].join("\n");

    const extracted = extractImportSpecifiers(src, "sample.ts");
    expect(extracted.map((e) => [e.kind, e.specifier])).toEqual([
      ["static", "./alpha.js"],
      ["static", "../kernel/beta.js"],
      ["static", "./gamma.js"],
      ["import-type", "./move.js"],
      ["dynamic", "./dyn.js"],
      ["require", "@mstar-harness/engine"],
    ]);
  });
});

describe("findMultiNodeSccs", () => {
  test("detects 2-node and 3-node cycles and ignores acyclic DAGs", () => {
    const nodes = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"];
    const edges = [
      { from: "a.ts", to: "b.ts" },
      { from: "b.ts", to: "c.ts" },
      { from: "c.ts", to: "a.ts" },
      { from: "b.ts", to: "d.ts" },
      { from: "d.ts", to: "e.ts" },
    ];
    expect(findMultiNodeSccs(nodes, edges)).toEqual([["a.ts", "b.ts", "c.ts"]]);
    expect(
      findMultiNodeSccs(["x.ts", "y.ts", "z.ts"], [
        { from: "x.ts", to: "y.ts" },
        { from: "y.ts", to: "z.ts" },
      ]),
    ).toEqual([]);
  });
});

describe("classifyEngineLayer", () => {
  test("classifies kernel, domains, application, and legacy-flat paths", () => {
    expect(classifyEngineLayer("kernel/core.ts")).toBe("kernel");
    expect(classifyEngineLayer("domains/issue/issue.ts")).toBe("domain:issue");
    expect(classifyEngineLayer("domains/review-qc/audit.ts")).toBe("domain:review-qc");
    expect(classifyEngineLayer("application/issue.ts")).toBe("application");
    expect(classifyEngineLayer("status.ts")).toBe("legacy-flat");
    expect(classifyEngineLayer("issue-sync/push.ts")).toBe("legacy-flat");
  });
});

describe("analyzeEngineDeps — layer rules and SCC detection", () => {
  test("detects static and dynamic multi-node SCC cycles inside kernel", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/a.ts": 'import { b } from "./b.js"; export const a = b;\n',
        "packages/engine/src/kernel/b.ts":
          'export async function b() { return await import("./a.js"); }\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        expect(report.layeredSccs).toEqual([["kernel/a.ts", "kernel/b.ts"]]);
        expect(report.violations.some((v) => v.kind === "scc-cycle")).toBe(true);
      },
    );
  });

  test("rejects kernel imports pointing to domains, application, or legacy-flat", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/ok.ts": 'import { join } from "node:path"; export const ok = join("a", "b");\n',
        "packages/engine/src/kernel/bad-domain.ts": 'import { x } from "../domains/issue/x.js"; export const y = x;\n',
        "packages/engine/src/kernel/bad-app.ts": 'export async function load() { return import("../application/u.js"); }\n',
        "packages/engine/src/kernel/bad-legacy.ts": 'import { z } from "../legacy.js"; export const w = z;\n',
        "packages/engine/src/domains/issue/x.ts": "export const x = 1;\n",
        "packages/engine/src/application/u.ts": "export const u = 1;\n",
        "packages/engine/src/legacy.ts": "export const z = 1;\n",
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        const outward = report.violations.filter((v) => v.kind === "kernel-outward-import");
        expect(outward.map((v) => v.target).sort()).toEqual([
          "application/u.ts",
          "domains/issue/x.ts",
          "legacy.ts",
        ]);
      },
    );
  });

  test("rejects escaping relative imports and sibling workspace imports from kernel and non-kernel engine modules", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/escape-cmd.ts": 'import { cmd } from "../../../commands/src/index.js"; export const a = cmd;\n',
        "packages/engine/src/kernel/escape-cli.ts": 'export async function load() { return import("../../../cli/src/index.js"); }\n',
        "packages/engine/src/kernel/escape-pkg.ts": 'import { c } from "@mstar-harness/commands"; export const b = c;\n',
        "packages/engine/src/domains/issue/escape.ts": 'import { cli } from "../../../cli/src/index.js"; export const d = cli;\n',
        "packages/engine/src/application/escape.ts": 'import { omp } from "@mstar-harness/omp"; export const e = omp;\n',
        "packages/engine/src/legacy-escape.ts": 'import { x } from "../../commands/src/index.js"; export const f = x;\n',
        "packages/commands/src/index.ts": "export const cmd = 1;\n",
        "packages/cli/src/index.ts": "export const cli = 1;\n",
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);

        const kernelOutward = report.violations.filter((v) => v.kind === "kernel-outward-import");
        expect(kernelOutward.map((v) => [v.file, v.specifier]).sort()).toEqual([
          ["kernel/escape-cli.ts", "../../../cli/src/index.js"],
          ["kernel/escape-cmd.ts", "../../../commands/src/index.js"],
          ["kernel/escape-pkg.ts", "@mstar-harness/commands"],
        ]);

        const engineOutward = report.violations.filter((v) => v.kind === "engine-outward-import");
        expect(engineOutward.map((v) => [v.file, v.specifier]).sort()).toEqual([
          ["application/escape.ts", "@mstar-harness/omp"],
          ["domains/issue/escape.ts", "../../../cli/src/index.js"],
          ["legacy-escape.ts", "../../commands/src/index.js"],
        ]);
      },
    );
  });

  test("rejects cross-domain imports and domain-to-application imports", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/contracts.ts": "export const K = 1;\n",
        "packages/engine/src/domains/issue/a.ts": [
          'import { K } from "../../kernel/contracts.js";',
          'import { R } from "../collaboration/remote.js";',
          'export const a = [K, R];',
        ].join("\n"),
        "packages/engine/src/domains/issue/b.ts":
          'export async function run() { return import("../../application/move.js"); }\n',
        "packages/engine/src/domains/collaboration/remote.ts": "export const R = 2;\n",
        "packages/engine/src/application/move.ts": "export const M = 3;\n",
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        expect(
          report.violations.some(
            (v) =>
              v.kind === "cross-domain-import" &&
              v.file === "domains/issue/a.ts" &&
              v.target === "domains/collaboration/remote.ts",
          ),
        ).toBe(true);
        expect(
          report.violations.some(
            (v) =>
              v.kind === "domain-to-application-import" &&
              v.file === "domains/issue/b.ts" &&
              v.target === "application/move.ts",
          ),
        ).toBe(true);
      },
    );
  });

  test("enforces application/issue transitive domain isolation and stops BFS at forbidden-domain boundary", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/uow.ts": "export const uow = 1;\n",
        "packages/engine/src/domains/issue/index.ts": 'import { uow } from "../../kernel/uow.js"; export const i = uow;\n',
        "packages/engine/src/domains/collaboration/index.ts": 'import { uow } from "../../kernel/uow.js"; export const c = uow;\n',
        "packages/engine/src/domains/workflow/index.ts": 'import { inner } from "./inner.js"; export const wf = inner;\n',
        "packages/engine/src/domains/workflow/inner.ts": "export const inner = 1;\n",
        "packages/engine/src/application/helper.ts": 'import { wf } from "../domains/workflow/index.js"; export const h = wf;\n',
        "packages/engine/src/application/issue.ts": [
          'import { i } from "../domains/issue/index.js";',
          'import { c } from "../domains/collaboration/index.js";',
          'import { h } from "./helper.js";',
          "export const out = [i, c, h];",
        ].join("\n"),
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        const forbidden = report.violations.filter((v) => v.kind === "application-issue-forbidden-domain");
        expect(forbidden.map((v) => v.target)).toEqual(["domains/workflow/index.ts"]);
      },
    );
  });

  test("keeps production engine self-package imports owned by the graph pass", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/bad.ts": 'import { x } from "@mstar-harness/engine"; export const y = x;\n',
        "packages/commands/src/cmd.ts": 'import { scanSecrets } from "@mstar-harness/engine/src/audit"; export { scanSecrets };\n',
        "packages/cli/src/main.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
      },
      (root) => {
        const staged = analyzeEngineDeps(root);
        expect(staged.ok).toBe(false);
        expect(staged.violations.filter((v) => v.kind === "self-package-import")).toHaveLength(1);
        expect(staged.rootBarrelImports.map((r) => [r.file, r.specifier]).sort()).toEqual([
          ["packages/cli/src/main.ts", "@mstar-harness/engine"],
          ["packages/commands/src/cmd.ts", "@mstar-harness/engine/src/audit"],
        ]);

        expect(staged.violations.filter((v) => v.kind === "root-barrel-import")).toHaveLength(2);
      },
    );
  });

  test("rejects legacy-flat modules, bridges, entrypoints, cycles, and root imports", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/engine/src/domains/lint/index.ts": 'export { ROLE_MAPPING } from "../../roles.js";\n',
        "packages/engine/src/roles.ts": 'import type { core } from "./core.js"; export const ROLE_MAPPING: typeof core[] = [];\n',
        "packages/engine/src/core.ts": 'export * from "./kernel/core.js";\n',
        "packages/engine/src/index.ts": 'export * from "./core.js"; export * from "./roles.js";\n',
        "packages/engine/src/recovery-intent.ts": "export const intent = 1;\n",
        "packages/cli/src/cmd.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        expect(report.violations.some((v) => v.kind === "domain-to-legacy-import")).toBe(true);
        expect(report.violations.filter((v) => v.kind === "legacy-flat-module").map((v) => v.file).sort()).toEqual([
          "core.ts", "index.ts", "recovery-intent.ts", "roles.ts",
        ]);
        expect(report.violations.some((v) => v.kind === "root-barrel-import")).toBe(true);
      },
    );

    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/engine/src/core.ts": 'export * from "./kernel/core.js";\n',
        "packages/engine/src/stale-bridge.ts": 'export * from "./kernel/core.js";\n',
        "packages/engine/src/legacy-a.ts": 'import { b } from "./legacy-b.js"; export const a = b;\n',
        "packages/engine/src/legacy-b.ts": 'import { a } from "./legacy-a.js"; export const b = a;\n',
        "packages/engine/src/index.ts": 'export * from "./core.js";\n',
      },
      (root) => {
        const staged = analyzeEngineDeps(root);
        expect(staged.ok).toBe(false);
        expect(staged.legacySccs).toEqual([["legacy-a.ts", "legacy-b.ts"]]);
        expect(staged.violations.some((v) => v.kind === "scc-cycle")).toBe(true);
        expect(
          staged.violations
            .filter((v) => v.kind === "legacy-flat-module")
            .map((v) => v.file)
            .sort(),
        ).toEqual(["core.ts", "index.ts", "legacy-a.ts", "legacy-b.ts", "stale-bridge.ts"]);
      },
    );
  });

  test("strict mode passes when all engine modules are acyclic in kernel/domains/application and all consumers use subpaths", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/engine/src/domains/issue/issue.ts": 'import { core } from "../../kernel/core.js"; export const issue = core;\n',
        "packages/engine/src/domains/collaboration/remote.ts": 'import { core } from "../../kernel/core.js"; export const remote = core;\n',
        "packages/engine/src/application/issue.ts": [
          'import { issue } from "../domains/issue/issue.js";',
          'import { remote } from "../domains/collaboration/remote.js";',
          "export const app = [issue, remote];",
        ].join("\n"),
        "packages/cli/src/cmd.ts": 'import { app } from "@mstar-harness/engine/application/issue"; export { app };\n',
      },
      (root) => {
        const strict = analyzeEngineDeps(root);
        expect(strict.ok).toBe(true);
        expect(strict.violations).toEqual([]);
        expect(strict.multiNodeSccs).toEqual([]);
        expect(strict.rootBarrelImports).toEqual([]);
      },
    );
  });

  test("emits unresolved-internal-import when relative engine/src import misses production modules", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": [
          'import { missing } from "./missing.js";',
          'import { helper } from "./helper.test.js";',
          'import { fix } from "./sample.fixture.ts";',
          'export const out = [missing, helper, fix];',
        ].join("\n"),
        "packages/engine/src/kernel/helper.test.ts": "export const helper = 1;\n",
        "packages/engine/src/kernel/sample.fixture.ts": "export const fix = 2;\n",
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        const unresolved = report.violations.filter((v) => v.kind === "unresolved-internal-import");
        expect(unresolved.map((v) => v.specifier)).toEqual([
          "./missing.js",
          "./helper.test.ts".replace(".ts", ".js"),
          "./sample.fixture.ts",
        ]);
      },
    );
  });

  test("rejects root-barrel imports in all consumer paths", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/commands/src/cmd.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "packages/cli/src/main.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "packages/dsh/src/gates/native-commands.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "packages/dsh/tests/native-commands.spec.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "packages/omp/src/coordinator-identity.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "packages/omp/test/coordinator-identity.test.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "scripts/drift-lint.ts": 'import { core } from "../packages/engine/src/index.ts"; export { core };\n',
        "scripts/rule-duplication.test.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "scripts/skill-eval/closure.test.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "scripts/lint-refusal-quality.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        "scripts/lint-help-reachability.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
        ".qoder-plugin/hooks/session-context.mjs": 'import { core } from "@mstar-harness/engine"; export { core };\n',
      },
      (root) => {
        const reservedOnly = analyzeEngineDeps(root);
        expect(reservedOnly.ok).toBe(false);
        expect(reservedOnly.violations.filter((v) => v.kind === "root-barrel-import")).toHaveLength(12);
      },
    );

    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/omp/src/view.ts": 'import type { core } from "@mstar-harness/engine"; export type C = typeof core;\n',
        "packages/dsh/src/gates/seams.ts": 'import { s } from "@mstar-harness/engine/src/audit"; export { s };\n',
        "scripts/dsh-contract-lint.ts": 'import { core } from "../packages/engine/src/index.ts"; export { core };\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        expect(
          report.violations
            .filter((v) => v.kind === "root-barrel-import")
            .map((v) => v.file)
            .sort(),
        ).toEqual([
          "packages/dsh/src/gates/seams.ts",
          "packages/omp/src/view.ts",
          "scripts/dsh-contract-lint.ts",
        ]);
      },
    );
  });

  test("rejects relative root-barrel imports inside and outside engine", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/engine/test/domain-isolation.test.ts":
          'import { core } from "../src/index.js"; export const c = core;\n',
        "packages/engine/src/application/issue.test.ts":
          'import { core } from "../index.js"; export const c = core;\n',
        "packages/omp/src/view.ts": 'import { core } from "../../engine/src/index.js"; export const v = core;\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.rootBarrelImports.map((r) => r.file)).toEqual([
          "packages/engine/src/application/issue.test.ts",
          "packages/engine/test/domain-isolation.test.ts",
          "packages/omp/src/view.ts",
        ]);
        expect(report.violations.filter((v) => v.kind === "root-barrel-import").map((v) => v.file)).toEqual([
          "packages/engine/src/application/issue.test.ts",
          "packages/engine/test/domain-isolation.test.ts",
          "packages/omp/src/view.ts",
        ]);
        expect(report.engineFileCount).toBe(1);
      },
    );
  });

  test("rejects a retired audit import in a colocated engine test", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/engine/src/kernel/core.test.ts": 'import { core } from "@mstar-harness/engine/src/audit"; export const c = core;\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.violations.filter((v) => v.kind === "root-barrel-import").map((v) => [v.file, v.specifier])).toEqual([
          ["packages/engine/src/kernel/core.test.ts", "@mstar-harness/engine/src/audit"],
        ]);
      },
    );
  });

  test("rejects a directory spelling of the retired root from a colocated test", () => {
    withTempRepo(
      {
        "packages/engine/src/application/issue.ts": "export const issue = 1;\n",
        "packages/engine/src/application/issue.test.ts":
          'import { issue } from ".."; export const c = issue;\n',
        "packages/engine/src/application/trailing.test.ts":
          'import { issue } from "../"; export const c = issue;\n',
        "packages/engine/test/case.ts": 'import { issue } from "../src"; export const c = issue;\n',
        "packages/engine/test/trailing-slash.ts": 'import { issue } from "../src/"; export const c = issue;\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.violations.filter((v) => v.kind === "root-barrel-import").map((v) => [v.file, v.specifier])).toEqual([
          ["packages/engine/src/application/issue.test.ts", ".."],
          ["packages/engine/src/application/trailing.test.ts", "../"],
          ["packages/engine/test/case.ts", "../src"],
          ["packages/engine/test/trailing-slash.ts", "../src/"],
        ]);
        // see packages/engine/package.json — test files stay out of the production graph.
        expect(report.engineFileCount).toBe(1);
      },
    );
  });

  test("deduplicates production engine source and does not misreport self-package imports as root-barrel imports", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/consumer.ts": 'import { core } from "@mstar-harness/engine"; export const x = core;\n',
        "packages/engine/src/kernel/consumer.test.ts": 'import { core } from "@mstar-harness/engine"; export const c = core;\n',
        "packages/cli/src/main.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        expect(report.rootBarrelImports.map((r) => [r.file, r.specifier]).sort()).toEqual([
          ["packages/cli/src/main.ts", "@mstar-harness/engine"],
          ["packages/engine/src/kernel/consumer.test.ts", "@mstar-harness/engine"],
        ]);
        expect(
          report.violations
            .filter((v) => v.kind === "self-package-import")
            .map((v) => [v.file, v.specifier]),
        ).toEqual([["kernel/consumer.ts", "@mstar-harness/engine"]]);
        expect(
          report.violations
            .filter((v) => v.kind === "root-barrel-import")
            .map((v) => v.file)
            .sort(),
        ).toEqual(["packages/cli/src/main.ts", "packages/engine/src/kernel/consumer.test.ts"]);
      },
    );
  });

  test("tracks @mstar-harness/engine/src/audit across consumers and colocated tests", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/legacy-audit.ts":
          'import { scanSecrets } from "@mstar-harness/engine/src/audit"; export const y = scanSecrets;\n',
        "packages/engine/src/kernel/legacy-audit.test.ts":
          'import { scanSecrets } from "@mstar-harness/engine/src/audit"; export const c = scanSecrets;\n',
        "packages/commands/src/cmd.ts":
          'import { scanSecrets } from "@mstar-harness/engine/src/audit"; export { scanSecrets };\n',
        "packages/dsh/src/gates/seams.ts":
          'import type { scanSecrets } from "@mstar-harness/engine/src/audit"; export type S = typeof scanSecrets;\n',
        "packages/cli/src/main.ts":
          'export async function load() { return import("@mstar-harness/engine/src/audit"); }\n',
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        const expectedBarrel = [
          "packages/cli/src/main.ts",
          "packages/commands/src/cmd.ts",
          "packages/dsh/src/gates/seams.ts",
          "packages/engine/src/kernel/legacy-audit.test.ts",
        ];
        expect(
          report.rootBarrelImports
            .filter((r) => r.specifier === "@mstar-harness/engine/src/audit")
            .map((r) => r.file)
            .sort(),
        ).toEqual(expectedBarrel);
        expect(
          report.violations
            .filter((v) => v.kind === "root-barrel-import")
            .map((v) => [v.file, v.specifier])
            .sort(),
        ).toEqual(expectedBarrel.map((file) => [file, "@mstar-harness/engine/src/audit"]));
        expect(
          report.violations
            .filter((v) => v.kind === "self-package-import")
            .map((v) => [v.file, v.specifier]),
        ).toEqual([["kernel/legacy-audit.ts", "@mstar-harness/engine/src/audit"]]);
      },
    );
  });

  test("stops forbidden-domain BFS at the domain boundary without intra-domain nodes", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/uow.ts": "export const uow = 1;\n",
        "packages/engine/src/domains/issue/index.ts": 'import { uow } from "../../kernel/uow.js"; export const i = uow;\n',
        "packages/engine/src/domains/collaboration/index.ts": 'import { uow } from "../../kernel/uow.js"; export const c = uow;\n',
        "packages/engine/src/domains/workflow/index.ts": [
          'import { inner } from "./inner.js";',
          'import { uow } from "../../kernel/uow.js";',
          "export const wf = [inner, uow];",
        ].join("\n"),
        "packages/engine/src/domains/workflow/inner.ts": [
          'import { deep } from "./deep.js";',
          'import { b } from "../billing/index.js";',
          "export const inner = [deep, b];",
        ].join("\n"),
        "packages/engine/src/domains/workflow/deep.ts": "export const deep = 1;\n",
        "packages/engine/src/domains/billing/index.ts": 'import { nested } from "./nested.js"; export const b = nested;\n',
        "packages/engine/src/domains/billing/nested.ts": "export const nested = 1;\n",
        "packages/engine/src/application/helper.ts": 'import { wf } from "../domains/workflow/index.js"; export const h = wf;\n',
        "packages/engine/src/application/issue.ts": [
          'import { i } from "../domains/issue/index.js";',
          'import { c } from "../domains/collaboration/index.js";',
          'import { wf } from "../domains/workflow/index.js";',
          'import { h } from "./helper.js";',
          "export const out = [i, c, wf, h];",
        ].join("\n"),
      },
      (root) => {
        const report = analyzeEngineDeps(root);
        expect(report.ok).toBe(false);
        const forbidden = report.violations.filter((v) => v.kind === "application-issue-forbidden-domain");
        expect(forbidden.map((v) => v.target)).toEqual(["domains/workflow/index.ts"]);
      },
    );
  });
});

describe("lint-engine-deps CLI", () => {
  test("exits 0 on clean strict fixture repo and exits 1 on failing strict fixture repo", () => {
    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/cli/src/cmd.ts": 'import { core } from "@mstar-harness/engine/kernel"; export { core };\n',
      },
      (root) => {
        const proc = Bun.spawnSync([process.execPath, SCRIPT, "--root", root, "--json"], {
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(proc.exitCode).toBe(0);
        const parsed = JSON.parse(proc.stdout.toString());
        expect(parsed.ok).toBe(true);
      },
    );

    withTempRepo(
      {
        "packages/engine/src/kernel/core.ts": "export const core = 1;\n",
        "packages/cli/src/cmd.ts": 'import { core } from "@mstar-harness/engine"; export { core };\n',
      },
      (root) => {
        const proc = Bun.spawnSync([process.execPath, SCRIPT, "--root", root], {
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(proc.exitCode).toBe(1);
        expect(proc.stderr.toString()).toContain("root-barrel-import");
      },
    );
  });
});
