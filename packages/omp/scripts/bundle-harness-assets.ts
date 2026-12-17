/**
 * Copies repo-root `skills/`, `commands/`, `agents/`, `assets/` and the
 * `.omp-plugin/plugin.json` manifest into this package for npm publish.
 * Run from `packages/omp` via the `build` script (monorepo checkout required).
 *
 * omp discovers plugin surfaces by CONVENTION from the installed package root
 * (`<pkg>/skills/`, `<pkg>/hooks/pre|post/`, `<pkg>/tools/`, `<pkg>/commands/`,
 * `<pkg>/extensions/`), so the package root is the only copy of each asset;
 * the `build` script emits the `hooks/` and `extensions/` bundles there too.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(packageRoot, "..", "..");
const sourceSkills = path.join(repoRoot, "skills");
const sourceCommands = path.join(repoRoot, "commands");
const sourceAgents = path.join(repoRoot, "agents");
const sourceAssets = path.join(repoRoot, "assets");
const sourcePluginManifest = path.join(repoRoot, ".omp-plugin", "plugin.json");
const sourceMcpConfig = path.join(repoRoot, ".omp-plugin", "mcp.json");

function copyTree(label: string, from: string, to: string) {
  if (!fs.existsSync(from)) {
    console.error(`bundle-harness-assets: missing ${label} directory: ${from}`);
    process.exit(1);
  }
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}

copyTree("skills", sourceSkills, path.join(packageRoot, "skills"));
copyTree("commands", sourceCommands, path.join(packageRoot, "commands"));
copyTree("agents", sourceAgents, path.join(packageRoot, "agents"));
copyTree("assets", sourceAssets, path.join(packageRoot, "assets"));

// Package-root plugin.json (Agent Plugins format) — omp link/npm installs
// classify the root by this file; keep `.omp-plugin/plugin.json` as base.
if (!fs.existsSync(sourcePluginManifest)) {
  console.error(`bundle-harness-assets: missing omp plugin manifest: ${sourcePluginManifest}`);
  process.exit(1);
}
fs.copyFileSync(sourcePluginManifest, path.join(packageRoot, "plugin.json"));
if (!fs.existsSync(sourceMcpConfig)) {
  console.error(`bundle-harness-assets: missing omp MCP config: ${sourceMcpConfig}`);
  process.exit(1);
}
fs.copyFileSync(sourceMcpConfig, path.join(packageRoot, "mcp.json"));

console.log(
  `bundle-harness-assets: synced skills/commands/agents -> root mirrors, assets -> assets, plugin.json, mcp.json`,
);
