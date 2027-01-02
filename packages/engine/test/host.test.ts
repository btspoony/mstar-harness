/**
 * Engine host module — host auto-detection from tool shapes, skill-root
 * resolution, and the HostAdapter contract.
 *
 * Spec sources (each test cites the skill/reference section it enforces;
 * roadmap §8.5 C2 — engine unit tests cite the source section as spec):
 * - Detection table: see skills/mstar-host/SKILL.md § Detect active host — ordered
 *   stepcode → cursor → opencode → omp → kimi → zcode → codex; "Order matters"; the
 *   sharpest Task-based split is `subagent_type` (Cursor) vs `subagent`
 *   (OpenCode) vs `agent`/`tasks[]` (omp); `AgentSwarm` is Kimi-only;
 *   zcode is the Agent/AskUserQuestion/EnterPlanMode/TodoWrite row with
 *   no `AgentSwarm`; still-ambiguous falls back to prompt judgment.
 * - Skill-root resolution: `mstar-host` SKILL.md § Resolve loaded skill
 *   root — omp `skill://<name>[/<rel>]`, Cursor global plugin
 *   `~/.cursor/plugins/local/morning-star-harness/skills/<name>/`,
 *   Codex plugin-mounted `skills/<name>/`, OpenCode package-internal
 *   `harness-skills/<name>/` (single bundled tree; never `process.cwd()/skills/`), Kimi/ZCode
 *   plugin mount `./skills/<name>/` from the installed plugin root.
 * - dsh row: dsh-adapter roadmap §4 D5 (this
 *   iteration) — dsh detection via its model-facing `subagent` delegation
 *   tool; skill root resolves via the skill-local bundled root
 *   `$DSH_BUNDLED_SKILL_DIR/<name>[/<rel>]` (dsh-skill-local
 *   `bundledSkillDir` default; single canonical mount per roadmap D6).
 * - HostAdapter: roadmap §8.4 —
 *   `{ host, beforeStatusWrite?, beforeDispatch?, beforeMerge?, log }`,
 *   all hooks optional, no concrete adapters in the engine, pi deferred
 *   (dsh's adapter ships in the dsh plugin).
 */
import { describe, expect, test } from "bun:test";
import {
  HOST_IDS,
  TOOL_SIGNALS,
  detectHost,
  resolveSkillRoot,
  type DetectResult,
  type HostAdapter,
  type HostId,
  type ToolSignal,
} from "../src/kernel/host.js";
import type { GateResult, ValidationResult } from "../src/kernel/core.js";

// ---------------------------------------------------------------------------
// detectHost — ordered detection table (cursor → opencode → omp → kimi →
// zcode → codex), ported verbatim from mstar-host § Detect active host
// ---------------------------------------------------------------------------

