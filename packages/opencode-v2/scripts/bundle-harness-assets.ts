/**
 * Copies repo-root `skills/`, `agents/`, and `commands/` into this package for npm publish,
 * splits skills by the shared tier SSOT (`harness-skills/` default core, `harness-skills-full/`
 * full-only topic skills readable by path), then merges this package's OpenCode-V2-only
 * `agents/` overlays into `harness-agents/`.
 * Run from `packages/opencode-v2` via the `bundle-assets` script (monorepo checkout required).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exposedSkillNames } from "../../cli/src/setup/skill-tiers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const packageRoot = path.resolve(__dirname, "..");
export const repoRoot = path.resolve(packageRoot, "..", "..");
export const sourceSkills = path.join(repoRoot, "skills");
export const sourceAgents = path.join(repoRoot, "agents");
export const sourceCommands = path.join(repoRoot, "commands");
export const sourceOpenCodeAgents = path.join(packageRoot, "agents");
export const destSkills = path.join(packageRoot, "harness-skills");
export const destFullSkills = path.join(packageRoot, "harness-skills-full");
export const destAgents = path.join(packageRoot, "harness-agents");
export const destCommands = path.join(packageRoot, "harness-commands");

export function copyTree(label: string, from: string, to: string) {
  if (!fs.existsSync(from)) {
    console.error(`bundle-harness-assets: missing ${label} directory: ${from}`);
    process.exit(1);
  }
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(from, to, { recursive: true });
}

/** Overlay merge: copies `from` on top of `to` without clearing it first. */
export function mergeTree(label: string, from: string, to: string) {
  if (!fs.existsSync(from)) {
    console.error(`bundle-harness-assets: missing ${label} directory: ${from}`);
    process.exit(1);
  }
  fs.cpSync(from, to, { recursive: true });
}

// Run only when executed directly (`bun run bundle-assets`): the sync only
// runs under `import.meta.main`, so tests can import this module side-effect
// free (same seam as the packages/dsh bundle-assets script).
if (import.meta.main) {
  // Skills are split by the shared tier SSOT: `harness-skills/` carries the
  // default core exposure, `harness-skills-full/` keeps the remaining topic
  // skills packaged and readable by path.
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
  fs.rmSync(destSkills, { recursive: true, force: true });
  fs.rmSync(destFullSkills, { recursive: true, force: true });
  fs.mkdirSync(destSkills, { recursive: true });
  fs.mkdirSync(destFullSkills, { recursive: true });
  for (const name of allSkillNames) {
    const targetRoot = coreSkillNames.has(name) ? destSkills : destFullSkills;
    fs.cpSync(path.join(sourceSkills, name), path.join(targetRoot, name), { recursive: true });
  }
  copyTree("agents", sourceAgents, destAgents);
  // The single primary overlay (`mode: primary` orchestrator.md) is OpenCode-only —
  // repo-root agents/ is the cross-host subagent surface and must not carry it.
  // see skills/mstar-harness-core/references/entry-contract.md
  mergeTree("opencode-v2-agents", sourceOpenCodeAgents, destAgents);
  copyTree("commands", sourceCommands, destCommands);
  console.log(`bundle-harness-assets: synced skills (${coreSkillNames.size} core -> ${destSkills}, ${allSkillNames.length - coreSkillNames.size} full -> ${destFullSkills}), agents -> ${destAgents} (+ OpenCode-V2-only overlays), commands -> ${destCommands}`);
}
