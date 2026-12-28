/**
 * host.test.ts — proof for capability-based dsh detection.
 *
 * A live dsh session exposes a delegation channel chosen by its profile: the
 * `subagent` tool, or the Agent Teams tool `team_task_create`
 * (`@deepseek-ai/dsh-experimental-tool-agent-team`). Any one of them must
 * resolve to `dsh`, while the ordered rows other hosts own keep winning
 * ahead of it.
 */
import { describe, expect, test } from "bun:test";
import { detectHost, isCoreTierSkill, resolveSkillRoot } from "./host.js";

describe("opencode skill-root tiering", () => {
  test("core and companion skills resolve under harness-skills/", () => {
    expect(resolveSkillRoot("opencode", { skill: "drt" })).toBe("harness-skills/drt");
    expect(resolveSkillRoot("opencode", { skill: "mstar-verification", rel: "references/shared/evidence-contract.md" }))
      .toBe("harness-skills/mstar-verification/references/shared/evidence-contract.md");
    expect(resolveSkillRoot("opencode", { skill: "mstar-harness-core", rel: "references/entry-contract.md" }))
      .toBe("harness-skills-full/mstar-harness-core/references/entry-contract.md");
    expect(resolveSkillRoot("opencode", { skill: "bro", rel: "SKILL.md" })).toBe("harness-skills/bro/SKILL.md");
  });

  test("full-only mstar-* topic skills resolve under harness-skills-full/", () => {
    expect(resolveSkillRoot("opencode", { skill: "mstar-host", rel: "references/hosts/opencode.md" }))
      .toBe("harness-skills-full/mstar-host/references/hosts/opencode.md");
    expect(resolveSkillRoot("opencode", { skill: "mstar-roles" })).toBe("harness-skills-full/mstar-roles");
    expect(resolveSkillRoot("opencode", { skill: "mstar-sdd", rel: "" })).toBe("harness-skills-full/mstar-sdd");
  });

  test("full-only orchestrator skills resolve under harness-skills-full/ while custom skills stay core", () => {
    for (const skill of ["orche", "pm", "pm-iteration", "mgr"]) {
      expect(isCoreTierSkill(skill)).toBe(false);
      expect(resolveSkillRoot("opencode", { skill })).toBe(`harness-skills-full/${skill}`);
    }
    expect(isCoreTierSkill("custom-skill")).toBe(true);
    expect(resolveSkillRoot("opencode", { skill: "custom-skill", rel: "SKILL.md" }))
      .toBe("harness-skills/custom-skill/SKILL.md");
  });
});

describe("explicit host identity", () => {
  test("StepCode identity and unique tool shapes win over shared delegation and planning tools", () => {
    expect(detectHost(["stepcode", "subagent", "goal"])).toBe("stepcode");
    expect(detectHost(["cron_create", "subagent", "goal"])).toBe("stepcode");
    expect(detectHost(["create_goal", "subagent"])).toBe("stepcode");
  });

  test("a shape-only subagent plus goal collision stays ambiguous", () => {
    expect(detectHost(["subagent", "goal"])).toBe("ambiguous");
    expect(detectHost(["subagent", "goal", "team_task_create"])).toBe("dsh");
  });

  test("Qoder identity wins over shared Agent and Task tool shapes", () => {
    expect(detectHost(["qoder", "subagent_type", "Agent", "AskUserQuestion"])).toBe("qoder");
    expect(detectHost(["Agent"])).toBe("zcode");
  });

  test("skill roots resolve relative to the mounted plugin", () => {
    expect(resolveSkillRoot("qoder", { skill: "sample", rel: "references/example.md" }))
      .toBe("./skills/sample/references/example.md");
  });
});

describe("Devin host capabilities", () => {
  for (const signal of ["run_subagent", "read_subagent", "message_user", "devin_*"] as const) {
    test(`${signal} identifies Devin before generic namespace signals`, () => {
      expect(detectHost([signal])).toBe("devin");
      expect(detectHost([signal, "functions.*", "tool_search"])).toBe("devin");
    });
  }

  test("empty and unknown signals remain ambiguous", () => {
    expect(detectHost([])).toBe("ambiguous");
    expect(detectHost(["unknown" as never])).toBe("ambiguous");
  });

  test("skill roots follow the installed plugin mount with optional relative paths", async () => {
    const manifest = await Bun.file(new URL("../../../../.devin-plugin/plugin.json", import.meta.url)).json();
    const skill = "sample-skill";
    const base = `${manifest.skills}${skill}`;
    expect(resolveSkillRoot("devin", { skill })).toBe(base);
    expect(resolveSkillRoot("devin", { skill, rel: "" })).toBe(base);
    expect(resolveSkillRoot("devin", { skill, rel: "references/example.md" })).toBe(`${base}/references/example.md`);
  });
});

describe("detectHost -- every dsh delegation token resolves to dsh", () => {
  for (const signal of ["subagent", "team_task_create"] as const) {
    test(`${signal} -> dsh`, () => {
      expect(detectHost([signal])).toBe("dsh");
    });
  }

  test("a subagent + team task-board token pair -> dsh", () => {
    expect(detectHost(["subagent", "team_task_create"])).toBe("dsh");
  });
});

describe("detectHost -- the other rows keep their order", () => {
  test("question alone -> opencode", () => {
    expect(detectHost(["question"])).toBe("opencode");
  });

  test("subagent_type wins over a dsh token (cursor row stays first)", () => {
    expect(detectHost(["subagent_type", "team_task_create"])).toBe("cursor");
  });
});

describe("Antigravity CLI (agy) host capabilities", () => {
  for (const signal of ["invoke_subagent", "define_subagent", "manage_subagents", "ask_question", "update_steps"] as const) {
    test(`${signal} identifies agy before cursor/opencode/codex`, () => {
      expect(detectHost([signal])).toBe("agy");
      expect(detectHost([signal, "subagent_type", "plan_slash"])).toBe("agy");
    });
  }

  test("devin still takes precedence over agy", () => {
    expect(detectHost(["run_subagent", "invoke_subagent"])).toBe("devin");
  });

  test("resolveSkillRoot resolves agy global plugin skill path", () => {
    expect(resolveSkillRoot("agy", { skill: "mstar-host" })).toBe(
      "~/.gemini/config/plugins/morning-star-harness/skills/mstar-host",
    );
    expect(resolveSkillRoot("agy", { skill: "mstar-host", rel: "references/agy.md" })).toBe(
      "~/.gemini/config/plugins/morning-star-harness/skills/mstar-host/references/agy.md",
    );
  });
});