describe("detectHost", () => {
  test("single-signal matrix maps every tool shape to its host", () => {
    const matrix: Array<[ToolSignal, DetectResult]> = [
      ["qoder", "qoder"],
      ["claude", "claude"],
      ["stepcode", "stepcode"],
      ["cron_create", "stepcode"],
      ["create_goal", "stepcode"],
      ["invoke_subagent", "agy"],
      ["define_subagent", "agy"],
      ["manage_subagents", "agy"],
      ["ask_question", "agy"],
      ["update_steps", "agy"],
      ["swarm", "agy"],
      ["post_message", "agy"],
      ["read_board", "agy"],
      ["swarm_wait", "agy"],
      ["run_workflow", "agy"],
      ["subagent_type", "cursor"],
      ["question", "opencode"],
      ["task_subagent", "opencode"],
      ["task_agent_batch", "omp"],
      ["ask", "omp"],
      ["hub", "omp"],
      ["subagent", "dsh"],
      ["AgentSwarm", "kimi"],
      ["Agent", "zcode"],
      ["AskUserQuestion", "zcode"],
      ["EnterPlanMode", "zcode"],
      ["TodoWrite", "zcode"],
      ["plan_slash", "codex"],
      ["goal", "codex"],
      ["functions.*", "codex"],
      ["tool_search", "codex"],
    ];
    for (const [signal, expected] of matrix) {
      expect(detectHost([signal]), signal).toBe(expected);
    }
  });

  test("ordered evaluation: agy swarm and workflow signals follow earlier explicit rows and beat generic rows", () => {
    const agySignals: ToolSignal[] = ["swarm", "post_message", "read_board", "swarm_wait", "run_workflow"];
    const lowerSignals: ToolSignal[] = ["subagent_type", "question", "task_agent_batch", "subagent", "AgentSwarm", "plan_slash"];
    const higherSignals: Array<[ToolSignal, DetectResult]> = [
      ["stepcode", "stepcode"],
      ["qoder", "qoder"],
      ["claude", "claude"],
      ["run_subagent", "devin"],
    ];
    for (const signal of agySignals) {
      for (const lower of lowerSignals) {
        expect(detectHost([signal, lower]), `${signal} beats ${lower}`).toBe("agy");
      }
      for (const [higher, expected] of higherSignals) {
        expect(detectHost([signal, higher]), `${higher} beats ${signal}`).toBe(expected);
      }
    }
  });

  test("ordered evaluation: cursor wins on subagent_type regardless of other signals", () => {
    expect(detectHost(["subagent_type", "question"])).toBe("cursor");
    expect(detectHost(["subagent_type", "task_agent_batch", "AgentSwarm"])).toBe("cursor");
    expect(detectHost(["subagent_type", "tool_search"])).toBe("cursor");
  });

  test("ordered evaluation: opencode beats omp/kimi/zcode/codex signals", () => {
    expect(detectHost(["question", "task_agent_batch"])).toBe("opencode");
    expect(detectHost(["question", "Agent", "TodoWrite"])).toBe("opencode");
    expect(detectHost(["task_subagent", "hub"])).toBe("opencode");
    expect(detectHost(["question", "plan_slash"])).toBe("opencode");
  });

  test("ordered evaluation: omp beats kimi/zcode/codex signals", () => {
    expect(detectHost(["task_agent_batch", "AgentSwarm"])).toBe("omp");
    expect(detectHost(["hub", "Agent"])).toBe("omp");
    expect(detectHost(["ask", "tool_search"])).toBe("omp");
  });

  test("ordered evaluation: dsh row (subagent tool) after omp, before kimi/zcode/codex", () => {
    expect(detectHost(["subagent", "AgentSwarm"])).toBe("dsh");
    expect(detectHost(["subagent", "TodoWrite"])).toBe("dsh");
    expect(detectHost(["subagent", "plan_slash"])).toBe("dsh");
  });

  test("subagent plus goal is ambiguous unless a host-specific shape disambiguates it", () => {
    expect(detectHost(["subagent", "goal"])).toBe("ambiguous");
    expect(detectHost(["subagent", "goal", "team_task_create"])).toBe("dsh");
    expect(detectHost(["cron_create", "subagent", "goal"])).toBe("stepcode");
  });

  test("ordered evaluation: earlier rows (opencode/omp) beat the dsh signal", () => {
    expect(detectHost(["question", "subagent"])).toBe("opencode");
    expect(detectHost(["task_agent_batch", "subagent"])).toBe("omp");
  });

  test("ordered evaluation: AgentSwarm is Kimi-only once earlier rows are ruled out", () => {
    expect(detectHost(["Agent", "AgentSwarm"])).toBe("kimi");
    expect(detectHost(["AskUserQuestion", "AgentSwarm"])).toBe("kimi");
    expect(detectHost(["AgentSwarm", "TodoWrite"])).toBe("kimi");
  });

  test("explicit claude identity wins while bare Agent/AskUserQuestion/EnterPlanMode keeps zcode", () => {
    expect(detectHost(["claude", "Agent", "AskUserQuestion", "EnterPlanMode"])).toBe("claude");
    expect(detectHost(["Agent", "AskUserQuestion", "EnterPlanMode"])).toBe("zcode");
    expect(HOST_IDS).toContain("claude");
    expect(TOOL_SIGNALS).toContain("claude");
  });

  test("ordered evaluation: zcode (no AgentSwarm) beats codex signals", () => {
    expect(detectHost(["Agent", "plan_slash"])).toBe("zcode");
    expect(detectHost(["TodoWrite", "tool_search"])).toBe("zcode");
    expect(detectHost(["EnterPlanMode", "goal"])).toBe("zcode");
  });

  test("codex row: /plan, /goal, Goal tools, functions.* and tool_search", () => {
    expect(detectHost(["plan_slash", "goal", "functions.*", "tool_search"])).toBe("codex");
    expect(detectHost(["plan_slash"])).toBe("codex");
  });

  test("still ambiguous → 'ambiguous' (prompt judgment per mstar-host)", () => {
    expect(detectHost([])).toBe("ambiguous");
    expect(detectHost(["totally_unknown" as ToolSignal])).toBe("ambiguous");
    // Browser-plugin tools are documented in the codex row but are not part
    // of the v1 signal enum — they must not accidentally resolve.
    expect(detectHost(["browser_plugin" as ToolSignal])).toBe("ambiguous");
  });
});

