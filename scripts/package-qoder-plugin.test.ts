import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { parse } from "yaml";
import { HOST_IDS } from "../packages/engine/src/kernel/host.ts";
import { HOOK_ENTRIES } from "./build-zcode-hooks.ts";
import { FOREIGN_HOST_NAME_RE, FOREIGN_HOST_REFERENCE_RE, FOREIGN_HOST_SENSITIVE_RE, hookFiles, isQoderSharedFile, packageQoderHooks, packageQoderPlugin, pinQoderMcp, qoderCapabilityProtocol, qoderEnforcementMatrix, qoderHostSkill, qoderRunOriginDisclosure, qoderSkillDocument } from "./package-qoder-plugin.ts";

const root = resolve(import.meta.dir, "..");

describe("Qoder release package", () => {
  test("ships the Qoder plugin and its runtime resources without other host packages", () => {
    const temp = mkdtempSync(join(tmpdir(), "mstar-qoder-package-"));
    try {
      const archive = packageQoderPlugin(temp);
      expect(archive).toEndWith(".zip");
      expect(statSync(archive).size).toBeLessThanOrEqual(20_000_000);
      const entries = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" }).split("\n").filter(Boolean);
      const unpacked = join(temp, "unpacked");
      execFileSync("unzip", ["-q", archive, "-d", unpacked]);
      expect(entries).toContain(".qoder-plugin/plugin.json");
      expect(entries).toContain("README.md");
      expect(entries).toContain("skills/orche/SKILL.md");
      expect(entries).toContain("skills/orche/references/channel.md");
      for (const forbidden of [".git/", "node_modules/", ".zcode-plugin/", ".cursor-plugin/", ".claude-plugin/", "hooks/", "packages/", "scripts/"]) {
        expect(entries.some((entry) => entry.startsWith(forbidden))).toBe(false);
      }
      expect(entries.some((entry) => /(^|\/)(\.env(?:\.|$)|\.DS_Store$|__MACOSX\/)/.test(entry))).toBe(false);
      const manifest = JSON.parse(readFileSync(join(unpacked, ".qoder-plugin/plugin.json"), "utf8"));
      const project = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
      const engine = JSON.parse(readFileSync(join(root, "packages/engine/package.json"), "utf8"));
      const runtime = JSON.parse(readFileSync(join(unpacked, "package.json"), "utf8"));
      expect(manifest.version).toBe(project.version);
      expect(runtime.name).toBe(project.name);
      expect(runtime.engines.node).toBe(engine.engines.node);
      expect(existsSync(join(unpacked, manifest.hooks))).toBe(true);
      expect(existsSync(join(unpacked, manifest.mcpServers))).toBe(true);
      const mcp = JSON.parse(readFileSync(join(unpacked, manifest.mcpServers), "utf8"));
      expect(mcp.mcpServers["morning-star"].args).toContain("mcp");
      expect(mcp.mcpServers["morning-star"].args).toContain("-y");
      expect(mcp.mcpServers["morning-star"].args.includes(`@mstar-harness/cli@${manifest.version}`)).toBe(true);
      const hooks = JSON.parse(readFileSync(join(unpacked, manifest.hooks), "utf8"));
      for (const groups of Object.values(hooks.hooks) as Array<Array<{ hooks: Array<{ command: string }> }>>) {
        for (const hook of groups.flatMap((group) => group.hooks)) {
          const match = /\$\{QODER_PLUGIN_ROOT\}\/([^"\s]+)/.exec(hook.command);
          expect(match).not.toBeNull();
          expect(match![1]!.startsWith(".qoder-plugin/hooks/")).toBe(true);
          expect(existsSync(join(unpacked, match![1]!))).toBe(true);
        }
      }
      const skills = readdirSync(join(root, "skills"), { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(join(root, "skills", entry.name, "SKILL.md")));
      for (const skill of skills) {
        expect(existsSync(join(unpacked, "skills", skill.name, "SKILL.md"))).toBe(true);
      }
      for (const directory of ["agents", "commands"]) {
        for (const file of readdirSync(join(root, directory)).filter((name) => name.endsWith(".md"))) {
          expect(existsSync(join(unpacked, directory, file))).toBe(true);
        }
      }
      const cwd = join(temp, "work");
      mkdirSync(cwd);
      execFileSync("git", ["init", "-q"], { cwd });
      const bashHook = hooks.hooks.PreToolUse.find((group: { matcher?: string }) => group.matcher === "Bash").hooks[0];
      const env = { ...process.env, QODER_PLUGIN_ROOT: unpacked };
      delete env.MSTAR_BRANCH_GUARD;
      const result = spawnSync("sh", ["-c", bashHook.command], {
        cwd,
        env,
        input: JSON.stringify({ cwd, tool_name: "Bash", tool_input: { command: "git push --force origin main" } }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
      const harness = join(cwd, ".mstar");
      mkdirSync(join(harness, "workflows"), { recursive: true });
      writeFileSync(join(harness, "status.json"), JSON.stringify({ workflows: [] }));
      const preload = join(temp, "older-node.cjs");
      writeFileSync(preload, 'Object.defineProperty(process.versions, "node", { value: "0.0.0" });');
      const writeInput = JSON.stringify({
        cwd,
        tool_name: "Write",
        tool_input: { file_path: join(harness, "status.json"), content: JSON.stringify({ version: 2, updated_at: "2026-12-17", workflows: [] }) },
      });
      const writeGroup = hooks.hooks.PreToolUse.find((group: { matcher?: string }) => group.matcher === "Write|Edit");
      const writeHook = writeGroup.hooks[0].command;
      const nodeEnv = { ...process.env, QODER_PLUGIN_ROOT: unpacked };
      delete nodeEnv.NODE_OPTIONS;
      delete nodeEnv.MSTAR_WRITE_GATE;
      const normal = spawnSync("sh", ["-c", writeHook], { cwd, env: nodeEnv, input: writeInput, encoding: "utf8" });
      expect(normal.stderr).not.toContain("runtime version floor is uncheckable");
      const older = spawnSync("sh", ["-c", writeHook], { cwd, env: { ...nodeEnv, NODE_OPTIONS: `--require="${preload}"` }, input: writeInput, encoding: "utf8" });
      expect(older.status).toBe(2);
      expect(older.stderr).toContain("store.runtime-unsupported");
      expect(older.stderr).not.toContain("runtime version floor is uncheckable");
      const sessionHook = hooks.hooks.SessionStart[0].hooks[0].command;
      const session = spawnSync("sh", ["-c", sessionHook], {
        cwd,
        env: nodeEnv,
        input: JSON.stringify({ cwd, hook_event_name: "SessionStart" }),
        encoding: "utf8",
      });
      expect(session.status).toBe(0);
      const sessionContext = JSON.parse(session.stdout).hookSpecificOutput.additionalContext;
      expect(sessionContext).toContain("mstar-harness-core");
      expect(sessionContext).not.toContain("ZCode:");
      const hostRoot = join(unpacked, "skills/mstar-host");
      const hostSkill = readFileSync(join(hostRoot, "SKILL.md"), "utf8");
      expect(hostSkill).toContain("references/hosts/qoder.md");
      expect(hostSkill).toContain("references/plan-mode-bridge.md");
      expect(hostSkill).toContain(`Node \`${engine.engines.node}\``);
      expect(hostSkill).toContain("qoder plugins install <directory>");
      expect(hostSkill).toContain("mstar host detect --signals qoder");
      expect(hostSkill).not.toContain("doctor --target qoder");
      expect(hostSkill).not.toContain("references/hosts/zcode.md");
      expect(existsSync(join(hostRoot, "references/hosts/qoder.md"))).toBe(true);
      expect(existsSync(join(hostRoot, "references/capability-protocol.md"))).toBe(true);
      expect(existsSync(join(hostRoot, "references/enforcement-matrix.md"))).toBe(true);
      expect(existsSync(join(hostRoot, "references/run-origin-disclosure.md"))).toBe(true);
      expect(existsSync(join(hostRoot, "references/plan-mode-bridge.md"))).toBe(true);
      expect(existsSync(join(hostRoot, "references/hosts/zcode.md"))).toBe(false);
      expect(hostSkill).not.toContain("<host>");
      const referencedPaths = Array.from(hostSkill.matchAll(/(?:[\w-]+\/)?references\/(?:hosts\/)?[\w.-]+\.md/g), (match) => match[0]);
      expect(referencedPaths.length).toBeGreaterThan(0);
      for (const ref of referencedPaths) {
        const target = ref.startsWith("references/")
          ? join(hostRoot, ref)
          : join(unpacked, "skills", ref);
        expect(existsSync(target)).toBe(true);
      }
      const quirks = readFileSync(join(hostRoot, "references/hosts/qoder.md"), "utf8");
      expect(quirks).toContain("# Host Quirks: qoder");
      expect(quirks).toContain("Permissions & dispatch");
      expect(quirks).toContain("MSTAR_BRANCH_GUARD=off");
      expect(quirks).toContain("MSTAR_WRITE_GATE=off");
      expect(quirks).not.toContain("devin");
      const bridge = readFileSync(join(hostRoot, "references/plan-mode-bridge.md"), "utf8");
      expect(bridge).toContain("## Host Plan-Control Delta");
      expect(bridge).not.toContain("SwitchMode");
      expect(readFileSync(join(unpacked, "skills/mstar-iteration/references/phase-1-prepare.md"), "utf8")).toContain("mstar workflow resume --workflow <id>");
      expect(readFileSync(join(unpacked, "skills/mstar-collaboration/references/linear-mirror.md"), "utf8")).not.toContain("## DSH specifics");
      expect(hooks.hooks.Stop).toHaveLength(1);
      expect(hooks.hooks.Stop[0].hooks[0].command).toContain(".qoder-plugin/hooks/mstar-verify-stop.mjs");
      const qoderMgr = readFileSync(join(unpacked, "skills/mgr/SKILL.md"), "utf8");
      const qoderPrLoop = readFileSync(join(unpacked, "skills/mstar-pr-loop/references/external-review-seat.md"), "utf8");
      expect(qoderMgr).toContain("orche/references/channel.md");
      expect(qoderPrLoop).toContain("orche/references/channel.md");
      const qoderChannel = readFileSync(join(unpacked, "skills/orche/references/channel.md"), "utf8");
      for (const carrier of ["herdr", "herdr-core", "tern", "tmux", "rex", "orca"]) {
        expect(qoderChannel).toContain(carrier);
      }
      expect(qoderChannel).toContain("`qoder`");
      for (const entry of entries.filter((name) => name.startsWith("skills/") && name.endsWith(".md"))) {
        const body = readFileSync(join(unpacked, entry), "utf8");
        expect(body).not.toMatch(FOREIGN_HOST_REFERENCE_RE);
        expect(body).not.toMatch(FOREIGN_HOST_NAME_RE);
        expect(body).not.toMatch(FOREIGN_HOST_SENSITIVE_RE);
      }
      const hostInputs = execFileSync("git", ["ls-files", "-z", "--", "skills/mstar-host/references"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
      for (const file of hostInputs.filter((file) => !isQoderSharedFile(file))) {
        expect(existsSync(join(unpacked, file))).toBe(false);
      }
      expect(() => packageQoderPlugin(temp)).toThrow(/already exists/);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test("CLI writes the archive path for the release workflow", () => {
    const temp = mkdtempSync(join(tmpdir(), "mstar-qoder-cli-"));
    try {
      const output = join(temp, "output");
      const githubOutput = join(temp, "github-output");
      mkdirSync(output);
      writeFileSync(githubOutput, "");
      const stdout = execFileSync(process.execPath, [join(root, "scripts/package-qoder-plugin.ts"), "--", output], {
        cwd: root,
        env: { ...process.env, GITHUB_OUTPUT: githubOutput },
        encoding: "utf8",
      }).trim();
      expect(stdout.startsWith(output)).toBe(true);
      expect(existsSync(stdout)).toBe(true);
      expect(readFileSync(githubOutput, "utf8")).toContain(`archive=${stdout}`);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test("excludes local state and other hosts' private files", () => {
    for (const file of ["skills/demo/.env.production", "skills/demo/node_modules/index.js", "skills/demo/secrets.env", "skills/demo/secrets/token.json", "skills/demo/credentials.json", "skills/demo/id_rsa", "skills/demo/private.pem", "skills/demo/debug.log", "skills/mstar-host/references/zcode.md"]) {
      expect(isQoderSharedFile(file)).toBe(false);
    }
    expect(isQoderSharedFile("skills/orche/SKILL.md")).toBe(true);
    expect(isQoderSharedFile("skills/orche/references/channel.md")).toBe(true);
    expect(isQoderSharedFile("skills/mstar-host/references/hosts/qoder.md")).toBe(true);
    expect(isQoderSharedFile("skills/mstar-host/references/capability-protocol.md")).toBe(true);
    expect(isQoderSharedFile("skills/mstar-host/references/enforcement-matrix.md")).toBe(true);
    expect(isQoderSharedFile("skills/mstar-host/references/run-origin-disclosure.md")).toBe(true);
    expect(isQoderSharedFile("skills/mstar-host/references/hosts/zcode.md")).toBe(false);
    expect(isQoderSharedFile("skills/mstar-host/references/plan-mode-bridge.md")).toBe(true);
    expect(isQoderSharedFile("skills/demo/references/guide.md")).toBe(true);
  });

  test("hook catalog derives from HOOK_ENTRIES without a duplicate manual git-guard entry", () => {
    expect(hookFiles).toEqual(HOOK_ENTRIES.map((entry) => basename(entry.outfile)));
    expect(new Set(hookFiles).size).toBe(hookFiles.length);
  });

  test("rejects hooks whose source bundle is not packaged", () => {
    const source = JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: "command", command: 'node "${QODER_PLUGIN_ROOT}/.qoder-plugin/hooks/unknown.mjs"' }] }] } });
    expect(() => packageQoderHooks(source)).toThrow(/supported shared bundle/);
  });

  test("pins prerelease MCP launches to the plugin version", () => {
    const version = "1.2.3-alpha.4";
    const config = JSON.stringify({ mcpServers: { "morning-star": { command: "npx", args: ["-y", "@mstar-harness/cli", "mcp"] } } });
    const args = JSON.parse(pinQoderMcp(config, version)).mcpServers["morning-star"].args;
    expect(args.includes(`@mstar-harness/cli@${version}`)).toBe(true);
    expect(args).toContain("-y");
    expect(args).toContain("mcp");
    const repinned = JSON.parse(pinQoderMcp(JSON.stringify({ mcpServers: { "morning-star": { command: "npx", args: ["-y", "@mstar-harness/cli@0.0.1", "mcp"] } } }), version)).mcpServers["morning-star"].args;
    expect(repinned).toEqual(["-y", `@mstar-harness/cli@${version}`, "mcp"]);
    expect(() => pinQoderMcp(JSON.stringify({ mcpServers: {} }), version)).toThrow(/repair/);
  });

  test("refuses foreign host content in every projected skill", () => {
    expect(() => qoderHostSkill("---\nname: synthetic\n---\n")).toThrow(/no longer matches/);
    expect(() => qoderCapabilityProtocol("# Wrong\n")).toThrow(/no longer matches/);
    expect(() => qoderEnforcementMatrix("# Matrix\n\n| Host / Surface |\n")).toThrow(/no longer matches/);
    expect(() => qoderRunOriginDisclosure("# Origin\n\n| Entry |\n")).toThrow(/no longer matches/);
    const filteredProtocol = qoderSkillDocument(
      "skills/mstar-host/references/capability-protocol.md",
      readFileSync(join(root, "skills/mstar-host/references/capability-protocol.md"), "utf8"),
    );
    expect(filteredProtocol).toContain("## Command text fallback");
    expect(filteredProtocol).toContain("references/hosts/qoder.md");
    expect(filteredProtocol).toContain("Prefer the live host-native invoke tool (`Agent`) for leaf seats, overriding external mux/terminal hints");
    expect(filteredProtocol).toContain("standalone long-lived/cross-session run is required");
    expect(filteredProtocol).toContain("return `Blocked` only when neither exists");
    expect(filteredProtocol).not.toContain("<host>");
    expect(filteredProtocol).not.toContain("`dsh`");
    expect(filteredProtocol).not.toContain("SwitchMode");
    const filteredMatrix = qoderSkillDocument(
      "skills/mstar-host/references/enforcement-matrix.md",
      readFileSync(join(root, "skills/mstar-host/references/enforcement-matrix.md"), "utf8"),
    );
    expect(filteredMatrix).toContain("`qoder`");
    expect(filteredMatrix).toContain("mstar-verify-stop.mjs");
    expect(filteredMatrix).not.toContain("`zcode`");
    const filteredOrigin = qoderSkillDocument(
      "skills/mstar-host/references/run-origin-disclosure.md",
      readFileSync(join(root, "skills/mstar-host/references/run-origin-disclosure.md"), "utf8"),
    );
    expect(filteredOrigin).toContain("`qoder`");
    expect(filteredOrigin).toContain("CLI child");
    expect(filteredOrigin).not.toContain("`omp`");
    const qoderDoc = qoderSkillDocument(
      "skills/mstar-host/references/hosts/qoder.md",
      readFileSync(join(root, "skills/mstar-host/references/hosts/qoder.md"), "utf8"),
    );
    expect(qoderDoc).toContain("# Host Quirks: qoder");
    expect(qoderDoc).toContain("Permissions & dispatch");
    expect(qoderDoc).toContain("MSTAR_BRANCH_GUARD=off");
    expect(qoderDoc).toContain("MSTAR_WRITE_GATE=off");
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Read mstar-host/references/hosts/dsh.md")).toThrow(/unavailable host reference/);
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Read mstar-host/references/hosts/claude.md")).toThrow(/unavailable host reference/);
    const hostSkill = readFileSync(join(root, "skills/mstar-host/SKILL.md"), "utf8");
    expect(qoderHostSkill(hostSkill)).toContain("Prefer the live host-native invoke tool (`Agent`) for leaf seats, overriding external mux/terminal hints");
    expect(() => qoderSkillDocument("skills/mstar-host/SKILL.md", `${hostSkill}\nSee references/cursor.md\n`)).toThrow(/unavailable host reference/);
    expect(() => qoderSkillDocument("skills/mstar-host/SKILL.md", `${hostSkill}\nUse OpenCode for delegation.\n`)).toThrow(/other host/);
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Use dsh to dispatch.")).toThrow(/other host/);
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Use StepCode to dispatch.")).toThrow(/other host/);
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Use Claude to dispatch.")).toThrow(/other host/);
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Use claude to dispatch.")).toThrow(/other host/);
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Check ~/.claude/settings.json.")).toThrow(/other host/);
    expect(qoderSkillDocument("skills/example/SKILL.md", "Read AGENTS.md / CLAUDE.md.")).toContain("CLAUDE.md");
    expect(qoderSkillDocument("skills/example/SKILL.md", "A database cursor executes a query.")).toContain("cursor");
    for (const id of HOST_IDS) {
      const refLine = `Read mstar-host/references/hosts/${id}.md`;
      const nameLine = `Use ${id === "cursor" ? "Cursor" : id} to dispatch.`;
      if (id === "qoder") {
        expect(qoderSkillDocument("skills/example/SKILL.md", refLine)).toContain(id);
        expect(qoderSkillDocument("skills/example/SKILL.md", nameLine)).toContain(id);
      } else {
        expect(() => qoderSkillDocument("skills/example/SKILL.md", refLine)).toThrow(/unavailable host reference/);
        expect(() => qoderSkillDocument("skills/example/SKILL.md", nameLine)).toThrow(/other host/);
      }
    }
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Read mstar-host/references/hosts/opencode-v2.md")).toThrow(/unavailable host reference/);
    expect(() => qoderSkillDocument("skills/example/SKILL.md", "Use antigravity to dispatch.")).toThrow(/other host/);
  });

  test("projects the direct-entry corpus clause to the Qoder corpus", () => {
    const canonical = readFileSync(join(root, "skills/drt/SKILL.md"), "utf8");
    const projected = qoderSkillDocument("skills/drt/SKILL.md", canonical);
    expect(projected).toContain("--host qoder");
    expect(projected).toContain("a packaged Qoder plugin root (`$QODER_PLUGIN_ROOT/skills`) is the installed corpus");
    expect(projected).toContain("host:qoder");
    expect(projected).not.toContain("host:codex");
    expect(projected).not.toContain("mstar/harness");
    expect(() => qoderSkillDocument("skills/drt/SKILL.md", canonical.replace("`omp`, `opencode`, `dsh` and `codex` serve a checkout", "`omp`, `opencode` and `dsh` serve a checkout"))).toThrow(/no longer matches/);
  });

  test("release builds the archive before publishing and attaches it to GitHub Release", () => {
    const workflow = parse(readFileSync(join(root, ".github/workflows/release.yml"), "utf8"));
    const steps = workflow.jobs.release.steps as Array<Record<string, unknown>>;
    const build = steps.findIndex((step) => step.id === "qoder_package");
    const publish = steps.findIndex((step) => step.name === "Publish @mstar-harness/engine");
    const release = steps.find((step) => step.name === "Create GitHub Release")!;
    expect(build).toBeGreaterThanOrEqual(0);
    expect(build).toBeLessThan(publish);
    expect(String(steps[build]!.run)).toContain("scripts/package-qoder-plugin.ts");
    expect((release.with as Record<string, unknown>).files).toContain("steps.qoder_package.outputs.archive");
    expect((release.with as Record<string, unknown>).fail_on_unmatched_files).toBe(true);
    const prep = parse(readFileSync(join(root, ".github/workflows/release-prep.yml"), "utf8"));
    expect(prep.jobs.prepare.steps.some((step: { run?: string }) => step.run?.includes("scripts/package-qoder-plugin.ts"))).toBe(true);
  });
});
