import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";

const ENGINE_ROOT = resolve(import.meta.dir, "..");
const ENGINE_DIST_DIR = join(ENGINE_ROOT, "dist");

function getCanonicalEngineDistDir(): string {
  return realpathSync(ENGINE_DIST_DIR);
}

function toPosix(path: string): string {
  return sep === "/" ? path : path.split(sep).join("/");
}

type TraceRunResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  loadedDistFiles: string[];
  loadedContents: Array<{ file: string; text: string }>;
};

function runNodeSubprocessWithTrace(script: string): TraceRunResult {
  const scratchDir = realpathSync(mkdtempSync(join(tmpdir(), "mstar-domain-isolation-")));
  const hookPath = join(scratchDir, "load-trace-hook.mjs");
  const tracePath = join(scratchDir, "loaded-urls.txt");
  writeFileSync(
    hookPath,
    [
      'import { appendFileSync } from "node:fs";',
      'import { registerHooks } from "node:module";',
      'import { fileURLToPath } from "node:url";',
      "const traceFile = process.env.MSTAR_LOAD_TRACE_FILE;",
      "registerHooks({",
      "  load(url, context, nextLoad) {",
      '    if (traceFile && url.startsWith("file://")) {',
      '      appendFileSync(traceFile, `${fileURLToPath(url)}\\n`, "utf8");',
      "    }",
      "    return nextLoad(url, context);",
      "  },",
      "});",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(tracePath, "", "utf8");

  try {
    const proc = spawnSync(
      "node",
      ["--import", hookPath, "--input-type=module", "-e", script],
      {
        cwd: ENGINE_ROOT,
        env: { ...process.env, MSTAR_LOAD_TRACE_FILE: tracePath },
        encoding: "utf8",
      },
    );
    const rawLines = readFileSync(tracePath, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const canonicalDistDir = getCanonicalEngineDistDir();
    const seen = new Set<string>();
    const loadedDistFiles: string[] = [];
    const loadedContents: Array<{ file: string; text: string }> = [];
    for (const absPath of rawLines) {
      const normalized = realpathSync(absPath);
      const relToDist = toPosix(relative(canonicalDistDir, normalized));
      if (relToDist === ".." || relToDist.startsWith("../")) continue;
      if (seen.has(relToDist)) continue;
      seen.add(relToDist);
      loadedDistFiles.push(relToDist);
      loadedContents.push({ file: relToDist, text: readFileSync(normalized, "utf8") });
    }
    return {
      exitCode: proc.status,
      stdout: proc.stdout ?? "",
      stderr: proc.stderr ?? "",
      loadedDistFiles,
      loadedContents,
    };
  } finally {
    rmSync(scratchDir, { recursive: true, force: true });
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function collectExportedIdentifiers(text: string): Set<string> {
  const exported = new Set<string>();
  const exportBlockPattern = /(?:^|[;\n}])\s*export\s*\{([^}]*)\}/g;
  for (const blockMatch of text.matchAll(exportBlockPattern)) {
    const body = blockMatch[1];
    if (!body) continue;
    for (const rawSpec of body.split(",")) {
      const spec = rawSpec.trim();
      if (spec.length === 0) continue;
      for (const part of spec.split(/\s+as\s+/)) {
        const ident = part.trim();
        if (ident.length > 0) {
          exported.add(ident);
        }
      }
    }
  }
  return exported;
}

function findForbiddenSymbolMatches(
  loadedContents: Array<{ file: string; text: string }>,
  forbiddenSymbols: readonly string[],
): string[] {
  const hits: string[] = [];
  for (const { file, text } of loadedContents) {
    const exportedIdents = collectExportedIdentifiers(text);
    for (const symbol of forbiddenSymbols) {
      const escaped = escapeRegExp(symbol);
      const declPattern = new RegExp(
        `\\b(?:(?:async\\s+)?function(?:\\s*\\*\\s*|\\s+)|(?:class|const|let|var)\\s+)${escaped}(?:\\$\\d+|\\d+)?(?![A-Za-z0-9_$])`,
      );
      const bundlerNamePattern = new RegExp(`^${escaped}(?:\\$\\d+|\\d+)?$`);
      let matched = declPattern.test(text);
      if (!matched) {
        for (const ident of exportedIdents) {
          if (ident === symbol || bundlerNamePattern.test(ident)) {
            matched = true;
            break;
          }
        }
      }
      if (matched) {
        hits.push(`${file}: ${symbol}`);
      }
    }
  }
  return hits;
}

const WORKFLOW_ONLY_SYMBOLS = [
  "validateCompassFrontmatter",
  "createExecutionWorkflow",
  "mutateExecutionPlan",
  "validateWorkflowSnapshot",
] as const;

const COLLABORATION_ONLY_SYMBOLS = [
  "openRemoteReadView",
  "exportRemoteMigration",
] as const;

const REVIEW_QC_ONLY_SYMBOLS = [
  "validateQcReport",
  "scanSecrets",
  "scoreBand",
] as const;

const LINT_ONLY_SYMBOLS = [
  "validateRoleMapping",
  "findUnclassifiedComments",
  "lintIterationCompass",
] as const;

describe("engine subpath domain isolation", () => {
  test("@mstar-harness/engine/issue never loads or initializes workflow, collaboration, review-qc, or lint modules", () => {
    const result = runNodeSubprocessWithTrace(
      [
        'import { fileURLToPath } from "node:url";',
        'const resolved = fileURLToPath(import.meta.resolve("@mstar-harness/engine/issue"));',
        'const mod = await import("@mstar-harness/engine/issue");',
        "console.log(JSON.stringify({",
        "  resolved,",
        '  hasCaptureIssueOn: typeof mod.captureIssueOn === "function",',
        '  hasIssueError: typeof mod.IssueError === "function",',
        '  hasAddMilestoneLocal: typeof mod.addMilestoneLocal === "function",',
        "}));",
      ].join("\n"),
    );

    expect(result.exitCode, `stderr:\n${result.stderr}\nstdout:\n${result.stdout}`).toBe(0);
    const payload = JSON.parse(result.stdout.trim()) as {
      resolved: string;
      hasCaptureIssueOn: boolean;
      hasIssueError: boolean;
      hasAddMilestoneLocal: boolean;
    };
    expect(toPosix(relative(getCanonicalEngineDistDir(), realpathSync(payload.resolved)))).toBe("domains/issue/index.js");
    expect(payload.hasCaptureIssueOn).toBe(true);
    expect(payload.hasIssueError).toBe(true);
    expect(payload.hasAddMilestoneLocal).toBe(true);

    expect(result.loadedDistFiles).toContain("domains/issue/index.js");
    const forbiddenFiles = result.loadedDistFiles.filter(
      (file) =>
        /^domains\/(?:workflow|collaboration|review-qc|lint)\//.test(file) ||
        file.startsWith("application/") ||
        file === "engine.js" ||
        file === "audit.js",
    );
    expect(forbiddenFiles).toEqual([]);

    const symbolHits = findForbiddenSymbolMatches(result.loadedContents, [
      ...WORKFLOW_ONLY_SYMBOLS,
      ...COLLABORATION_ONLY_SYMBOLS,
      ...REVIEW_QC_ONLY_SYMBOLS,
      ...LINT_ONLY_SYMBOLS,
    ]);
    expect(symbolHits).toEqual([]);
  });

  test("@mstar-harness/engine/application/issue never loads or initializes workflow, review-qc, or lint modules", () => {
    const result = runNodeSubprocessWithTrace(
      [
        'import { fileURLToPath } from "node:url";',
        'const resolved = fileURLToPath(import.meta.resolve("@mstar-harness/engine/application/issue"));',
        'const mod = await import("@mstar-harness/engine/application/issue");',
        "console.log(JSON.stringify({",
        "  resolved,",
        '  hasCaptureIssue: typeof mod.captureIssue === "function",',
        '  hasMoveAcrossAuthorities: typeof mod.moveAcrossAuthorities === "function",',
        '  hasRunCollaborationComposite: typeof mod.runCollaborationComposite === "function",',
        "}));",
      ].join("\n"),
    );

    expect(result.exitCode, `stderr:\n${result.stderr}\nstdout:\n${result.stdout}`).toBe(0);
    const payload = JSON.parse(result.stdout.trim()) as {
      resolved: string;
      hasCaptureIssue: boolean;
      hasMoveAcrossAuthorities: boolean;
      hasRunCollaborationComposite: boolean;
    };
    expect(toPosix(relative(getCanonicalEngineDistDir(), realpathSync(payload.resolved)))).toBe("application/issue.js");
    expect(payload.hasCaptureIssue).toBe(true);
    expect(payload.hasMoveAcrossAuthorities).toBe(true);
    expect(payload.hasRunCollaborationComposite).toBe(true);

    expect(result.loadedDistFiles).toContain("application/issue.js");
    const forbiddenFiles = result.loadedDistFiles.filter(
      (file) =>
        /^domains\/(?:workflow|review-qc|lint)\//.test(file) ||
        file === "application/index.js" ||
        file === "engine.js" ||
        file === "audit.js",
    );
    expect(forbiddenFiles).toEqual([]);

    const symbolHits = findForbiddenSymbolMatches(result.loadedContents, [
      ...WORKFLOW_ONLY_SYMBOLS,
      ...REVIEW_QC_ONLY_SYMBOLS,
      ...LINT_ONLY_SYMBOLS,
    ]);
    expect(symbolHits).toEqual([]);
  });

  test("@mstar-harness/engine/kernel shares a single runtime unitOfWork / ownedTransactions instance with domain subpaths", () => {
    const result = runNodeSubprocessWithTrace(
      [
        'import { mkdirSync, mkdtempSync, rmSync } from "node:fs";',
        'import { tmpdir } from "node:os";',
        'import { join } from "node:path";',
        'const kernel = await import("@mstar-harness/engine/kernel");',
        'const issue = await import("@mstar-harness/engine/issue");',
        'const appIssue = await import("@mstar-harness/engine/application/issue");',
        'const workflow = await import("@mstar-harness/engine/workflow");',
        'const root = mkdtempSync(join(tmpdir(), "mstar-uow-singleton-"));',
        'const harnessDir = join(root, ".mstar");',
        "mkdirSync(harnessDir, { recursive: true });",
        "const context = { harnessDir };",
        "try {",
        "  const handle = await kernel.initializeStore(context);",
        "  handle.close();",
        "  let reentrantCode = null;",
        "  let instanceOfKernel = false;",
        "  let instanceOfWorkflow = false;",
        "  try {",
        "    await kernel.runExecution(context, () => workflow.withExecutionTransaction(context, () => 1));",
        "  } catch (err) {",
        "    reentrantCode = err?.code ?? null;",
        "    instanceOfKernel = err instanceof kernel.ExecutionError;",
        "    instanceOfWorkflow = err instanceof workflow.ExecutionError;",
        "  }",
        "  const version = kernel.readHarnessVersionOrNull();",
        "  const nodeFloor = kernel.readDeclaredNodeFloor();",
        "  console.log(JSON.stringify({",
        "    sameRunExecution: kernel.runExecution === workflow.withExecutionTransaction,",
        "    sameUowRunExecution: kernel.unitOfWork.runExecution === workflow.withExecutionTransaction,",
        "    sameIssueError: kernel.IssueError === issue.IssueError,",
        "    sameAppIssueError: kernel.IssueError === appIssue.IssueError,",
        "    sameMilestoneError: kernel.MilestoneError === issue.MilestoneError,",
        "    sameExecutionError: kernel.ExecutionError === workflow.ExecutionError,",
        "    reentrantCode,",
        "    instanceOfKernel,",
        "    instanceOfWorkflow,",
        '    hasVersion: typeof version === "string" && version.length > 0,',
        '    hasNodeFloor: typeof nodeFloor === "string" && nodeFloor.length > 0,',
        "  }));",
        "} finally {",
        "  rmSync(root, { recursive: true, force: true });",
        "}",
      ].join("\n"),
    );

    expect(result.exitCode, `stderr:\n${result.stderr}\nstdout:\n${result.stdout}`).toBe(0);
    const payload = JSON.parse(result.stdout.trim()) as {
      sameRunExecution: boolean;
      sameUowRunExecution: boolean;
      sameIssueError: boolean;
      sameAppIssueError: boolean;
      sameMilestoneError: boolean;
      sameExecutionError: boolean;
      reentrantCode: string | null;
      instanceOfKernel: boolean;
      instanceOfWorkflow: boolean;
      hasVersion: boolean;
      hasNodeFloor: boolean;
    };
    expect(payload.sameRunExecution).toBe(true);
    expect(payload.sameUowRunExecution).toBe(true);
    expect(payload.sameIssueError).toBe(true);
    expect(payload.sameAppIssueError).toBe(true);
    expect(payload.sameMilestoneError).toBe(true);
    expect(payload.sameExecutionError).toBe(true);
    expect(payload.reentrantCode).toBe("execution.reentrant");
    expect(payload.instanceOfKernel).toBe(true);
    expect(payload.instanceOfWorkflow).toBe(true);
    expect(payload.hasVersion).toBe(true);
    expect(payload.hasNodeFloor).toBe(true);
  });

  test("findForbiddenSymbolMatches detects bundler-suffixed declarations and re-export aliases in split dist entries and chunks", () => {
    const reviewQcResult = runNodeSubprocessWithTrace(
      'await import("@mstar-harness/engine/review-qc");',
    );
    expect(reviewQcResult.exitCode, `stderr:\n${reviewQcResult.stderr}\nstdout:\n${reviewQcResult.stdout}`).toBe(0);
    expect(reviewQcResult.loadedDistFiles).toContain("domains/review-qc/index.js");
    expect(reviewQcResult.loadedDistFiles.some((file) => file.startsWith("chunks/"))).toBe(true);

    const reviewQcHits = findForbiddenSymbolMatches(reviewQcResult.loadedContents, REVIEW_QC_ONLY_SYMBOLS);
    for (const symbol of REVIEW_QC_ONLY_SYMBOLS) {
      expect(reviewQcHits).toContain(`domains/review-qc/index.js: ${symbol}`);
      expect(reviewQcHits.some((hit) => hit.startsWith("chunks/") && hit.endsWith(`: ${symbol}`))).toBe(true);
    }

    const workflowResult = runNodeSubprocessWithTrace(
      'await import("@mstar-harness/engine/workflow");',
    );
    expect(workflowResult.exitCode, `stderr:\n${workflowResult.stderr}\nstdout:\n${workflowResult.stdout}`).toBe(0);
    expect(workflowResult.loadedDistFiles).toContain("domains/workflow/index.js");
    expect(workflowResult.loadedDistFiles.some((file) => file.startsWith("chunks/"))).toBe(true);

    const workflowSymbols = [
      "validateCompassFrontmatter",
      "createExecutionWorkflow",
      "validateWorkflowSnapshot",
    ] as const;
    const workflowHits = findForbiddenSymbolMatches(workflowResult.loadedContents, workflowSymbols);
    for (const symbol of workflowSymbols) {
      expect(workflowHits).toContain(`domains/workflow/index.js: ${symbol}`);
      expect(workflowHits.some((hit) => hit.startsWith("chunks/") && hit.endsWith(`: ${symbol}`))).toBe(true);
    }

    const syntheticHits = findForbiddenSymbolMatches(
      [
        {
          file: "synthetic/decl.js",
          text: [
            "function scoreBand2(x) { return x; }",
            "const validateQcReport2 = () => true;",
            "let scanSecrets$1 = () => [];",
            "var validateWorkflowSnapshot$2 = () => ({});",
            "class createExecutionWorkflow3 {}",
            "async function* lintIterationCompass2() {}",
            "function scoreBandHelper() { return 0; }",
          ].join("\n"),
        },
        {
          file: "synthetic/reexport.js",
          text: "export { internalFn as scoreBand, helper as validateQcReport, scoreBandHelper as scoreBandAlias };",
        },
      ],
      [
        "scoreBand",
        "validateQcReport",
        "scanSecrets",
        "validateWorkflowSnapshot",
        "createExecutionWorkflow",
        "lintIterationCompass",
      ],
    );
    expect(syntheticHits).toEqual([
      "synthetic/decl.js: scoreBand",
      "synthetic/decl.js: validateQcReport",
      "synthetic/decl.js: scanSecrets",
      "synthetic/decl.js: validateWorkflowSnapshot",
      "synthetic/decl.js: createExecutionWorkflow",
      "synthetic/decl.js: lintIterationCompass",
      "synthetic/reexport.js: scoreBand",
      "synthetic/reexport.js: validateQcReport",
    ]);
  });
});