// ---------------------------------------------------------------------------
// resolveSkillRoot — per-host skill-root resolution table
// ---------------------------------------------------------------------------

describe("resolveSkillRoot", () => {
  test("omp prefers the skill:// scheme", () => {
    expect(resolveSkillRoot("omp", { skill: "mstar-host" })).toBe("skill://mstar-host");
    expect(resolveSkillRoot("omp", { skill: "mstar-host", rel: "references/omp.md" })).toBe(
      "skill://mstar-host/references/omp.md",
    );
    expect(resolveSkillRoot("omp", { skill: "mstar-host", rel: "" })).toBe("skill://mstar-host");
  });

  test("cursor resolves via the global plugin fallback (never app cwd)", () => {
    expect(resolveSkillRoot("cursor", { skill: "mstar-host", rel: "references/cursor.md" })).toBe(
      "~/.cursor/plugins/local/morning-star-harness/skills/mstar-host/references/cursor.md",
    );
  });

  test("codex resolves via the plugin-mounted skills/<name>/ root", () => {
    expect(resolveSkillRoot("codex", { skill: "mstar-host", rel: "references/codex.md" })).toBe(
      "skills/mstar-host/references/codex.md",
    );
  });

  test("opencode resolves every skill under the single harness-skills/ root", () => {
    expect(resolveSkillRoot("opencode", { skill: "drt", rel: "SKILL.md" })).toBe(
      "harness-skills/drt/SKILL.md",
    );
    expect(resolveSkillRoot("opencode", { skill: "mstar-verification", rel: "references/shared/evidence-contract.md" })).toBe(
      "harness-skills/mstar-verification/references/shared/evidence-contract.md",
    );
    expect(resolveSkillRoot("opencode", { skill: "mstar-harness-core", rel: "references/entry-contract.md" })).toBe(
      "harness-skills/mstar-harness-core/references/entry-contract.md",
    );
    expect(resolveSkillRoot("opencode", { skill: "mstar-host", rel: "references/opencode.md" })).toBe(
      "harness-skills/mstar-host/references/opencode.md",
    );
    expect(resolveSkillRoot("opencode", { skill: "mstar-roles" })).toBe(
      "harness-skills/mstar-roles",
    );
    for (const skill of ["orche", "pm", "pm-iteration", "mgr"]) {
      expect(resolveSkillRoot("opencode", { skill })).toBe(`harness-skills/${skill}`);
    }
    expect(resolveSkillRoot("opencode", { skill: "custom-skill" })).toBe("harness-skills/custom-skill");
  });

  test("kimi, zcode, and stepcode resolve via the plugin mount ./skills/<name>/ root", () => {
    expect(resolveSkillRoot("kimi", { skill: "mstar-host", rel: "references/kimi.md" })).toBe(
      "./skills/mstar-host/references/kimi.md",
    );
    expect(resolveSkillRoot("zcode", { skill: "mstar-host", rel: "references/zcode.md" })).toBe(
      "./skills/mstar-host/references/zcode.md",
    );
    expect(resolveSkillRoot("stepcode", { skill: "mstar-host", rel: "references/hosts/stepcode.md" })).toBe(
      "./skills/mstar-host/references/hosts/stepcode.md",
    );
    expect(resolveSkillRoot("claude", { skill: "mstar-host", rel: "references/hosts/claude.md" })).toBe(
      "${CLAUDE_SKILL_DIR}/../mstar-host/references/hosts/claude.md",
    );
    expect(resolveSkillRoot("claude", { skill: "mstar-host" })).toBe(
      "${CLAUDE_SKILL_DIR}/../mstar-host",
    );
  });

  test("devin resolves via the plugin mount ./skills/<name>/ root", () => {
    expect(resolveSkillRoot("devin", { skill: "sample-skill" })).toBe("./skills/sample-skill");
    expect(resolveSkillRoot("devin", { skill: "sample-skill", rel: "references/example.md" })).toBe(
      "./skills/sample-skill/references/example.md",
    );
    expect(resolveSkillRoot("devin", { skill: "sample-skill", rel: "" })).toBe("./skills/sample-skill");
  });

  test("dsh resolves via the skill-local bundled root $DSH_BUNDLED_SKILL_DIR (roadmap D5/D6)", () => {
    expect(resolveSkillRoot("dsh", { skill: "mstar-conventions" })).toBe(
      "$DSH_BUNDLED_SKILL_DIR/mstar-conventions",
    );
    expect(resolveSkillRoot("dsh", { skill: "mstar-conventions", rel: "SKILL.md" })).toBe(
      "$DSH_BUNDLED_SKILL_DIR/mstar-conventions/SKILL.md",
    );
    expect(resolveSkillRoot("dsh", { skill: "mstar-conventions", rel: "" })).toBe(
      "$DSH_BUNDLED_SKILL_DIR/mstar-conventions",
    );
  });

  test("pi stays deferred — no adapter stubs in v1 (roadmap §8.4)", () => {
    expect(resolveSkillRoot("pi", { skill: "mstar-host" })).toMatch(/deferred/);
  });
});

