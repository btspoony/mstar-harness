import { dirname, join } from "node:path";
import type { StoreContext } from "./contracts.js";
import { mainWorktreeRoot, realpathNearest } from "./git-probe.js";
import {
  resolveIterationDir,
  resolveKnowledgeDir,
  resolvePlanDir,
  resolveSpecsDir,
  resolveTrackedResultDir,
  storeDbPath,
} from "./path.js";

/** Every root family a store context resolves. */
export type StoreRootKind = "repository" | "harness" | "plans" | "iterations" | "specs" | "knowledge" | "projects";

export const STORE_ROOT_KINDS: Record<StoreRootKind, true> = {
  repository: true,
  harness: true,
  plans: true,
  iterations: true,
  specs: true,
  knowledge: true,
  projects: true,
};

/** Resolve the directory corresponding to `rootKind` for `context`. */
export function storeRootDir(context: StoreContext, rootKind: StoreRootKind): string {
  const harness = dirname(storeDbPath(context));
  const mainRoot = dirname(harness);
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
    case "specs":
      return context.checkoutRoot === undefined
        ? resolveSpecsDir(harness, { create: false, repoRoot })
        : resolveTrackedResultDir(context.checkoutRoot, harness, "specsDir");
    case "knowledge":
      return context.checkoutRoot === undefined
        ? resolveKnowledgeDir(harness, { create: false, repoRoot })
        : resolveTrackedResultDir(context.checkoutRoot, harness, "knowledgeDir");
    case "projects":
      // Legacy v1-v11 migration-source root; the live project layout is retired. see docs/migration-6.0.md
      return join(harness, "projects");
  }
}
