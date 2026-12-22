import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "@mstar-harness/engine/kernel";
import { PLUGIN_VERSION_SHAPE_RE } from "./plugin-version-alignment.js";

export const AGY_BIN = "agy";
export const AGY_PLUGIN_NAME = "morning-star-harness";
export const AGY_INSTALL_HINT =
  "Install the Antigravity CLI (https://antigravity.google), ensure `agy` is on PATH, then re-run init.";

export type AgyCommandRunner = (args: string[]) => string;
export type AgyDoctorResult = { location: string; errors: string[]; notes: string[] };

export function agyPluginsRoot(home: string = os.homedir()): string {
  return path.join(home, ".gemini", "config", "plugins");
}

export function agyAgentsRoot(home: string = os.homedir()): string {
  return path.join(home, ".gemini", "config", "agents");
}

export function agyPluginInstallPath(home: string = os.homedir()): string {
  return path.join(agyPluginsRoot(home), AGY_PLUGIN_NAME);
}

/** Parse `agy plugin list --json` into object entries; malformed output throws. */
export function parseAgyInstalledPlugins(dump: string): Array<Record<string, unknown>> {
  const parsed = JSON.parse(dump) as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

function readAgyManifestVersion(pluginRoot: string): string | null {
  for (const rel of [".antigravity-plugin/plugin.json", "plugin.json", "package.json"]) {
    let raw: string;
    try {
      raw = fs.readFileSync(path.join(pluginRoot, rel), "utf8");
    } catch {
      continue;
    }
    try {
      const parsed = JSON.parse(raw) as { version?: unknown };
      if (typeof parsed.version === "string" && PLUGIN_VERSION_SHAPE_RE.test(parsed.version.trim())) {
        return parsed.version.trim();
      }
    } catch {}
  }
  return null;
}

/** Discover the installed Antigravity CLI plugin version from the plugin root or CLI listing. */
export function detectAgyPluginVersion(
  home: string = os.homedir(),
  runAgy?: AgyCommandRunner,
): string | null {
  if (runAgy !== undefined) {
    try {
      const entries = parseAgyInstalledPlugins(runAgy(["plugin", "list", "--json"]));
      const match = entries.find((entry) => entry.name === AGY_PLUGIN_NAME);
      if (match) {
        const version = typeof match.version === "string" ? match.version.trim() : "";
        if (PLUGIN_VERSION_SHAPE_RE.test(version)) return version;
        if (typeof match.path === "string" && match.path.trim() !== "") {
          const fromPath = readAgyManifestVersion(match.path);
          if (fromPath !== null) return fromPath;
        }
      }
    } catch {}
  }
  return readAgyManifestVersion(agyPluginInstallPath(home));
}

function isAgyAvailable(probe: () => unknown): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

/** Assemble read-only Antigravity CLI doctor findings from the CLI probe and installed plugin tree. */
export function diagnoseAgyHost(
  runAgy: AgyCommandRunner,
  home: string = os.homedir(),
): AgyDoctorResult {
  let location = agyPluginInstallPath(home);
  const errors: string[] = [];
  const notes: string[] = [];

  if (!isAgyAvailable(() => runAgy(["--version"]))) {
    errors.push(`${AGY_BIN} CLI not found on PATH. ${AGY_INSTALL_HINT}`);
    return { location, errors, notes };
  }

  try {
    const entries = parseAgyInstalledPlugins(runAgy(["plugin", "list", "--json"]));
    const entry = entries.find((candidate) => candidate.name === AGY_PLUGIN_NAME);
    if (entry === undefined) {
      errors.push(
        `Plugin ${AGY_PLUGIN_NAME} is not installed in ${AGY_BIN} (run \`mstar init --target agy\`, or \`${AGY_BIN} plugin install https://github.com/btspoony/mstar-harness\`).`,
      );
      return { location, errors, notes };
    }
    if (entry.enabled === false) {
      errors.push(
        `Plugin ${AGY_PLUGIN_NAME} is installed in ${AGY_BIN} but disabled (run \`${AGY_BIN} plugin enable ${AGY_PLUGIN_NAME}\`).`,
      );
    }
    const pluginPath = typeof entry.path === "string" && entry.path.trim() !== "" ? entry.path : location;
    location = pluginPath;
    const agentsDir = path.join(pluginPath, "agents");
    const skillsDir = path.join(pluginPath, "skills");
    const mcpConfig = path.join(pluginPath, "mcp_config.json");
    if (!fs.existsSync(skillsDir)) {
      errors.push(`Missing installed plugin skills directory: ${skillsDir}`);
    }
    if (!fs.existsSync(agentsDir)) {
      errors.push(`Missing installed plugin agents directory: ${agentsDir}`);
    }
    if (!fs.existsSync(mcpConfig)) {
      errors.push(`Missing installed plugin MCP config: ${mcpConfig}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`Could not query ${AGY_BIN} plugin list: ${message}`);
  }

  return { location, errors, notes };
}

function statIfPresent(target: string) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function checkParent(target: string): void {
  const parent = path.dirname(target);
  const stat = statIfPresent(parent);
  if (stat && !stat.isDirectory()) throw new Error(`Agent directory must be a real directory: ${parent}`);
}

function hasExplicitToolsDeclaration(raw: string): boolean {
  const { frontmatter, fenced } = extractFrontmatterAndBody(raw);
  if (!fenced || frontmatter.trim() === "") return false;
  try {
    const parsed = parseDocumentFrontmatter(frontmatter, "agy-agent");
    return Array.isArray(parsed.tools)
      && parsed.tools.length > 0
      && parsed.tools.every((item) => typeof item === "string" && item.trim() !== "");
  } catch {
    return false;
  }
}

/** Validate one installed Antigravity custom agent file (regular file, source parity, explicit tools frontmatter). */
export function validateAgyAgentFile(source: string, target: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target agy --scope ${scope}`;
  try {
    checkParent(target);
    const stat = statIfPresent(target);
    if (!stat) return [`Missing agent file: ${target}. ${hint}`];
    if (stat.isSymbolicLink()) return [`Agent file must not be a symlink: ${target}. ${hint}`];
    if (!stat.isFile()) return [`Agent path must be a regular file: ${target}. Move it aside, then ${hint}`];
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const actual = fs.readFileSync(fd);
      if (!actual.equals(fs.readFileSync(source))) {
        return [`Agent file is stale or customized: ${target}. ${hint} (backs up differing bytes before refresh).`];
      }
      if (!hasExplicitToolsDeclaration(actual.toString("utf8"))) {
        return [`Agent file is missing an explicit tools declaration in frontmatter: ${target}. ${hint}`];
      }
    } finally {
      fs.closeSync(fd);
    }
    return [];
  } catch (error) {
    return [`Could not validate agent file ${target}: ${error instanceof Error ? error.message : String(error)}. ${hint}`];
  }
}

/** Validate every Antigravity custom agent markdown file in `sourceDir` against `targetDir`. */
export function validateAgyAgentFiles(sourceDir: string, targetDir: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target agy --scope ${scope}`;
  let files: string[];
  try {
    const stat = statIfPresent(sourceDir);
    if (!stat) return [`Missing Antigravity agent sources directory: ${sourceDir}. ${hint}`];
    if (!stat.isDirectory()) return [`Antigravity agent sources path must be a directory: ${sourceDir}. ${hint}`];
    files = fs.readdirSync(sourceDir).filter((name) => name.endsWith(".md")).sort();
  } catch (error) {
    return [`Could not read Antigravity agent sources directory ${sourceDir}: ${error instanceof Error ? error.message : String(error)}. ${hint}`];
  }
  if (files.length === 0) {
    return [`No Antigravity agent files found in ${sourceDir}. ${hint}`];
  }
  const errors: string[] = [];
  for (const fileName of files) {
    errors.push(...validateAgyAgentFile(path.join(sourceDir, fileName), path.join(targetDir, fileName), scope));
  }
  return errors;
}
