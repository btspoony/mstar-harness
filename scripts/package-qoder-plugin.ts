import { execFileSync } from "node:child_process";
import { appendFileSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { HOST_IDS } from "../packages/engine/src/kernel/host.ts";
import { HOOK_ENTRIES } from "./build-zcode-hooks.ts";
import { RELEASE_VERSION_RE } from "./release-surfaces.ts";

const root = resolve(import.meta.dir, "..");
const hostReferences = new Set([
  "skills/mstar-host/references/hosts/qoder.md",
  "skills/mstar-host/references/capability-protocol.md",
  "skills/mstar-host/references/enforcement-matrix.md",
  "skills/mstar-host/references/run-origin-disclosure.md",
  "skills/mstar-host/references/plan-mode-bridge.md",
]);
const explicitFiles = [
  ".qoder-plugin/plugin.json",
  ".qoder-plugin/hooks.json",
  ".qoder-plugin/mcp.json",
  "LICENSE",
];
export const hookFiles: readonly string[] = HOOK_ENTRIES.map((entry) => basename(entry.outfile));
// see packages/engine/src/kernel/host.ts — derive foreign-host guards from HOST_IDS so newly registered hosts are rejected automatically while qoder stays allowed in its own package.
const foreignHostIds = HOST_IDS.filter((id) => id !== "qoder");
const caseSensitiveHostPatterns: Partial<Record<(typeof HOST_IDS)[number], string>> = {
  claude: "Claude|claude",
  cursor: "Cursor",
};
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const FOREIGN_HOST_REFERENCE_RE = new RegExp(
  `(?:mstar-host\\/)?references\\/(?:hosts\\/)?(?:${foreignHostIds.map(escapeRegExp).join("|")})(?:[-\\w]*)?\\.md`,
  "i",
);
const caseInsensitiveHostPatterns = [
  ...foreignHostIds.filter((id) => !(id in caseSensitiveHostPatterns)),
  "antigravity",
].map(escapeRegExp);
const caseSensitivePatterns = foreignHostIds.flatMap((id) => {
  const pattern = caseSensitiveHostPatterns[id];
  return pattern ? [pattern] : [];
});
export const FOREIGN_HOST_NAME_RE = new RegExp(`\\b(?:${caseInsensitiveHostPatterns.join("|")})\\b`, "i");
// see scripts/package-qoder-plugin.test.ts — case-sensitive on Claude/claude and Cursor so uppercase CLAUDE.md/AGENTS/CLAUDE filenames and lowercase "database cursor" prose stay permitted.
export const FOREIGN_HOST_SENSITIVE_RE = new RegExp(
  `\\b(?:${caseSensitivePatterns.join("|")})\\b|(?:~\\/|\\/)\\.(?:claude|cursor)\\/`,
);

function replaceRequired(source: string, pattern: RegExp, replacement: string): string {
  if (!pattern.test(source)) throw new Error("The shared mstar-host skill no longer matches the Qoder package projection; update scripts/package-qoder-plugin.ts.");
  return source.replace(pattern, () => replacement);
}

/**
 * Keep only the Qoder row of the enforcement matrix so foreign host names
 * never enter the packaged Qoder plugin.
 */
export function qoderEnforcementMatrix(source: string): string {
  const lines = source.split(/\r?\n/);
  const headerIdx = lines.findIndex((line) => line.startsWith("| Host / Surface |"));
  const qoderRow = lines.find((line) => line.startsWith("| `qoder` |"));
  if (headerIdx < 0 || !lines[headerIdx + 1] || !qoderRow) {
    throw new Error("The shared enforcement matrix no longer matches the Qoder package projection; update scripts/package-qoder-plugin.ts.");
  }
  return `${lines.slice(0, headerIdx + 2).join("\n")}\n${qoderRow}\n`;
}

/**
 * Keep only the CLI child and Qoder rows of the run-origin disclosure table
 * so foreign host names never enter the packaged Qoder plugin.
 */
export function qoderRunOriginDisclosure(source: string): string {
  const lines = source.split(/\r?\n/);
  const headerIdx = lines.findIndex((line) => line.startsWith("| Entry |"));
  const cliRow = lines.find((line) => line.startsWith("| CLI child "));
  const qoderRow = lines.find((line) => line.startsWith("| `qoder` |"));
  if (headerIdx < 0 || !lines[headerIdx + 1] || !cliRow || !qoderRow) {
    throw new Error("The shared run-origin disclosure table no longer matches the Qoder package projection; update scripts/package-qoder-plugin.ts.");
  }
  const preamble = "Hosted-subagent adapters inject no `MSTAR_RUN_ORIGIN` and measure no elapsed; Qoder declares remaining capacity unsupported. Plan resume stays lead-side CLI, host session resume is separate, and `unverified` means no observed host fact.";
  return `${lines[0]}\n\n${preamble}\n\n${lines[headerIdx]}\n${lines[headerIdx + 1]}\n${cliRow}\n${qoderRow}\n`;
}

function engineNodeFloor(): string {
  const engine = JSON.parse(readFileSync(join(root, "packages/engine/package.json"), "utf8")) as { engines?: { node?: string } };
  const floor = engine.engines?.node?.trim();
  if (!floor) throw new Error("The runtime Node floor is missing; fix packages/engine/package.json before packaging.");
  return floor;
}

function qoderCapabilityProtocolLines(nodeFloor: string): string[] {
  return [
    "Inspect live session tools and schemas rather than relying on static tool lists:",
    "",
    "1. **Delegation & Role Binding:** Treat the live `Agent` schema as SSOT and build every call **envelope-first**. Set `subagent_type` to `morning-star-harness:<role-id>` when listed, else `general-purpose` plus **C5b prompt binding** (YAML front matter `execute_as: <role-id>`, `Act as <role-id>`, and the `mstar-roles` + reference + topic load list). Enforce `1 Assignment ⇒ 1 invoke` (paste-only `## Assignment` starts nothing). For `N >= 2` independent seats, complete prerequisite reads first, then emit all `N` invocations in one message when allowed. A call omitting its role field (including sequential `N=1` Review-&-Edit turns) is incomplete dispatch. Prefer the live host-native invoke tool (`Agent`) for leaf seats, overriding external mux/terminal hints; use an available external carrier only if no native invoke tool exists or a standalone long-lived/cross-session run is required, and return `Blocked` only when neither exists unless the user explicitly overrides for this turn. Caller-scoped anti-recursion stays prompt-level (→ `mstar-dispatch-gates`).",
    "2. **Clarify:** Use `AskUserQuestion` when available; otherwise ask concise Markdown questions after codebase exploration cannot resolve the ambiguity. Plan approval uses `ExitPlanMode`, never a casual clarify prompt.",
    "3. **Plan & `/goal` Projections (No Host Todo Tools):** Do **not** invoke host Todo tools; track progress in Morning Star's own `{HARNESS_DIR}/store.db`, `{PLAN_DIR}`, and `{SDD_DIR}/progress.md`. Host session plans and `/goal` directives are UX projections only, so `store.db` and `{PLAN_DIR}` remain SSOT and host approval is not harness `Done`. Whenever `/goal` exists, bind its objective to the full lifecycle (`pm-iteration` entry lifecycle or full `per-plan → delivery`), never a sub-stage, and sync changes to the SSOT plan in the same round. When Plan mode is active, load `references/plan-mode-bridge.md`.",
    "4. **Host Hooks (Anchor Contract):** Shared lifecycle skills declare four frozen host-agnostic anchors (`direction-lock`, `phase-1-lock`, `phase-2-entry`, `rescheduling-trigger`) via `<!-- host-hook: <anchor> -->` markers inside `skills/mstar-iteration/`. Qoder declares no native host-hook tool, so treat each anchor as a no-op without inventing calls. **Shared-text boundary:** files outside `mstar-host` and canonical commands use capability wording rather than host names, tool names, field names, or extension filenames.",
    `5. **Skill Root, Runtime & Install:** Resolve skill assets by plugin-qualified skill name (\`morning-star-harness:<name>\` → \`./skills/<name>/references/...\`), or via \`mstar host skill-root --host qoder --skill <name>\` (\`resolveSkillRoot\`), rather than reading \`skills/<name>/...\` from a consumer app cwd. Store-backed Node entrypoints require Node \`${nodeFloor}\` with native \`node:sqlite\`; MCP launches via \`npx @mstar-harness/cli mcp\`; install, upgrade, and uninstall belong to Qoder's plugin manager (\`qoder plugins install <directory>\` / \`qoder plugins uninstall morning-star-harness\`, or **Extensions → Plugins** in Qoder Desktop), \`INSTALL.md\`, and package \`README.md\`; run \`mstar host detect --signals qoder\` to confirm host detection. Where no host-native execution seat exists, coordinated writes use the shared CLI or MCP under an independently acquired execution identity (→ \`mstar-use-cli/references/plan-and-workflow.md\`).`,
  ];
}

/**
 * Project the shared capability protocol down to Qoder while preserving the
 * canonical command-text fallback section verbatim.
 */
export function qoderCapabilityProtocol(source: string, nodeFloor: string = engineNodeFloor()): string {
  const header = "# Host Runtime Capability Protocol";
  const fallbackMatch = /## Command text fallback\n[\s\S]*?(?=## Detection order rationale)/.exec(source);
  const hasFiveSlots = /## Five Runtime Capability Protocol slots\n/.test(source);
  if (!source.startsWith(`${header}\n`) || !fallbackMatch || !hasFiveSlots) {
    throw new Error("The shared capability protocol no longer matches the Qoder package projection; update scripts/package-qoder-plugin.ts.");
  }
  return [
    header,
    "",
    "Detailed protocol behind `mstar-host/SKILL.md` § Load Order, § Detect active host, and § Runtime Capability Protocol. Process gates, state authority, and role selection stay in `mstar-harness-core` and topic `mstar-*` skills.",
    "",
    fallbackMatch[0].trimEnd(),
    "",
    "## Detection order rationale",
    "",
    "This package targets Qoder; confirm the session identifies its host as Qoder, then read `references/hosts/qoder.md`.",
    "",
    "## Five Runtime Capability Protocol slots",
    "",
    ...qoderCapabilityProtocolLines(nodeFloor),
    "",
  ].join("\n");
}

export function qoderHostSkill(source: string, nodeFloor: string = engineNodeFloor()): string {
  let result = replaceRequired(source, /^description: .*$/m, 'description: "Host capability and entry adapter for Qoder. Read references/hosts/qoder.md."');
  result = replaceRequired(result, /## Detect active host\n[\s\S]*?(?=## Runtime Capability Protocol)/, "## Detect active host\n\nThis package targets Qoder. Confirm the session identifies its host as Qoder, then read `references/hosts/qoder.md`. Run `mstar host detect --signals qoder` when an engine check is available.\n\n");
  result = replaceRequired(
    result,
    /## Runtime Capability Protocol\n[\s\S]*?(?=## Decision Rules)/,
    [
      "## Runtime Capability Protocol",
      "",
      ...qoderCapabilityProtocolLines(nodeFloor),
      "",
      "",
    ].join("\n"),
  );
  if (!result.includes("references/hosts/<host>.md")) {
    throw new Error("The shared mstar-host skill no longer matches the Qoder package projection; update scripts/package-qoder-plugin.ts.");
  }
  result = result.replaceAll("references/hosts/<host>.md", "references/hosts/qoder.md");
  result = replaceRequired(result, /^\| Operating in any host Plan mode .*$/m, "| Operating in Qoder Plan mode (`EnterPlanMode` / `ExitPlanMode`), including `mstar-iteration` Phase 1 | `references/plan-mode-bridge.md` |");
  return result;
}

export function qoderSkillDocument(file: string, source: string, nodeFloor?: string): string {
  let result = file === "skills/mstar-host/SKILL.md"
    ? qoderHostSkill(source, nodeFloor)
    : file === "skills/mstar-host/references/capability-protocol.md"
      ? qoderCapabilityProtocol(source, nodeFloor)
      : file === "skills/mstar-host/references/enforcement-matrix.md"
        ? qoderEnforcementMatrix(source)
        : file === "skills/mstar-host/references/run-origin-disclosure.md"
          ? qoderRunOriginDisclosure(source)
          : source;
  result = result.replace(/^> \*\*On dsh:\*\*.*\n+/gm, "").replace(/^- \*\*On dsh（HARD）.*\n/gm, "");
  result = result.replace(/\(detect; `mstar-host\/references\/hosts\/<host>\.md`\)/g, "(detect; `mstar-host/references/hosts/qoder.md`)");
  if (file === "skills/mstar-harness-core/SKILL.md") {
    result = replaceRequired(result, /^\| `mstar-host` \| .*$/m, "| `mstar-host` | Qoder 宿主适配（`mstar-host/references/hosts/qoder.md` / `plan-mode-bridge.md`） |");
  } else if (file === "skills/pm/SKILL.md") {
    result = replaceRequired(result, /^\| Host-hook anchor \|.*$/m, "| Host-hook anchor | Qoder declares no native host-hook action. |");
  } else if (file === "skills/pm/references/operating-contract.md") {
    result = result.replace(" (dsh Agent Teams board protocol → **`mstar-host`** → `mstar-host/references/hosts/dsh.md`)", "");
  } else if (file === "skills/mstar-iteration/references/phase-1-prepare.md") {
    result = replaceRequired(result, /托管宿主 omp 用[^\n]*?；席位取得后/, "Qoder 使用 `mstar workflow resume --workflow <id>`（形状 → **`mstar-use-cli`** `mstar-use-cli/references/plan-and-workflow.md`）；席位取得后");
  } else if (file === "skills/mstar-sdd/references/sticky-implementer-session.md") {
    result = replaceRequired(result, /^SSOT for mode selection and host session resume.*$/m, "SSOT for mode selection and host session resume → this file; run-origin/elapsed/remaining capability, `mstar sdd resume` unsupported conditions and `capped`/`timed_out` recovery → **`mstar-harness-core/references/run-outcome.md`**. Per-task artifacts → **`file-handoffs.md`**.");
    result = replaceRequired(result, /^`host` names the host.*$/m, "`host` names the host the ledger belongs to; `host_agent_id` identifies the session a supported resume would address.");
    result = replaceRequired(result, /^- Host does not support resume.*$/m, "- Host does not support resume → use **micro-batch** or `fresh`");
    result = replaceRequired(result, /## Host mapping\n[\s\S]*?(?=## PM NEVER)/, "## Host mapping\n\nFor Qoder, use `fresh` or micro-batch when the current session exposes no supported resume operation.\n\n");
    result = result.replace('"host": "cursor"', '"host": "qoder"');
  } else if (file === "skills/mstar-host/references/plan-mode-bridge.md") {
    result = replaceRequired(
      result,
      /## Host Plan-Control Delta\n[\s\S]*$/,
      "## Host Plan-Control Delta\n\nQoder uses `EnterPlanMode` / `ExitPlanMode`. Follow this shared bridge directly with `AskUserQuestion` (no host Todo tools), and read `references/hosts/qoder.md` for Qoder session permissions.\n",
    );
  } else if (file === "skills/mstar-audit/references/codebase-audit.md") {
    result = replaceRequired(result, /^- For the security category .*$/m, "- For the security category (or a security cluster), also give the **absolute path** to `references/security-review.md` alongside the playbook path. Include short **must check** and **not evidence** lists derived from those references.");
  } else if (file === "skills/mstar-collaboration/SKILL.md") {
    result = replaceRequired(result, /^- `references\/linear-mirror\.md` — .*$/m, "- `references/linear-mirror.md` — 运行 `mstar issue-sync pending|apply|ingest` 或配置宿主 Linear MCP 连接器时打开");
  } else if (file === "skills/mstar-collaboration/references/linear-mirror.md") {
    result = replaceRequired(result, /^- No Linear tools → DSH:.*$/m, "- No Linear tools → configure the host's Linear MCP server and its authorization. Details → § Linear MCP setup.");
    result = replaceRequired(result, /\n### DSH specifics\n[\s\S]*$/, "\n");
  } else if (file === "skills/orche/references/channel.md") {
    result = replaceRequired(
      result,
      /^`mux` = `herdr`\/`herdr-core`\/`tern`\/`tmux`\/`rex`\/`orca`;.*$/m,
      "`mux` = `herdr`/`herdr-core`/`tern`/`tmux`/`rex`/`orca`; `qoder` -> own CLI via `mux` (when using Orca, treat `agent installed` as SSOT, else `terminal create --command`); unmapped/GUI -> none (report no channel, never substitute; in-session).",
    );
  } else if (file === "skills/mstar-audit/references/pr-review.md") {
    result = result.replace(" (omp: the seat's card / `read agent://<id>`; a result that already reached the main agent is a completion whatever the card says)", " (a result that reached the main agent is complete)");
    result = replaceRequired(result, /^\*\*Host difference\*\* — nudging needs .*$/m, "**Host difference** — nudge a running seat only when the current Qoder session exposes a supported message operation. Otherwise keep the tier, shared cap and remaining budget in the dispatch prompt, and read overrun declarations from the returned result.");
  } else if (file === "skills/mstar-audit/references/command-entries/amazing-pr-review.md") {
    result = result.replace("; on dsh, the `deep` tier's seats run the native `workflow` script `mstar-pr-seats` (`mstar-host/references/hosts/dsh.md`, `packages/dsh/workflows/`)", "");
  } else if (file === "skills/mstar-iteration/references/pr-helper-discovery.md") {
    result = replaceRequired(result, /^\| `babysit` \/ `\*-babysit` \|.*$/m, "| `babysit` / `*-babysit` | Discover available skills by name through the Qoder session. |");
    result = replaceRequired(result, /^\| `greploop`（optional） \|.*$/m, "| `greploop`（optional） | Discover by name through the Qoder session; only adopt when the repo uses Greptile / has greploop. |");
  } else if (file === "skills/mstar-branch-worktree/references/l1-refusal-diagnostics.md") {
    result = result.replace("CLI / dsh / omp", "CLI").replace("CLI, dsh, and omp share", "The CLI reports").replace("They fail closed", "These checks fail closed");
  } else if (file === "skills/mstar-branch-worktree/SKILL.md" || file === "skills/mstar-branch-worktree/references/branch-authorization-and-policy.md") {
    result = result.replace("**不**用于约束 `~/.config/opencode/` 全局配置目录（该目录对 agent 只读；落盘仅由用户执行）。", "宿主全局配置不属于业务仓库写入范围。");
    result = result.replace("同一个控制域写入 validator 也在共享宿主 dispatch 门禁（`composeDispatchGate`，OpenCode v2 / dsh / omp 的 hard enforcement）内运行", "当前宿主若提供 dispatch 门禁，同一个控制域写入 validator 也可由该门禁执行");
    result = result.replace("across CLI/dsh/omp; engine vs host seam", "CLI; engine vs host seam");
  } else if (file === "skills/mstar-dispatch-gates/SKILL.md" || file === "skills/mstar-dispatch-gates/references/parallel-and-qc-dispatch.md") {
    result = result.replace("同一核验在共享宿主 dispatch 门禁（OpenCode v2 / dsh / omp 的 hard enforcement）内运行", "当前宿主若提供 dispatch 门禁，同一核验也可由该门禁执行");
  } else if (file === "skills/mstar-skill-authoring/SKILL.md") {
    result = result.replace("（omp / Cursor / Codex / Claude Code 等）", "（Qoder）").replace("（slot 5；omp `skill://`、各宿主插件挂载等）", "（slot 5；Qoder 插件挂载）");
  } else if (file === "skills/mstar-conventions/references/path-resolution.md") {
    result = result.replace("（CLI=git top-level，非 git=start 自身；dsh=会话工作区）", "（CLI=git top-level，非 git=start 自身）");
  } else if (file === "skills/mstar-conventions/references/effort-estimation.md") {
    result = result.replace("OpenCode / Cursor 等", "Qoder");
  } else if (file === "skills/mstar-artifacts/references/status-and-residuals.md") {
    result = result.replace("dsh-derived findings map their keys per the engine-residual validation verification spec §5; dsh keys never enter the schema.", "Imported findings map their keys per the engine-residual validation verification spec §5; source-specific keys never enter the schema.");
  } else if (file === "skills/drt/SKILL.md") {
    result = replaceRequired(result, /--host omp\|opencode\|dsh\|cursor\|agy\|codex\|qoder/, "--host qoder");
    result = replaceRequired(
      result,
      /`omp`, `opencode`, `dsh` and `codex` serve a checkout `skills\/` corpus first only when every selected closure target is a readable regular file there; only a selected target that is missing, unreadable or not a regular file permits fallback to an installed corpus that passes the same check, while a readable target whose declared chapter is absent keeps the checkout authoritative and refuses `roles\.closure\.chapter\.missing`; `cursor`, `agy` and `qoder` resolve only their install and refuse when it is absent, even when the invocation directory has skills; the served tree is labelled `host:<id>:checkout` or `host:<id>:installed`; an explicitly selected corpus is never retried; explicit root flags outrank `--host`, and the response names the effective roots and their source\./,
      "a packaged Qoder plugin root (`$QODER_PLUGIN_ROOT/skills`) is the installed corpus and the source label says `host:qoder:installed`; an explicitly selected corpus is never retried; explicit root flags outrank `--host`, and the response names the effective roots and their source.",
    );
  }
  if (file.startsWith("skills/mstar-sdd/references/") && file.endsWith("-prompt.md")) {
    result = result.replace(/^.*# omp: agent = .*\n/gm, "                                      # Qoder: use the plugin-qualified role or documented generic fallback\n");
    result = result.replace(/# omp agent \/ Cursor subagent_type \/ OpenCode subagent → mstar-host C5/g, "# Qoder Agent subagent_type → mstar-host");
    result = result.replace(/# omp\/Cursor name/g, "# task label");
  }
  const foreignReference = FOREIGN_HOST_REFERENCE_RE.exec(result);
  if (foreignReference) throw new Error(`Qoder package has an unavailable host reference in ${file}: ${foreignReference[0]}. Update its package projection and retry.`);
  const otherHost = FOREIGN_HOST_NAME_RE.exec(result) ?? FOREIGN_HOST_SENSITIVE_RE.exec(result);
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
  const cliIndex = args?.findIndex((arg) => arg === "@mstar-harness/cli" || arg.startsWith("@mstar-harness/cli@")) ?? -1;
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
      if (file.startsWith("skills/") && file.endsWith(".md")) writeFileSync(to, qoderSkillDocument(file, readFileSync(from, "utf8"), engine.engines.node));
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
