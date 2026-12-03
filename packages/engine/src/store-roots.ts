/**
 * store-roots.ts -- the store context's layout roots.
 *
 * One resolver per root family, shared by the modules that read a document or
 * register location relative to the harness. Roots follow the same rules the
 * catalog resolver used: tracked results follow the caller's checkout, the
 * repository root is the main worktree that owns the harness, and resolving a
 * location never creates it.
 */
import { dirname } from "node:path";
import { mainWorktreeRoot, realpathNearest } from "./git-probe.js";
import {
  resolveIterationDir,
  resolveKnowledgeDir,
  resolvePlanDir,
  resolveProjectDir,
  resolveSpecsDir,
  resolveTrackedResultDir,
} from "./path.js";
import { storeDbPath, type StoreContext } from "./store-db.js";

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

export function storeRootDir(context: StoreContext, rootKind: StoreRootKind): string {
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
    // `create: false` -- resolving a location never creates a dir.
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