// ---------------------------------------------------------------------------
// HostAdapter — type-only contract (roadmap §8.4)
// ---------------------------------------------------------------------------

describe("HostAdapter", () => {
  test("adapter host ids resolve skill assets or explicitly defer", () => {
    for (const host of HOST_IDS) {
      const adapter: HostAdapter = { host, log: () => {} };
      const skill = "sample-skill";
      const rel = "references/example.md";
      const root = resolveSkillRoot(adapter.host, { skill, rel });
      if (host === "pi") {
        expect(root).toContain("deferred:");
      } else {
        expect(root).toEndWith(`${skill}/${rel}`);
        expect(resolveSkillRoot(adapter.host, { skill, rel: "" })).toBe(resolveSkillRoot(adapter.host, { skill }));
      }
    }
  });

  test("minimal adapter (log only) satisfies the interface — hooks are optional", () => {
    const calls: Array<[string, string]> = [];
    const adapter: HostAdapter = {
      host: "omp",
      log: (level, msg) => {
        calls.push([level, msg]);
      },
    };
    adapter.log("warn", "engine not installed — skill text authoritative");
    expect(calls).toEqual([["warn", "engine not installed — skill text authoritative"]]);
    expect(adapter.beforeStatusWrite).toBeUndefined();
    expect(adapter.beforeDispatch).toBeUndefined();
    expect(adapter.beforeMerge).toBeUndefined();
  });

  test("full adapter implements every hook with the roadmap §8.4 shapes", async () => {
    const adapter: HostAdapter = {
      host: "opencode",
      log: () => {},
      beforeStatusWrite: async (path, doc): Promise<ValidationResult> => ({
        ok: true,
        severity: "low",
        code: "host.beforeStatusWrite.ok",
        message: `status write to ${path} validated: ${JSON.stringify(doc).length} bytes`,
      }),
      beforeDispatch: async (): Promise<GateResult> => ({ ok: true, violations: [] }),
      beforeMerge: async (): Promise<GateResult> => ({ ok: true, violations: [] }),
    };
    const vr = await adapter.beforeStatusWrite?.("/tmp/status.json", { version: 1 });
    expect(vr?.ok).toBe(true);
    expect(vr?.code).toBe("host.beforeStatusWrite.ok");
    const g1 = await adapter.beforeDispatch?.({} as never);
    expect(g1?.ok).toBe(true);
    const g2 = await adapter.beforeMerge?.({} as never);
    expect(g2?.ok).toBe(true);
  });

  test("consumer degrades gracefully when a hook slot is absent (roadmap §8.4 invariant)", async () => {
    const adapter: HostAdapter = { host: "cursor", log: () => {} };
    const result = adapter.beforeStatusWrite ? await adapter.beforeStatusWrite("/tmp/x.json", {}) : { ok: true };
    expect(result).toEqual({ ok: true });
  });
});
