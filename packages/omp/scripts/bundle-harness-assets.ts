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
import { exposedSkillNames } from "../../cli/src/setup/skill-tiers";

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

// Skills are split by the shared tier SSOT: `skills/` carries the default core
// exposure, `skills-full/` keeps the remaining topic skills readable by path.
if (!fs.existsSync(sourceSkills)) {
  console.error(`bundle-harness-assets: missing skills directory: ${sourceSkills}`);
  process.exit(1);
}
const allSkillNames = fs
  .readdirSync(sourceSkills, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const coreSkillNames = new Set(exposedSkillNames(allSkillNames, "core"));
const coreSkillsTarget = path.join(packageRoot, "skills");
const fullSkillsTarget = path.join(packageRoot, "skills-full");
fs.rmSync(coreSkillsTarget, { recursive: true, force: true });
fs.rmSync(fullSkillsTarget, { recursive: true, force: true });
fs.mkdirSync(coreSkillsTarget, { recursive: true });
fs.mkdirSync(fullSkillsTarget, { recursive: true });
for (const name of allSkillNames) {
  const targetRoot = coreSkillNames.has(name) ? coreSkillsTarget : fullSkillsTarget;
  fs.cpSync(path.join(sourceSkills, name), path.join(targetRoot, name), { recursive: true });
}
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
  `bundle-harness-assets: synced skills (${coreSkillNames.size} core -> skills/, ${allSkillNames.length - coreSkillNames.size} full -> skills-full/), commands/agents -> root mirrors, assets -> assets, plugin.json, mcp.json`,
);
