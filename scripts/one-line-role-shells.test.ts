/**
 * one-line-role-shells.test.ts — Guard: every leaf host shell carries one
 * operative direct binding plus host-required metadata. Expected role ids come
 * from the engine's canonical inventory, never a second hand-maintained list.
 * Covers root agents, Codex, Antigravity (agy) and the OpenCode direct overlays.
 * see docs/adr/proposed/architecture/2026-12-09-one-line-agent-role-binding.md
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseDocument } from "yaml";
import { CANONICAL_ROLE_IDS, LEAD_ROLE_ID } from "../packages/engine/src/domains/lint/role-inventory.ts";

const ROOT = join(import.meta.dir, "..");
const LEAF_ROLE_IDS = CANONICAL_ROLE_IDS.filter((roleId) => roleId !== LEAD_ROLE_ID).sort();
const DIRECT_OVERLAYS = ["packages/opencode/agents/drt.md", "packages/opencode-v2/agents/drt.md"] as const;

const ROUTING_PROCEDURE =
  /Boot|Mandatory First Steps|references\/|mstar-harness-core|mstar-host|Completion Report|Do not spawn|Morning Star Role Binding/;

function operativeLine(body: string, file: string): string {
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1) throw new Error(`${file}: expected exactly one operative instruction line, found ${lines.length}`);
  return lines[0]!;
}

function namesDrtSkill(text: string): boolean {
  return /\bdrt\b/.test(text);
}

function namedRoleIds(text: string): string[] {
  return CANONICAL_ROLE_IDS.filter((roleId) => new RegExp(`(^|[^a-z0-9-])${roleId}([^a-z0-9-]|$)`).test(text));
}

function readShell(file: string): { frontmatter: Record<string, unknown>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(join(ROOT, file), "utf8"));
  if (match === null) throw new Error(`${file}: no closed YAML frontmatter block`);
  const frontmatter: unknown = parseDocument(match[1]!).toJS();
  if (frontmatter === null || typeof frontmatter !== "object") throw new Error(`${file}: frontmatter is not a mapping`);
  return { frontmatter: frontmatter as Record<string, unknown>, body: match[2]! };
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
      expect(namesDrtSkill(line)).toBe(true);
      expect(namedRoleIds(line)).toEqual([roleId]);
      expect(line).not.toMatch(ROUTING_PROCEDURE);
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
      expect(namesDrtSkill(line)).toBe(true);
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
      expect(namesDrtSkill(line)).toBe(true);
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
      expect(namesDrtSkill(line)).toBe(true);
      expect(namedRoleIds(line)).toEqual([]);
      expect(line).not.toMatch(ROUTING_PROCEDURE);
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

describe("generated host mirrors", () => {
  for (const mirror of MIRRORS) {
    const built = existsSync(join(ROOT, mirror));
    const overlays = mirror.startsWith("packages/opencode") ? ["drt", "project-manager"] : [];
    const expected = [...LEAF_ROLE_IDS, ...overlays].sort();

    test.skipIf(!built)(`${mirror}: exposes every canonical role id`, () => {
      expect(stems(mirror, ".md")).toEqual(expected);
    });

    for (const roleId of LEAF_ROLE_IDS) {
      test.skipIf(!built)(`${mirror}: ${roleId} keeps its binding, mode and permissions`, () => {
        const canonical = readShell(`agents/${roleId}.md`);
        const published = readShell(`${mirror}/${roleId}.md`);
        expect(published.frontmatter).toEqual(canonical.frontmatter);
        const line = operativeLine(published.body, `${mirror}/${roleId}.md`);
        expect(namesDrtSkill(line)).toBe(true);
        expect(namedRoleIds(line)).toEqual([roleId]);
        expect(line).not.toMatch(ROUTING_PROCEDURE);
      });
    }

    if (mirror.startsWith("packages/opencode")) {
      test.skipIf(!built)(`${mirror}: carries the primary overlays`, () => {
        const direct = readShell(`${mirror}/drt.md`);
        expect(direct.frontmatter).toEqual(readShell(DIRECT_OVERLAYS[0]).frontmatter);
        const lead = readShell(`${mirror}/project-manager.md`);
        expect(lead.frontmatter.name).toBe(LEAD_ROLE_ID);
        expect(lead.frontmatter.mode).toBe("primary");
        expect(record(lead.frontmatter.permission, "project-manager").task).toEqual({ "*": "allow" });
        expect(lead.body).not.toContain("act as");
      });
    }
  }
});
