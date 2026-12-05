import { execFileSync } from "node:child_process";
import { appendFileSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { RELEASE_VERSION_RE } from "./release-surfaces.ts";

const root = resolve(import.meta.dir, "..");
const hostReferences = new Set([
  "skills/mstar-host/references/qoder.md",
  "skills/mstar-host/references/parallel-dispatch.md",
  "skills/mstar-host/references/_shared/host-runtime-contract.md",
  "skills/mstar-host/references/_shared/plan-mode-bridge-core.md",
]);
const explicitFiles = [
  ".qoder-plugin/plugin.json",
  ".qoder-plugin/hooks.json",
  ".qoder-plugin/mcp.json",
  "LICENSE",
];
const hookFiles = ["session-context.mjs", "git-guard.mjs", "mstar-write-gate.mjs"] as const;

function replaceRequired(source: string, pattern: RegExp, replacement: string): string {
  if (!pattern.test(source)) throw new Error("The shared mstar-host skill no longer matches the Qoder package projection; update scripts/package-qoder-plugin.ts.");
  return source.replace(pattern, () => replacement);
}

export function qoderHostSkill(source: string): string {
  let result = replaceRequired(source, /^description: .*$/m, 'description: "Host adapter for Qoder: entry, dispatch, plan mode, parallel dispatch, and skill loading. Read references/qoder.md."');
  result = replaceRequired(result, /## Detect active host\n[\s\S]*?(?=## Parallel dispatch)/, "## Detect active host\n\nThis package targets Qoder. Confirm the session identifies its host as Qoder, then read `references/qoder.md`. Run `mstar host detect --signals qoder` when an engine check is available.\n\n");
  result = replaceRequired(result, /^Cursor routing-eval .*\n\n/m, "");
  result = replaceRequired(result, /## Parallel dispatch\n[\s\S]*?(?=## `\/goal` directive)/, "## Parallel dispatch\n\nQoder uses its native `Agent` tool. Read `references/parallel-dispatch.md` for the shared dispatch contract.\n\n");
  result = replaceRequired(result, /## `\/goal` directive \(host-agnostic\)\n[\s\S]*?(?=## Phase-transition todo refresh)/, "## `/goal` directive (host-agnostic)\n\nWhen Qoder exposes `/goal`, set the goal to running the complete flow to the end, never a sub-stage.\n\n");
  result = replaceRequired(result, /## Phase-transition todo refresh \(host-agnostic\)\n[\s\S]*?(?=## Host hooks \(anchor contract\))/, "## Phase-transition todo refresh (host-agnostic)\n\nAt each phase transition, refresh session todos from ACTIVE execution rows and authored plan evidence. Todos are a projection, not state authority.\n\n");
  result = replaceRequired(result, /## Host hooks \(anchor contract\)\n[\s\S]*?(?=## Resolve loaded skill root)/, "## Host hooks (anchor contract)\n\nQoder declares no native host-hook action. At each shared anchor, perform the shared lifecycle step and do not invent a host call.\n\n");
  result = replaceRequired(result, /## Resolve loaded skill root\n[\s\S]*?(?=## Conflict order)/, "## Resolve loaded skill root\n\nUse the plugin-qualified skill name `morning-star-harness:<name>`. Resolve reference files relative to the installed plugin's `skills/<name>/`, not the consumer workspace. Run `mstar host skill-root --host qoder --skill <name>` for the plugin-relative fallback.\n\n");
  result = replaceRequired(result, /^按 `## Default path` 执行：.*$/m, "按 `## Default path` 执行：确认 Qoder 宿主 → 读 `references/qoder.md`（计划模式另读共享 bridge）→ 按 entry contract 的 Boot 链加载 → 执行并以证据收尾。");
  result = replaceRequired(result, /^- 各宿主适配细则 →.*$/m, "- Qoder 宿主适配 → `references/qoder.md`；计划模式另读 `references/_shared/plan-mode-bridge-core.md`");
  result = replaceRequired(result, /^- 需要并行派发、goal\/todo、host hooks 或 skill root 时打开 →.*$/m, "- Qoder 并行派发 → `references/parallel-dispatch.md`");
  return result;
}

export function qoderSkillDocument(file: string, source: string): string {
  let result = file === "skills/mstar-host/SKILL.md" ? qoderHostSkill(source) : source;
  result = result.replace(/^> \*\*On dsh:\*\*.*\n+/gm, "").replace(/^- \*\*On dsh（HARD）.*\n/gm, "");
  result = result.replace(/\(detect; `mstar-host\/references\/opencode\.md` \| `mstar-host\/references\/cursor\.md` \| `mstar-host\/references\/codex\.md`\)/g, "(detect; `mstar-host/references/qoder.md`)");
  if (file === "skills/mstar-harness-core/SKILL.md") {
    result = replaceRequired(result, /^\| `mstar-host` \| .*$/m, "| `mstar-host` | Qoder 宿主适配（`mstar-host/references/qoder.md` / `parallel-dispatch.md`） |");
  } else if (file === "skills/mstar-roles/references/project-manager.md") {
    result = replaceRequired(result, /^\| Iteration lifecycle \|.*$/m, "| Iteration lifecycle | `mstar-iteration` |");
    result = replaceRequired(result, /^\| Host-hook anchor \|.*$/m, "| Host-hook anchor | Qoder declares no native host-hook action. |");
  } else if (file === "skills/mstar-roles/references/project-manager/operating-contract.md") {
    result = result.replace(" (dsh Agent Teams board protocol → **`mstar-host`** → `mstar-host/references/dsh-agent-teams.md`)", "");
  } else if (file === "skills/mstar-iteration/references/phase-1-prepare.md") {
    result = replaceRequired(result, /托管宿主 omp 用[^\n]*?；席位取得后/, "Qoder 使用 `mstar plan bind --workflow <id>`（形状 → **`mstar-use-cli`** `mstar-use-cli/references/plan-and-workflow.md`）；席位取得后");
  } else if (file === "skills/mstar-sdd/references/sticky-implementer-session.md") {
    result = replaceRequired(result, /^SSOT for mode selection and host resume.*$/m, "SSOT for mode selection and host resume → this file. Per-task artifacts → **`file-handoffs.md`**.");
    result = replaceRequired(result, /^`host` names the host.*$/m, "`host` names the host the ledger belongs to; `host_agent_id` identifies the session a supported resume would address.");
    result = replaceRequired(result, /^- Host does not support resume.*$/m, "- Host does not support resume → use **micro-batch** or `fresh`");
    result = replaceRequired(result, /## Host mapping\n[\s\S]*?(?=## PM NEVER)/, "## Host mapping\n\nFor Qoder, use `fresh` or micro-batch when the current session exposes no supported resume operation.\n\n");
    result = result.replace('"host": "cursor"', '"host": "qoder"');
  } else if (file === "skills/mstar-host/references/parallel-dispatch.md") {
    result = replaceRequired(result, /^Shared PM dispatch contract .*$/m, "Qoder PM dispatch uses the native `Agent` tool; process SSOT is `mstar-dispatch-gates`.");
    result = replaceRequired(result, /^1\. Finalize all `N` Assignment payloads.*$/m, "1. Finalize all `N` Assignment payloads; set `subagent_type` to the plugin-qualified role when available, or the documented generic fallback.");
    result = replaceRequired(result, /^3\. Issue \*\*`N` host invocations first\*\*.*$/m, "3. Issue **N `Agent` calls** with one role-bound Assignment per call. For parallel work, put all N calls in one assistant message when the host allows.");
    result = replaceRequired(result, /^- \*\*Per-item field completeness.*$/m, "- **Per-item field completeness:** each invocation carries `subagent_type`, using the plugin-qualified role or the documented generic fallback, and a role-bound prompt. A missing field is dispatch incomplete even at N=1.");
    result = replaceRequired(result, /^4\. \*\*Each\*\* invocation carries.*$/m, "4. **Each** invocation carries `subagent_type` and a role-bound prompt, using the plugin-qualified role or the documented generic fallback?");
  } else if (file === "skills/mstar-host/references/_shared/plan-mode-bridge-core.md") {
    result = replaceRequired(result, /^Each per-host bridge .*$/m, "Qoder Plan mode reads this core through `references/qoder.md` and follows its actual session permissions.");
  } else if (file === "skills/mstar-audit/references/codebase-audit.md") {
    result = replaceRequired(result, /^- For the security category .*$/m, "- For the security category (or a security cluster), also give the **absolute path** to `references/security-review.md` alongside the playbook path. Include short **must check** and **not evidence** lists derived from those references.");
  } else if (file === "skills/mstar-issue-mirror/SKILL.md") {
    result = replaceRequired(result, /^- No Linear tools → DSH:.*$/m, "- No Linear tools → configure the host's Linear MCP server and its authorization. Details → References.");
    result = replaceRequired(result, /^- Open when the host's Linear tool set.*$/m, "- Open when the host's Linear tool set must be configured or a mirror run reports no `mcp__linear__*` tools: `references/linear-mcp.md`");
  } else if (file === "skills/mstar-issue-mirror/references/linear-mcp.md") {
    result = replaceRequired(result, /\n## DSH specifics\n[\s\S]*$/, "\n");
  } else if (file === "skills/mstar-remote-collaboration/SKILL.md") {
    result = result.replace("that server, its auth and the DSH `linear-mcp` row must be configured", "the Linear server and its authorization must be configured");
  } else if (file === "skills/mstar-pr-loop/references/terminal-agent-channel.md") {
    result = replaceRequired(result, /## Agent target mapping\n[\s\S]*?(?=## Carrier adapters)/, "## Agent target mapping\n\nUse a Qoder-compatible target only when the loaded carrier exposes it. If none is available, report that the external review-seat channel is unavailable and use the ordinary in-session path. Never guess a target.\n\n");
  } else if (file === "skills/mstar-audit/references/pr-review.md") {
    result = result.replace(" (omp: the seat's card / `read agent://<id>`; a result that already reached the main agent is a completion whatever the card says)", " (a result that reached the main agent is complete)");
    result = replaceRequired(result, /^\*\*Host difference\*\* — nudging needs .*$/m, "**Host difference** — nudge a running seat only when the current Qoder session exposes a supported message operation. Otherwise keep the tier, shared cap and remaining budget in the dispatch prompt, and read overrun declarations from the returned result.");
  } else if (file === "skills/mstar-audit/references/command-entries/amazing-pr-review.md") {
    result = result.replace("; on dsh, the `deep` tier's seats run the native `workflow` script `mstar-pr-seats` → `mstar-host/references/dsh-workflow-scripts.md` §3", "");
  } else if (file === "skills/mstar-iteration/references/pr-helper-discovery.md") {
    result = replaceRequired(result, /^\| `babysit` \/ `\*-babysit` \|.*$/m, "| `babysit` / `*-babysit` | Discover available skills by name through the Qoder session. |");
    result = replaceRequired(result, /^\| `greploop`（optional） \|.*$/m, "| `greploop`（optional） | Discover by name through the Qoder session; only adopt when the repo uses Greptile / has greploop. |");
  } else if (file === "skills/mstar-branch-worktree/references/l1-refusal-diagnostics.md") {
    result = result.replace("CLI / dsh / omp", "CLI").replace("CLI, dsh, and omp share", "The CLI reports").replace("They fail closed", "These checks fail closed");
  } else if (file === "skills/mstar-branch-worktree/SKILL.md") {
    result = result.replace("**不**用于约束 `~/.config/opencode/` 全局配置目录（该目录对 agent 只读；落盘仅由用户执行）。", "宿主全局配置不属于业务仓库写入范围。");
    result = result.replace("同一个控制域写入 validator 也在共享宿主 dispatch 门禁（`composeDispatchGate`，OpenCode v2 / dsh / omp 的 hard enforcement）内运行", "当前宿主若提供 dispatch 门禁，同一个控制域写入 validator 也可由该门禁执行");
    result = result.replace("across CLI/dsh/omp; engine vs host seam", "CLI; engine vs host seam");
  } else if (file === "skills/mstar-dispatch-gates/SKILL.md") {
    result = result.replace("同一核验在共享宿主 dispatch 门禁（OpenCode v2 / dsh / omp 的 hard enforcement）内运行", "当前宿主若提供 dispatch 门禁，同一核验也可由该门禁执行");
  } else if (file === "skills/mstar-skill-authoring/SKILL.md") {
    result = result.replace("（omp / Cursor / Codex / Claude Code 等）", "（Qoder）").replace("（omp `skill://`、各宿主插件挂载等）", "（Qoder 插件挂载）");
  } else if (file === "skills/mstar-conventions/references/path-resolution.md") {
    result = result.replace("（CLI=git top-level，非 git=start 自身；dsh=会话工作区）", "（CLI=git top-level，非 git=start 自身）");
  } else if (file === "skills/mstar-conventions/references/effort-estimation.md") {
    result = result.replace("OpenCode / Cursor 等", "Qoder");
  } else if (file === "skills/mstar-artifacts/references/status-and-residuals.md") {
    result = result.replace("dsh-derived findings map their keys per the engine-residual validation verification spec §5; dsh keys never enter the schema.", "Imported findings map their keys per the engine-residual validation verification spec §5; source-specific keys never enter the schema.");
  } else if (file === "skills/mstar-project-governance/references/migration-source-shapes.md") {
    result = result.replace("dsh-derived finding keys were mapped before validation; they never entered the schema.", "Imported finding keys were mapped before validation; source-specific keys never entered the schema.");
  }
  if (file.startsWith("skills/mstar-sdd/references/") && file.endsWith("-prompt.md")) {
    result = result.replace(/^.*# omp: agent = .*\n/gm, "                                      # Qoder: use the plugin-qualified role or documented generic fallback\n");
    result = result.replace(/# omp agent \/ Cursor subagent_type \/ OpenCode subagent → mstar-host C5/g, "# Qoder Agent subagent_type → mstar-host");
    result = result.replace(/# omp\/Cursor name/g, "# task label");
  }
  const foreignReference = /(?:mstar-host\/)?references\/(?:agy|codex|cursor|devin|dsh|kimi|omp|opencode|zcode)(?:[-\w]*)?\.md/i.exec(result);
  if (foreignReference) throw new Error(`Qoder package has an unavailable host reference in ${file}: ${foreignReference[0]}. Update its package projection and retry.`);
  const otherHost = /\b(?:agy|opencode|dsh|codex|zcode|kimi|devin|omp|antigravity)\b/i.exec(result)
    ?? /\bCursor\b|(?:~\/|\/)\.cursor\//.exec(result);
  if (otherHost) throw new Error(`Qoder package contains another host in ${file}: ${otherHost[0]}. Update its package projection and retry.`);
  return result;
}

export function packageQoderHooks(content: string): string {
  const config = JSON.parse(content) as { hooks: Record<string, Array<{ hooks: Array<{ type: string; command: string }> }>> };
  const seen = new Set<string>();
  for (const groups of Object.values(config.hooks)) {
    for (const group of groups) {
      for (const hook of group.hooks) {
        const match = /\$\{QODER_PLUGIN_ROOT\}\/\.qoder-plugin\/hooks\/([\w.-]+\.mjs)/.exec(hook.command);
        if (hook.type !== "command" || !match || !hookFiles.includes(match[1] as (typeof hookFiles)[number])) {
          throw new Error("Qoder hook does not name a supported shared bundle; update .qoder-plugin/hooks.json and its package projection.");
        }
        seen.add(match[1]!);
      }
    }
  }
  if (hookFiles.some((file) => !seen.has(file))) throw new Error("Qoder hooks are missing a required bundle; update .qoder-plugin/hooks.json and retry.");
  return `${JSON.stringify(config, null, 2)}\n`;
}

export function pinQoderMcp(content: string, version: string): string {
  const mcp = JSON.parse(content) as { mcpServers?: Record<string, { args?: string[] }> };
  const args = mcp.mcpServers?.["morning-star"]?.args;
  const cliIndex = args?.indexOf("@mstar-harness/cli") ?? -1;
  if (!args || cliIndex < 0) throw new Error("The Qoder MCP config does not declare @mstar-harness/cli; repair .qoder-plugin/mcp.json and retry.");
  args[cliIndex] = `@mstar-harness/cli@${version}`;
  return `${JSON.stringify(mcp, null, 2)}\n`;
}

export function isQoderSharedFile(file: string): boolean {
  const parts = file.split("/");
  if (!parts.every((part) => part !== "" && part !== ".." && !part.startsWith("."))) return false;
  if (parts.some((part) => /^(node_modules|__macosx|cache|logs)$/i.test(part))) return false;
  if (/(?:^|\/)(?:credentials?|secrets?)(?:[./]|$)|(?:^|\/)id_(?:rsa|ed25519)(?:\.|$)|\.(?:env|log|pem|key)$/i.test(file)) return false;
  return !file.startsWith("skills/mstar-host/references/") || hostReferences.has(file);
}

function trackedPluginFiles(): string[] {
  const output = execFileSync("git", ["ls-files", "-z", "--", "skills", "commands", "agents"], { cwd: root, encoding: "utf8" });
  return output.split("\0").filter(Boolean).filter(isQoderSharedFile);
}

export function packageQoderPlugin(outputDir: string): string {
  const manifest = JSON.parse(readFileSync(join(root, ".qoder-plugin/plugin.json"), "utf8")) as { name?: string; version?: string; hooks?: string; mcpServers?: string };
  const rootPackage = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: string; version?: string };
  const engine = JSON.parse(readFileSync(join(root, "packages/engine/package.json"), "utf8")) as { engines?: { node?: string } };
  if (manifest.name !== "morning-star-harness" || !manifest.version || !RELEASE_VERSION_RE.test(manifest.version) || manifest.version !== rootPackage.version) {
    throw new Error("Qoder plugin name or version is invalid or differs from package.json; align the release surfaces before packaging.");
  }
  if (rootPackage.name !== "morning-star" || !engine.engines?.node?.trim()) {
    throw new Error("The runtime package name or Node floor is missing; fix package.json or packages/engine/package.json before packaging.");
  }
  mkdirSync(outputDir, { recursive: true });
  const destination = resolve(outputDir, `morning-star-harness-qoder-v${manifest.version}.zip`);
  const temp = mkdtempSync(join(resolve(outputDir), ".qoder-package-"));
  const stage = join(temp, "plugin");
  mkdirSync(stage);
  try {
    for (const file of [...explicitFiles, ...trackedPluginFiles()]) {
      const from = join(root, file);
      if (!lstatSync(from).isFile()) throw new Error(`Qoder package input is not a regular file: ${file}`);
      const to = join(stage, file);
      mkdirSync(dirname(to), { recursive: true });
      if (file.startsWith("skills/") && file.endsWith(".md")) writeFileSync(to, qoderSkillDocument(file, readFileSync(from, "utf8")));
      else copyFileSync(from, to);
    }
    copyFileSync(join(root, ".qoder-plugin/README.md"), join(stage, "README.md"));
    writeFileSync(join(stage, "package.json"), `${JSON.stringify({ name: rootPackage.name, version: rootPackage.version, engines: { node: engine.engines.node } }, null, 2)}\n`);
    const hookDir = join(stage, ".qoder-plugin/hooks");
    mkdirSync(hookDir, { recursive: true });
    for (const file of hookFiles) copyFileSync(join(root, "hooks", file), join(hookDir, file));
    const hooksPath = join(stage, ".qoder-plugin/hooks.json");
    writeFileSync(hooksPath, packageQoderHooks(readFileSync(hooksPath, "utf8")));
    const mcpPath = join(stage, ".qoder-plugin/mcp.json");
    writeFileSync(mcpPath, pinQoderMcp(readFileSync(mcpPath, "utf8"), manifest.version));
    for (const component of [manifest.hooks, manifest.mcpServers]) {
      if (!component) throw new Error("Qoder manifest must declare its hooks and MCP configuration.");
      const target = resolve(stage, component);
      if (!target.startsWith(stage + sep) || !lstatSync(target).isFile()) throw new Error(`Qoder plugin component is missing or outside the package: ${component}`);
    }
    const archive = join(temp, basename(destination));
    execFileSync("zip", ["-q", "-r", archive, ".qoder-plugin", "skills", "commands", "agents", "package.json", "README.md", "LICENSE"], { cwd: stage, stdio: "pipe" });
    if (statSync(archive).size > 20_000_000) throw new Error("Qoder plugin ZIP exceeds 20 MB; reduce the package contents and retry.");
    try {
      copyFileSync(archive, destination, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`Output already exists: ${destination}. Remove that generated ZIP or choose a different output directory and retry.`);
      throw error;
    }
    return destination;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2).filter((arg) => arg !== "--");
    const archive = packageQoderPlugin(resolve(args[0] ?? join(root, ".tmp")));
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `archive=${archive}\n`);
    console.log(archive);
  } catch (error) {
    console.error(`Qoder packaging failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
