/**
 * Engine roles module — role mapping/parameter-table validation and load-order lint.
 * see skills/mstar-roles/SKILL.md
 */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  DEV_TRACK_PARAMS,
  QC_REVIEWER_PARAMS,
  ROLE_MAPPING,
  SHARED_FAMILIES,
  lintLoadOrder,
  validateRoleMapping,
  type DevTrackParam,
  type QcReviewerParam,
  type RoleMappingEntry,
} from "../src/domains/lint/roles.js";
import { CANONICAL_ROLE_IDS, COORDINATOR_SEAT, DELEGATING_IDENTITIES, LAYER0_IDENTITIES } from "../src/domains/lint/role-inventory.js";
import { registeredPackSkills } from "../src/domains/lint/task-packs.js";
import type { GateResult } from "../src/kernel/core.js";

function resolveCorpusRoot(): string | null {
  const fromEnv = process.env.MSTAR_CONTROL_SKILLS;
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  let dir = import.meta.dir;
  for (;;) {
    const candidate = join(dir, "skills");
    if (existsSync(join(candidate, "mstar-roles", "SKILL.md"))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const CORPUS = resolveCorpusRoot();

function withRoot(prefix: string, fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeMappedFiles(dir: string, mapping: readonly RoleMappingEntry[]): void {
  for (const { reference } of mapping) {
    const p = join(dir, reference);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, "# fixture\n");
  }
}

const violationsOf = (result: GateResult): string[] => result.violations.map((v) => v.code);
const remap = (mutate: (m: RoleMappingEntry) => RoleMappingEntry): RoleMappingEntry[] => ROLE_MAPPING.map(mutate);

test("ROLE_MAPPING mirrors mstar-roles SSOT and matches agents/*.md inventory", () => {
  expect(ROLE_MAPPING.find((m) => m.agentId === "code-reviewer")?.reference).toBe("references/code-reviewer.md");
  const agentsDir = join(import.meta.dir, "..", "..", "..", "agents");
  const agentIds = readdirSync(agentsDir).filter((entry) => entry.endsWith(".md")).map((entry) => entry.replace(/\.md$/, "")).sort();
  expect(ROLE_MAPPING.map((row) => row.agentId).sort()).toEqual(agentIds);
  expect(ROLE_MAPPING).toHaveLength(12);
  expect(ROLE_MAPPING.map((row) => row.agentId)).not.toContain("project-manager");
  expect(CANONICAL_ROLE_IDS).toEqual(ROLE_MAPPING.map((row) => row.agentId));
  expect(LAYER0_IDENTITIES).toEqual(["orche", "mgr", "pm", "drt"]);
  expect(DELEGATING_IDENTITIES).toEqual(["orche", "mgr", "pm"]);
  expect(COORDINATOR_SEAT).toBe("pm");
});

describe("validateRoleMapping", () => {
  test.skipIf(CORPUS === null)("real corpus validates clean and rejects diverging or duplicate hub rows", () => {
    // see docs/adr/implemented/architecture/2026-12-24-layer0-identity-unification.md
    expect(validateRoleMapping(join(CORPUS as string, "mstar-roles"))).toEqual({ ok: true, violations: [] });

    withRoot("roles-hub-mismatch-", (dir) => {
      cpSync(join(CORPUS as string, "mstar-roles"), join(dir, "mstar-roles"), { recursive: true });
      const hub = join(dir, "mstar-roles", "SKILL.md");
      writeFileSync(hub, readFileSync(hub, "utf8").replace("| `architect` | `references/architect.md` |", "| `architect` | `references/nonexistent-role.md` |"));
      expect(violationsOf(validateRoleMapping(join(dir, "mstar-roles")))).toContain("roles.hub.mapping.mismatch");
    });

    const dupCases = [
      { name: "role reference", section: "## Role Reference Mapping", anchor: "| `architect` |", row: "| `architect` | `references/nonexistent-role.md` |" },
      { name: "dev track parameter", section: "### Dev track", anchor: "| `fullstack-dev` |", row: "| `fullstack-dev` | `parallel_secondary` |" },
      { name: "QC parameter", section: "### QC reviewer", anchor: "| `qc-specialist` |", row: "| `qc-specialist` | `9` | Wrong focus | `qc9` |" },
    ];
    for (const fixture of dupCases) {
      withRoot("roles-hub-duplicate-", (dir) => {
        cpSync(join(CORPUS as string, "mstar-roles"), join(dir, "mstar-roles"), { recursive: true });
        const hub = join(dir, "mstar-roles", "SKILL.md");
        const lines = readFileSync(hub, "utf8").split("\n");
        const sectionIndex = lines.findIndex((line) => line.startsWith(fixture.section));
        const relativeIndex = lines.slice(sectionIndex + 1).findIndex((line) => line.startsWith(fixture.anchor));
        expect(sectionIndex).toBeGreaterThanOrEqual(0);
        expect(relativeIndex).toBeGreaterThanOrEqual(0);
        lines.splice(sectionIndex + 1 + relativeIndex, 0, fixture.row);
        writeFileSync(hub, lines.join("\n"));
        const result = validateRoleMapping(join(dir, "mstar-roles"));
        expect(violationsOf(result)).toEqual(expect.arrayContaining(["roles.hub.mapping.duplicate", "roles.hub.mapping.mismatch"]));
        expect(result.violations.some((v) => v.code === "roles.hub.mapping.duplicate" && v.message.includes(fixture.name))).toBe(true);
      });
    }
  });

  test("missing and partial references flag only missing roles", () => {
    withRoot("roles-empty-", (dir) => {
      const result = validateRoleMapping(dir);
      expect(result.ok).toBe(false);
      expect(violationsOf(result)).toHaveLength(ROLE_MAPPING.length);
      expect(violationsOf(result).every((c) => c === "roles.mapping.reference.missing")).toBe(true);
    });
    withRoot("roles-partial-", (dir) => {
      mkdirSync(join(dir, "references"), { recursive: true });
      for (const f of ["prototyper.md", "architect.md", "frontend-dev.md"]) writeFileSync(join(dir, "references", f), "# fixture\n");
      const result = validateRoleMapping(dir);
      expect(result.ok).toBe(false);
      expect(violationsOf(result)).toHaveLength(ROLE_MAPPING.length - 3);
      expect(violationsOf(result).every((c) => c === "roles.mapping.reference.missing")).toBe(true);
    });
  });

  test.each([
    ["fullstack-dev-2", "references/fullstack-dev-2.md", "fullstack-dev"],
    ["qc-specialist-2", "references/qc-specialist-2.md", "qc-specialist"],
  ])("shared family %s must resolve to ONE shared file", (agentId, reference, family) => {
    withRoot("roles-family-", (dir) => {
      const diverging = remap((m) => (m.agentId === agentId ? { ...m, reference } : m));
      writeMappedFiles(dir, diverging);
      const result = validateRoleMapping(dir, { mapping: diverging });
      expect(result.ok).toBe(false);
      expect(violationsOf(result)).toContain("roles.mapping.family.shared");
      expect(violationsOf(result)).not.toContain("roles.mapping.reference.missing");
      expect(result.violations.find((v) => v.code === "roles.mapping.family.shared")?.message).toContain(family);
    });
  });

  test("family member absent from mapping flags member.missing without double-reporting", () => {
    withRoot("roles-family-missing-", (dir) => {
      const without = ROLE_MAPPING.filter((m) => m.agentId !== "qc-specialist-2");
      writeMappedFiles(dir, without);
      const result = validateRoleMapping(dir, { mapping: without });
      expect(violationsOf(result)).toContain("roles.mapping.family.member.missing");
      expect(violationsOf(result)).not.toContain("roles.mapping.family.shared");
    });
  });

  test("defaults and parameter tables validate clean and enforce QC/dev invariants", () => {
    withRoot("roles-params-", (dir) => {
      writeMappedFiles(dir, ROLE_MAPPING);
      expect(validateRoleMapping(dir).ok).toBe(true);
      expect(validateRoleMapping(dir, { devTrack: DEV_TRACK_PARAMS, qcReviewers: QC_REVIEWER_PARAMS }).ok).toBe(true);
      expect(new Set(QC_REVIEWER_PARAMS.map((p) => p.reviewerIndex))).toEqual(new Set([1, 2]));
      for (const p of QC_REVIEWER_PARAMS) expect(p.reportSuffix).toBe(`qc${p.reviewerIndex}`);
      expect(SHARED_FAMILIES.map((f) => f.family)).toEqual(["fullstack-dev", "qc-specialist"]);

      for (const indices of [[1, 1], [1], [1, 3]] as Array<Array<QcReviewerParam["reviewerIndex"]>>) {
        const result = validateRoleMapping(dir, { qcReviewers: QC_REVIEWER_PARAMS.map((p, i) => ({ ...p, reviewerIndex: indices[i] ?? 0 })) });
        expect(result.violations.find((v) => v.code === "roles.param.qc.index.set")?.severity).toBe("high");
      }
      const badSuffix = validateRoleMapping(dir, { qcReviewers: QC_REVIEWER_PARAMS.map((p) => (p.roleId === "qc-specialist" ? { ...p, reportSuffix: "review1" } : p)) });
      const suffixV = badSuffix.violations.find((x) => x.code === "roles.param.qc.suffix");
      expect(suffixV?.message).toContain("qc-specialist");
      expect(suffixV?.message).toContain("qc1");

      expect(violationsOf(validateRoleMapping(dir, { qcReviewers: QC_REVIEWER_PARAMS.map((p) => (p.roleId === "qc-specialist-2" ? { ...p, focus: "   " } : p)) }))).toContain("roles.param.qc.focus.missing");

      const unknownParams = validateRoleMapping(dir, {
        qcReviewers: [...QC_REVIEWER_PARAMS, { roleId: "qc-specialist-9", reviewerIndex: 1, focus: "x", reportSuffix: "qc1" }],
        devTrack: [...DEV_TRACK_PARAMS, { roleId: "fullstack-dev-9", track: "primary" }],
      });
      const missingMsgs = unknownParams.violations.filter((v) => v.code === "roles.param.role.missing").map((v) => v.message);
      expect(missingMsgs.some((m) => m.includes("qc-specialist-9"))).toBe(true);
      expect(missingMsgs.some((m) => m.includes("fullstack-dev-9"))).toBe(true);

      expect(violationsOf(validateRoleMapping(dir, { devTrack: [...DEV_TRACK_PARAMS, { roleId: "fullstack-dev", track: "primary" }] }))).toContain("roles.param.role.duplicate");
      expect(violationsOf(validateRoleMapping(dir, { devTrack: [{ roleId: "fullstack-dev", track: "tertiary" as DevTrackParam["track"] }] }))).toContain("roles.param.track");
    });
  });
});

describe("lintLoadOrder", () => {
  const HUB_OK =
    "## Load Order\n\n" +
    "This hub is the **single role-selection authority**.\n\n" +
    "1. Read this skill — **identity-first**: mission, scope, NEVER rules before any skill list.\n" +
    "2. Apply the Assignment **`Skill presets:`** decision — explicit `none` ⇒ no optional topic preset; " +
    "omitted on a substantive round ⇒ `standard`; **role-owned** methods load regardless of preset.\n" +
    "3. **Unknown preset** or missing required identity ⇒ Needs Context / Blocked.\n" +
    "4. Whenever `mstar-harness-core` is loaded it remains the global entry (conflict authority).\n";
  const REGISTERED_PACKS = new Set(["mstar-wish"]);
  const STANDALONE_PACK =
    "## Load Order\n\n" +
    "- Standalone task pack: lifecycle or authorization needs are an escalation \u2014 stop and hand off to the lead entry.\n" +
    "- Closure: `skill=mstar-wish; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n";

  test.skipIf(CORPUS === null)("real corpus topics, Layer 0 thin entries, Layer 3 methods, and roles hub pass", () => {
    const corpus = CORPUS as string;
    const registered = registeredPackSkills(corpus);
    const layer0 = ["orche", "mgr", "pm", "pm-iteration", "drt"];
    const record: Record<string, string> = {};
    for (const entry of readdirSync(corpus)) {
      const dir = join(corpus, entry);
      if (!statSync(dir).isDirectory()) continue;
      if (!entry.startsWith("mstar-") && !registered.has(entry) && !layer0.includes(entry)) continue;
      const skillMd = join(dir, "SKILL.md");
      if (existsSync(skillMd)) record[entry] = readFileSync(skillMd, "utf8");
    }
    for (const name of layer0) expect(Object.keys(record)).toContain(name);
    expect(lintLoadOrder(record, registered)).toEqual({ ok: true, violations: [] });
    expect(record.orche).not.toContain("Closure:");
    expect(record.orche).not.toContain("mstar-harness-core");
    expect(record.mgr).not.toContain("mstar-harness-core");
  });

  test("exemptions, heading shapes, empty/mixed records, and Layer 3 exact marker", () => {
    expect(lintLoadOrder({}).ok).toBe(true);
    expect(lintLoadOrder({ "mstar-harness-core": "# Core\nNo load order section.\n" }).ok).toBe(true);
    expect(lintLoadOrder({ "grill-me": "# Grill\n## Workflow\nDo the thing.\n" }).ok).toBe(true);
    expect(lintLoadOrder({ orche: "## Load Order\n\nOn demand: `references/report.md`.\n" })).toEqual({ ok: true, violations: [] });
    expect(lintLoadOrder({ "grill-me": "# Grill\n## Workflow\nDo the thing.\n" }, new Set(["custom-pack"])).ok).toBe(true);

    for (const name of ["mstar-doc-corpus", "mstar-solution-options", "mstar-feedback", "mstar-audit", "mstar-new-method"]) {
      expect(lintLoadOrder({ [name]: "## Load Order\nLifecycle-independent (Layer 3 pure domain method). Load on demand.\n" })).toEqual({ ok: true, violations: [] });
    }
    expect(lintLoadOrder({ "mstar-new-method": "## Load Order\nlifecycle-independent (layer 3 pure domain method)\n" }).ok).toBe(true);
    expect(violationsOf(lintLoadOrder({ "mstar-new-method": "## Load Order\nLifecycle-independent pure method.\n" }))).toEqual(["roles.loadorder.core.missing"]);

    for (const doc of [
      "## Load order（必读顺序）\n\n**首次 Read 本 skill 前：必须先 Read `mstar-harness-core`（SKILL.md）。**",
      "# Host\n## First action\n\nRead **`mstar-harness-core`** before this skill.\n",
      "## Load Order (Required)\n\n1. Read `mstar-harness-core` first (SKILL.md).\n",
    ]) expect(lintLoadOrder({ "mstar-topic": doc }).ok).toBe(true);

    const mixed = lintLoadOrder({
      "mstar-good": "## Load Order\nRead `mstar-harness-core` first.\n",
      "mstar-bad": "## Load Order\nRead `mstar-iteration` first.\n",
    });
    expect(mixed.violations).toHaveLength(1);
    expect(mixed.violations[0]?.message).toContain("mstar-bad");
  });

  test.each<[string, string, string]>([
    ["mstar-coding-behavior", "# Coding Behavior\n## Workflow\nInspect.\n", "roles.loadorder.section.missing"],
    ["mstar-coding-behavior-extra", "# Standalone topic\nStandalone use requires no other skill.\n", "roles.loadorder.section.missing"],
    ["mstar-other-topic", "# Standalone topic\nStandalone use requires no other skill.\n", "roles.loadorder.section.missing"],
    ["mstar-solution-options-extra", "# Standalone topic\nStandalone use requires no other skill.\n", "roles.loadorder.section.missing"],
    ["mstar-other-topic", "## Load Order\nStandalone use requires no other skill.\n", "roles.loadorder.core.missing"],
    ["mstar-host", "# Host\n## Detect active host\nSome table.\n", "roles.loadorder.section.missing"],
    ["mstar-host", "# Host\n## Load Order\nRead `mstar-iteration` first.\n", "roles.loadorder.core.missing"],
    ["mstar-x", "# X\n## Load Order\nRead `mstar-iteration` first.\n## Workflow\nRead `mstar-harness-core` here.\n", "roles.loadorder.core.missing"],
  ])("topic %s fails with %s", (skill, content, code) => {
    const result = lintLoadOrder({ [skill]: content });
    expect(result.ok).toBe(false);
    expect(violationsOf(result)).toContain(code);
  });

  test.each<[string, string, string, string | undefined]>([
    ["mstar-roles", "# Roles\n## Role Reference Mapping\ntable\n", "roles.loadorder.section.missing", undefined],
    ["mstar-roles", HUB_OK.replace("— **identity-first**: mission, scope, NEVER rules before any skill list.", "— read the reference."), "roles.loadorder.hub.bootstrap.missing", "identity-first"],
    ["mstar-roles", HUB_OK.replace("omitted on a substantive round ⇒ `standard`; ", ""), "roles.loadorder.hub.bootstrap.missing", "standard"],
    ["mstar-roles", HUB_OK.replace("**role-owned** methods load regardless of preset.", ""), "roles.loadorder.hub.bootstrap.missing", "role-owned"],
    ["mstar-roles", HUB_OK.replace("3. **Unknown preset** or missing required identity ⇒ Needs Context / Blocked.\n", ""), "roles.loadorder.hub.bootstrap.missing", "unknown preset"],
    ["mstar-roles", HUB_OK.replace("4. Whenever `mstar-harness-core` is loaded it remains the global entry (conflict authority).\n", ""), "roles.loadorder.core.missing", undefined],
    ["mstar-some-topic", HUB_OK.replace("4. Whenever `mstar-harness-core` is loaded it remains the global entry (conflict authority).\n", ""), "roles.loadorder.core.missing", undefined],
  ])("hub bootstrap %s rejects incomplete matrix with %s", (skill, content, code, token) => {
    const result = lintLoadOrder({ [skill]: content });
    expect(result.ok).toBe(false);
    expect(violationsOf(result)).toContain(code);
    if (token) expect(result.violations.find((x) => x.code === code)?.message).toContain(token);
    if (skill === "mstar-some-topic") expect(violationsOf(result)).not.toContain("roles.loadorder.hub.bootstrap.missing");
  });

  test("hub bootstrap passes with complete decision matrix", () => {
    expect(lintLoadOrder({ "mstar-roles": HUB_OK })).toEqual({ ok: true, violations: [] });
  });

  test.each<[string, string, string[]]>([
    ["mstar-wish", STANDALONE_PACK, []],
    ["mstar-other-pack", STANDALONE_PACK, ["roles.loadorder.standalone.unregistered"]],
    ["mstar-wish", STANDALONE_PACK.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", "mstar-harness-core opens for lifecycle work"), ["roles.loadorder.standalone.missing"]],
    ["mstar-wish", STANDALONE_PACK.replace("skill=mstar-wish", "skill=mstar-other"), ["roles.loadorder.standalone.missing"]],
    ["mstar-wish", STANDALONE_PACK.replace(" \u2014 stop and hand off to the lead entry", ""), ["roles.loadorder.standalone.missing"]],
    ["mstar-wish", `${STANDALONE_PACK}- On escalation load \`mstar-harness-core\` for lifecycle work.\n`, ["roles.loadorder.standalone.contradiction"]],
    ["mstar-wish", STANDALONE_PACK.replace("excluded=mstar-harness-core+mstar-roles+mstar-host`\n", "excluded=mstar-harness-core+mstar-roles+mstar-host` On escalation load `mstar-harness-core`.\n"), ["roles.loadorder.standalone.contradiction"]],
    ["mstar-wish", STANDALONE_PACK.replace("Standalone task pack: ", ""), ["roles.loadorder.standalone.missing"]],
  ])("standalone task pack %s produces expected violations", (skill, content, expected) => {
    const result = lintLoadOrder({ [skill]: content }, REGISTERED_PACKS);
    expect(expected.length === 0 ? result.ok : !result.ok).toBe(true);
    if (expected.length === 0) expect(result.violations).toEqual([]);
    else expect(violationsOf(result)).toEqual(expect.arrayContaining(expected));
  });

  test("registered non-mstar direct pack receives bounded-boot checks", () => {
    const pack =
      "## Load Order\n\n" +
      "- Standalone task pack: lifecycle or authorization needs are an escalation \u2014 stop and hand off to the lead entry.\n" +
      "- Closure: `skill=custom-pack; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n";
    expect(lintLoadOrder({ "custom-pack": pack }, new Set(["custom-pack"]))).toEqual({ ok: true, violations: [] });
    expect(violationsOf(lintLoadOrder({ "custom-pack": pack.replace("excluded=mstar-harness-core+mstar-roles+mstar-host", "excluded=mstar-roles+mstar-host") }, new Set(["custom-pack"])))).toContain("roles.loadorder.standalone.missing");
    expect(violationsOf(lintLoadOrder({ "custom-pack": `${pack}- On escalation load \`mstar-harness-core\`.\n` }, new Set(["custom-pack"])))).toEqual(["roles.loadorder.standalone.contradiction"]);
    expect(violationsOf(lintLoadOrder({ orche: pack.replaceAll("skill=custom-pack", "skill=orche") }, new Set()))).toEqual(["roles.loadorder.standalone.unregistered"]);
    expect(violationsOf(lintLoadOrder({ "custom-pack": "## Load Order\n\nNo pack declaration.\n" }, new Set(["custom-pack"])))).toContain("roles.loadorder.standalone.missing");
  });
});
