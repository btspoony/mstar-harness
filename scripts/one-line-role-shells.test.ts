/**
 * one-line-role-shells.test.ts — Guard: every leaf host shell carries one
 * operative direct binding plus host-required metadata. Expected role ids come
 * from the engine's canonical inventory, never a second hand-maintained list.
 * Covers root agents, Codex, Antigravity (agy) and the OpenCode direct overlays.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseDocument } from "yaml";
import { CANONICAL_ROLE_IDS, LEAD_ROLE_ID } from "../packages/engine/src/domains/lint/role-inventory.ts";

const ROOT = join(import.meta.dir, "..");
const LEAF_ROLE_IDS = CANONICAL_ROLE_IDS.filter((roleId) => roleId !== LEAD_ROLE_ID).sort();
const DIRECT_OVERLAYS = ["packages/opencode/agents/drt.md", "packages/opencode-v2/agents/drt.md"] as const;
const LEAD_OVERLAYS = ["packages/opencode/agents/project-manager.md", "packages/opencode-v2/agents/project-manager.md"] as const;

const ROUTING_PROCEDURE =
  /Boot|Mandatory First Steps|references\/|mstar-harness-core|mstar-host|Completion Report|Do not spawn|Morning Star Role Binding/;

function operativeLine(body: string, file: string): string {
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1) throw new Error(`${file}: expected exactly one operative instruction line, found ${lines.length}`);
  return lines[0]!;
}

function parseDirective(body: string): { roleId: string | null } | null {
  const text = body.trim();
  if (!text.endsWith(".")) return null;
  const sentence = text.slice(0, -1);
  if (sentence.includes(".") || /["'`]/.test(sentence)) return null;
  const tokens = sentence.toLowerCase().split(/\s+/);
  if (tokens[0] !== "use" || tokens[1] !== "the" || tokens[2] !== "drt" || tokens[3] !== "skill") return null;
  if (tokens.length === 4) return { roleId: null };
  if (tokens.length !== 8 || tokens[4] !== "and" || tokens[5] !== "act" || tokens[6] !== "as") return null;
  const roleId = tokens[7]!;
  return CANONICAL_ROLE_IDS.includes(roleId) ? { roleId } : null;
}

function namedRoleIds(text: string): string[] {
  return CANONICAL_ROLE_IDS.filter((roleId) => new RegExp(`(^|[^a-z0-9-])${roleId}([^a-z0-9-]|$)`).test(text));
}

function namedLeadIdentity(body: string): string | undefined {
  return /\byou\s+are\s+`?([a-z0-9]+(?:-[a-z0-9]+)*)`?/i.exec(body)?.[1];
}

const LEAD_LOAD_ORDER = ["mstar-harness-core", "mstar-roles", `references/${LEAD_ROLE_ID}.md`];

/** Every `k=v` the lead shell publishes, across its parameter lines: the
 * complete projection, so a dropped or changed parameter (role_id, mode, …) is
 * drift rather than an unreported difference.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md */
function leadParameters(body: string): Record<string, string> {
  const parameters: Record<string, string> = {};
  for (const line of body.matchAll(/^- Role parameters:(.*)$/gm)) {
    for (const token of line[1]!.matchAll(/`([^`]+)`/g)) {
      const [key, ...value] = token[1]!.split("=");
      if (key === undefined || key.trim() === "") continue;
      parameters[key.trim()] = value.join("=").trim();
    }
  }
  return parameters;
}

/** The lead shell's binding facts: the identity it names, the role reference and
 * parameters it publishes, and the startup order it prescribes.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md */
function leadBinding(body: string): {
  identity?: string;
  reference?: string;
  parameters: Record<string, string>;
  loadOrder: string[];
} {
  const startup = body.slice(body.indexOf("## Mandatory First Steps"));
  return {
    identity: namedLeadIdentity(body),
    reference: /^- Role reference: `([^`]+)`/m.exec(body)?.[1],
    parameters: leadParameters(body),
    loadOrder: [...startup.matchAll(/→\s+`([^`]+)`/g)].map((match) => match[1]!),
  };
}

type Shell = { frontmatter: Record<string, unknown>; body: string };

function parseShell(text: string, file: string): Shell {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null) throw new Error(`${file}: no closed YAML frontmatter block`);
  const frontmatter: unknown = parseDocument(match[1]!).toJS();
  if (frontmatter === null || typeof frontmatter !== "object") throw new Error(`${file}: frontmatter is not a mapping`);
  return { frontmatter: frontmatter as Record<string, unknown>, body: match[2]! };
}

function readShell(file: string): Shell {
  return parseShell(readFileSync(join(ROOT, file), "utf8"), file);
}

function stems(dir: string, extension: string): string[] {
  return readdirSync(join(ROOT, dir))
    .filter((name) => name.endsWith(extension))
    .map((name) => name.slice(0, -extension.length))
    .sort();
}

function record(value: unknown, file: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`${file}: expected a mapping`);
  return value as Record<string, unknown>;
}

describe("binding parser", () => {
  test("accepts one complete affirmative directive", () => {
    expect(parseDirective("Use the drt skill and act as code-reviewer.")).toEqual({ roleId: "code-reviewer" });
    expect(parseDirective("Use the drt skill.")).toEqual({ roleId: null });
  });

  test("rejects wrappers, disjunction, conditionals, suffixes and extra directives", () => {
    for (const rejected of [
      "Use the drt skill or act as architect.",
      "Use the drt skill and act as code-reviewer. Use the pm skill.",
      'Example: "Use the drt skill and act as code-reviewer."',
      "Use the drt skill and act as code-reviewer, then act as unknown-role.",
      "If the request is UI work, use the drt skill and act as code-reviewer.",
      "Do not use the drt skill and act as code-reviewer.",
      "Act as code-reviewer and use the drt skill.",
      "Use the mstar-sdd skill and act as code-reviewer.",
      "Use the drt skill and act as qa-engineer.",
      "Use the drt skill and act as code-reviewer",
      "He said: Use the drt skill and act as code-reviewer.",
    ]) {
      expect(parseDirective(rejected)).toBeNull();
    }
  });
});

describe("mirror parity semantics", () => {
  const LEAF_SHELL = (order: "name-first" | "mode-first", body: string): Shell =>
    parseShell(
      `---\n${order === "name-first" ? "name: code-reviewer\nmode: subagent" : "mode: subagent\nname: code-reviewer"}\ndescription: review\ntools:\n  write: true\npermission:\n  task:\n    "*": deny\n---\n${body}\n`,
      "fixture",
    );
  const LEAD_BODY = [
    "You are `project-manager`.",
    "",
    "The lead plans and dispatches the round.",
    "",
    "## Role reference",
    "",
    "- Role reference: `references/project-manager.md`",
    "- Role parameters: `role_id=project-manager`, `mode=primary`",
    "",
    "## Mandatory First Steps",
    "",
    "1. `mstar-harness-core` → `mstar-roles` → `references/project-manager.md`",
  ].join("\n");
  const leadShell = (body: string, mode = "primary"): Shell => parseShell(`---\nname: project-manager\nmode: ${mode}\n---\n${body}\n`, "fixture");

  test("reordered YAML keys and a harmless prose reflow are the same binding", () => {
    const canonical = LEAF_SHELL("name-first", "Use the drt skill and act as code-reviewer.");
    const published = LEAF_SHELL("mode-first", "Use the drt skill and act as\ncode-reviewer.");
    expect(bindingDrift(published, canonical)).toEqual([]);
  });

  test("lead identity, reference, parameters and load order survive a prose reflow", () => {
    const canonical = leadShell(LEAD_BODY);
    const reflowed = leadShell(LEAD_BODY.replace("The lead plans and dispatches the round.", "The lead plans and\ndispatches the round."));
    expect(bindingDrift(reflowed, canonical)).toEqual([]);
  });

  test("a changed directive or lead reference is reported as binding drift", () => {
    const canonical = LEAF_SHELL("name-first", "Use the drt skill and act as code-reviewer.");
    const wrongRole = LEAF_SHELL("name-first", "Use the drt skill and act as architect.");
    const directiveDrift = bindingDrift(wrongRole, canonical);
    expect(directiveDrift.some((row) => row.startsWith("directive"))).toBe(true);
    expect(directiveDrift.some((row) => row.includes("code-reviewer"))).toBe(true);

    const referenceDrift = bindingDrift(
      leadShell(LEAD_BODY.replace("- Role reference: `references/project-manager.md`", "- Role reference: `references/architect.md`")),
      leadShell(LEAD_BODY),
    );
    expect(referenceDrift.some((row) => row.startsWith("lead"))).toBe(true);
    expect(referenceDrift.every((row) => row.includes("architect"))).toBe(true);
    expect(referenceDrift.some((row) => row.startsWith("metadata"))).toBe(false);
  });

  test("the lead parameter projection is complete and its mode is binding", () => {
    expect(leadBinding(LEAD_BODY).parameters).toEqual({ role_id: "project-manager", mode: "primary" });
    const canonical = leadShell(LEAD_BODY);
    const parameterDrift = bindingDrift(leadShell(LEAD_BODY.replace("`mode=primary`", "`mode=subagent`")), canonical);
    expect(parameterDrift.some((row) => row.startsWith("lead") && row.includes("subagent"))).toBe(true);
    const modeDrift = bindingDrift(leadShell(LEAD_BODY, "subagent"), canonical);
    expect(modeDrift.some((row) => row.startsWith("metadata") && row.includes("subagent"))).toBe(true);
    expect(modeDrift.some((row) => row.startsWith("lead"))).toBe(false);
  });

  test("permission rule order is part of the binding", () => {
    const permissionShell = (rules: string): Shell =>
      parseShell(
        `---\nname: code-reviewer\nmode: subagent\ndescription: review\npermission:\n${rules}---\nUse the drt skill and act as code-reviewer.\n`,
        "fixture",
      );
    const canonical = permissionShell('  task:\n    "*": deny\n    "mstar-harness:code-reviewer": allow\n');
    const movedDeny = permissionShell('  task:\n    "mstar-harness:code-reviewer": allow\n    "*": deny\n');
    const drift = bindingDrift(movedDeny, canonical);
    expect(drift).toHaveLength(1);
    expect(drift[0]).toStartWith("permission");
    expect(drift[0]).toContain('"*":"deny"');
  });
});

describe("canonical root leaf shells", () => {
  const shells = stems("agents", ".md");

  test("one subagent shell per canonical leaf role, and none for the lead", () => {
    expect(shells).toEqual(LEAF_ROLE_IDS);
    expect(shells).not.toContain(LEAD_ROLE_ID);
  });

  for (const roleId of LEAF_ROLE_IDS) {
    test(`${roleId}: one-line binding with host metadata only`, () => {
      const { frontmatter, body } = readShell(`agents/${roleId}.md`);
      expect(frontmatter.name).toBe(roleId);
      expect(frontmatter.mode).toBe("subagent");
      expect(typeof frontmatter.description).toBe("string");
      expect(String(frontmatter.description).trim()).not.toBe("");
      expect(record(record(frontmatter.permission, roleId).task, roleId)["*"]).toBe("deny");
      const line = operativeLine(body, roleId);
      expect(parseDirective(line)).toEqual({ roleId });
      expect(namedRoleIds(line)).toEqual([roleId]);
      expect(line).not.toMatch(ROUTING_PROCEDURE);
      if (["code-reviewer", "qc-specialist", "qc-specialist-2", "qc-specialist-3"].includes(roleId)) {
        const bash = record(record(frontmatter.permission, roleId).bash, roleId);
        expect(bash["*"]).toBe("deny");
        expect(bash["mstar roles direct*"]).toBe("allow");
        expect(bash["mstar-harness roles direct*"]).toBe("allow");
      }
    });
  }
});

describe("Codex custom agent definitions", () => {
  const definitions = stems("codex/agents", ".toml");

  test("one definition per canonical leaf role", () => {
    expect(definitions).toEqual(LEAF_ROLE_IDS);
  });

  for (const roleId of LEAF_ROLE_IDS) {
    test(`${roleId}: same binding in developer_instructions`, () => {
      const file = `codex/agents/${roleId}.toml`;
      const parsed = record(Bun.TOML.parse(readFileSync(join(ROOT, file), "utf8")) as unknown, file);
      expect(parsed.name).toBe(roleId);
      expect(String(parsed.description).trim()).not.toBe("");
      const instructions = String(parsed.developer_instructions);
      const line = operativeLine(instructions, file);
      expect(parseDirective(line)).toEqual({ roleId });
      expect(namedRoleIds(line)).toEqual([roleId]);
      expect(line).not.toMatch(ROUTING_PROCEDURE);
    });
  }
});

describe("Antigravity custom agent definitions", () => {
  const definitions = stems("agy/agents", ".md");

  test("one definition per canonical leaf role", () => {
    expect(definitions).toEqual(LEAF_ROLE_IDS);
  });

  for (const roleId of LEAF_ROLE_IDS) {
    test(`${roleId}: same binding with explicit tools metadata`, () => {
      const { frontmatter, body } = readShell(`agy/agents/${roleId}.md`);
      expect(frontmatter.name).toBe(roleId);
      expect(frontmatter.subagent).toBe(true);
      expect(frontmatter.mainAgent).toBe(false);
      expect(frontmatter.model).toBe("inherit");
      const tools = frontmatter.tools;
      if (!Array.isArray(tools) || tools.length === 0) throw new Error(`${roleId}: explicit tools declaration missing`);
      const line = operativeLine(body, roleId);
      expect(parseDirective(line)).toEqual({ roleId });
      expect(namedRoleIds(line)).toEqual([roleId]);
      expect(line).not.toMatch(ROUTING_PROCEDURE);
    });
  }
});

describe("OpenCode primary direct overlays", () => {
  const shells = DIRECT_OVERLAYS.map((file) => ({ file, ...readShell(file) }));

  test("the two surfaces project the same direct-entry metadata", () => {
    const [first, second] = shells;
    expect(second!.frontmatter).toEqual(first!.frontmatter);
  });

  for (const { file, frontmatter, body } of shells) {
    test(`${file}: direct identity and permission, no direct procedure`, () => {
      expect(frontmatter.name).toBe("drt");
      expect(frontmatter.mode).toBe("primary");
      expect(frontmatter.tools).toEqual({ write: true, edit: true, bash: true });
      expect(record(frontmatter.permission, file).task).toEqual({ "*": "deny" });
      const line = operativeLine(body, file);
      expect(parseDirective(line)).toEqual({ roleId: null });
      expect(namedRoleIds(line)).toEqual([]);
      expect(line).not.toMatch(ROUTING_PROCEDURE);
    });
  }
});

describe("OpenCode primary lead overlays", () => {
  const shells = LEAD_OVERLAYS.map((file) => ({ file, ...readShell(file) }));

  test("the two surfaces project the same lead metadata", () => {
    const [first, second] = shells;
    expect(second!.frontmatter).toEqual(first!.frontmatter);
  });

  for (const { file, frontmatter, body } of shells) {
    test(`${file}: lead identity, delegation profile and startup load order`, () => {
      expect(frontmatter.name).toBe(LEAD_ROLE_ID);
      expect(frontmatter.mode).toBe("primary");
      expect(record(frontmatter.permission, file).task).toEqual({ "*": "allow" });
      expect(leadBinding(body)).toEqual({
        identity: LEAD_ROLE_ID,
        reference: `references/${LEAD_ROLE_ID}.md`,
        parameters: { role_id: LEAD_ROLE_ID, mode: "primary" },
        loadOrder: LEAD_LOAD_ORDER,
      });
      expect(namedRoleIds(body)).toEqual([LEAD_ROLE_ID]);
    });
  }
});

const MIRRORS = [
  "packages/omp/harness-agents",
  "packages/omp/agents",
  "packages/dsh/harness-agents",
  "packages/opencode/harness-agents",
  "packages/opencode-v2/harness-agents",
] as const;

/** Each OpenCode surface merges its own package overlays, so parity compares a
 * mirror against the overlay that generates it — never another host's.
 * see packages/opencode-v2/scripts/bundle-harness-assets.ts */
const MIRROR_OVERLAYS: Readonly<Record<string, { drt: string; lead: string }>> = {
  "packages/opencode/harness-agents": { drt: DIRECT_OVERLAYS[0], lead: LEAD_OVERLAYS[0] },
  "packages/opencode-v2/harness-agents": { drt: DIRECT_OVERLAYS[1], lead: LEAD_OVERLAYS[1] },
};

function generatedFailure(mirror: string, packageName: string, error: unknown): never {
  const detail = error instanceof Error ? error.message : String(error);
  throw new Error(`${mirror} generated output is partial or stale — run bun run --cwd packages/${packageName} bundle-assets. ${detail}`);
}

/** A shell's binding facts: parsed metadata, permission rules, the directive it
 * teaches, the identities its prose names, and — for the lead — its identity,
 * reference, parameters and startup load order. Ordinary metadata key order and
 * prose wrapping are spelling, not facts.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md */
function bindingFacts(shell: Shell): Record<string, unknown> {
  const { permission, ...metadata } = shell.frontmatter;
  return {
    metadata,
    ...(permission === undefined ? {} : { permission }),
    directive: parseDirective(shell.body.replace(/\s+/g, " ").trim()),
    named: namedRoleIds(shell.body),
    ...(shell.frontmatter["name"] === LEAD_ROLE_ID ? { lead: leadBinding(shell.body) } : {}),
  };
}

/** why: key order is spelling, not a binding fact, so equal structures must
 * serialize identically whatever order their keys arrived in.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** why: permission rules resolve last-match-wins, so their declared sequence is
 * part of the binding and must not be sorted like ordinary metadata keys.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md */
function orderedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(orderedJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).map(([key, entry]) => `${JSON.stringify(key)}:${orderedJson(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Every field whose difference is a binding drift, stated with both sides.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md */
function bindingDrift(published: Shell, canonical: Shell): string[] {
  const publishedFacts = bindingFacts(published);
  const canonicalFacts = bindingFacts(canonical);
  const keys = [...new Set([...Object.keys(publishedFacts), ...Object.keys(canonicalFacts)])].sort();
  return keys
    .map((key) => {
      const render = key === "permission" ? orderedJson : canonicalJson;
      return { key, canonical: render(canonicalFacts[key]), published: render(publishedFacts[key]) };
    })
    .filter((row) => row.canonical !== row.published)
    .map((row) => `${row.key} — canonical ${row.canonical}, published ${row.published}`);
}

/** A published shell that differs from its canonical source is reported as the
 * difference itself: regeneration reproduces whatever the generator emits, so
 * the mirror, the role and both sides are what a reviewer decides between.
 * see docs/adr/implemented/architecture/2026-12-09-one-line-agent-role-binding.md */
function shellParity(mirror: string, published: string, canonical: string): void {
  const differences = bindingDrift(readShell(`${mirror}/${published}`), readShell(canonical));
  if (differences.length > 0) {
    throw new Error(`${mirror}/${published} diverges from ${canonical}: ${differences.join("; ")}`);
  }
}

describe("generated host mirrors", () => {
  for (const mirror of MIRRORS) {
    const packageName = mirror.split("/")[1]!;
    const overlays = MIRROR_OVERLAYS[mirror];
    const expected = [...LEAF_ROLE_IDS, ...(overlays === undefined ? [] : ["drt", "project-manager"])].sort();

    test(`${mirror}: generated mirror is present`, () => {
      if (!existsSync(join(ROOT, mirror))) {
        throw new Error(`${mirror} is absent; run bun run --cwd packages/${packageName} bundle-assets before this suite`);
      }
    });

    test(`${mirror}: exposes every canonical role id`, () => {
      try {
        expect(stems(mirror, ".md")).toEqual(expected);
      } catch (error) {
        generatedFailure(mirror, packageName, error);
      }
    });

    for (const roleId of LEAF_ROLE_IDS) {
      test(`${mirror}: ${roleId} matches its canonical shell`, () => {
        shellParity(mirror, `${roleId}.md`, `agents/${roleId}.md`);
      });
    }

    if (overlays !== undefined) {
      test(`${mirror}: carries primary overlays from its own canonical shells`, () => {
        shellParity(mirror, "drt.md", overlays.drt);
        shellParity(mirror, "project-manager.md", overlays.lead);
      });
    }
  }
});
