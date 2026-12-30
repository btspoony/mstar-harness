import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPacketIndex, extractDecisions, extractPendingDecisions, readOwnerDecisions } from "@mstar-harness/engine/view";
import { appendDecision, buildPacketCatalog } from "../src/view/decisions.js";
import { buildPromoteDraftCommand, classifyDecisionActionTone } from "../../cli/web-view/decisions.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function createRoots() {
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-view-skill-promo-"));
  dirs.push(root);
  const roots = {
    notes: path.join(root, ".mstar", "notes"),
    iterations: path.join(root, ".mstar", "iterations"),
    evidence: path.join(root, ".mstar", "evidence"),
  };
  mkdirSync(roots.notes, { recursive: true });
  mkdirSync(roots.iterations, { recursive: true });
  mkdirSync(roots.evidence, { recursive: true });
  return { root, roots };
}

function writeDraft(notesDir: string, date: string, slug: string): string {
  const dir = path.join(notesDir, date, "skill-drafts", slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "SKILL.md"), [
    "---",
    `name: ${slug}`,
    "description: Use when a repeated workflow matches the draft.",
    "kind: promoted-bug",
    "sync_commit: abcdef1234567890abcdef1234567890abcdef12",
    "covered_paths:",
    "  - packages/demo/**",
    "source_refs:",
    "  - drift:workflow.review.judgment",
    "---",
    "",
    "# Draft Skill",
    "",
    "Draft status: generated; needs review.",
    "",
  ].join("\n"), "utf8");
  return dir;
}

describe("mstar view skill-promotion preview & decision card", () => {
  test("indexes skill-drafts/<slug> as individual packets with skill-promotion decisions", () => {
    const { roots } = createRoots();
    writeDraft(roots.notes, "2026-12-29", "review-judgment");
    writeDraft(roots.notes, "2026-12-29", "safe-retries");

    const packets = buildPacketIndex(roots);
    expect(packets.map((p) => p.bundleId).sort()).toEqual([
      "notes:2026-12-29/skill-drafts/review-judgment",
      "notes:2026-12-29/skill-drafts/safe-retries",
    ]);
    const target = packets.find((p) => p.bundleId.endsWith("/review-judgment"))!;
    expect(target.kind).toBe("skill-draft");

    const decisions = extractDecisions(target);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      kind: "skill-promotion",
      decisionKey: "promote:review-judgment",
      targetRevision: "r1",
      preview: {
        skillName: "review-judgment",
        draftKind: "promoted-bug",
        sourceRefs: ["drift:workflow.review.judgment"],
        coveredPaths: ["packages/demo/**"],
      },
    });
    expect(decisions[0]!.options.map((o) => o.id)).toEqual([
      "approve-promote",
      "keep-as-knowledge",
      "dismiss",
    ]);
  });

  test("records Approve Promote / Keep as Knowledge / Dismiss in append-only owner-decisions.md", () => {
    const { root, roots } = createRoots();
    const approveDir = writeDraft(roots.notes, "2026-12-29", "approve-me");
    const keepDir = writeDraft(roots.notes, "2026-12-29", "keep-me");

    const approveResult = appendDecision(roots, {
      bundleId: "notes:2026-12-29/skill-drafts/approve-me",
      decisionKey: "promote:approve-me",
      targetRevision: "r1",
      action: "approve-promote",
    }, { readOnly: false });
    expect(approveResult.ok).toBe(true);

    const keepResult = appendDecision(roots, {
      bundleId: "notes:2026-12-29/skill-drafts/keep-me",
      decisionKey: "promote:keep-me",
      targetRevision: "r1",
      action: "keep-as-knowledge",
    }, { readOnly: false });
    expect(keepResult.ok).toBe(true);

    expect(existsSync(path.join(approveDir, "owner-decisions.md"))).toBe(true);
    expect(existsSync(path.join(root, ".mstar", "store.db"))).toBe(false);
    expect(readOwnerDecisions(approveDir).active[0]?.action).toBe("approve-promote");
    expect(readFileSync(path.join(keepDir, "owner-decisions.md"), "utf8")).toContain("keep-as-knowledge");

    const catalog = buildPacketCatalog(roots, "secret");
    const approvePacket = catalog.packets.find((p) => p.bundleId.endsWith("/approve-me"))!;
    const keepPacket = catalog.packets.find((p) => p.bundleId.endsWith("/keep-me"))!;
    expect(approvePacket.pendingCount).toBe(0);
    expect(approvePacket.approvedCount).toBe(1);
    expect(keepPacket.pendingCount).toBe(0);
    expect(keepPacket.approvedCount).toBe(0);
    expect(keepPacket.changesRequestedCount).toBe(1);

    const packets = buildPacketIndex(roots);
    expect(extractPendingDecisions(packets.find((p) => p.bundleId.endsWith("/approve-me"))!)).toHaveLength(0);

    expect(classifyDecisionActionTone("approve-promote")).toBe("approved");
    expect(classifyDecisionActionTone("keep-as-knowledge")).toBe("changes_requested");
    expect(classifyDecisionActionTone("dismiss")).toBe("changes_requested");
    expect(buildPromoteDraftCommand({ action: "approve-promote" }, {
      kind: "skill-promotion",
      bundleId: "notes:2026-12-29/skill-drafts/approve-me",
      preview: { draftDir: approveDir },
    })).toBe(`mstar skill-draft promote ${approveDir} --to workflow-skill`);
    expect(buildPromoteDraftCommand({ action: "approve-promote" }, {
      kind: "skill-promotion",
      bundleId: "notes:2026-12-29/skill-drafts/approve-me",
    })).toBe("mstar skill-draft promote .mstar/notes/2026-12-29/skill-drafts/approve-me --to workflow-skill");
    expect(buildPromoteDraftCommand({ action: "dismiss" }, {
      kind: "skill-promotion",
      bundleId: "notes:2026-12-29/skill-drafts/approve-me",
    })).toBeNull();
  });

  test("handles malformed skill-draft YAML frontmatter without crashing packet indexing", () => {
    const { roots } = createRoots();
    const brokenDir = path.join(roots.notes, "2026-12-29", "skill-drafts", "broken-yaml");
    mkdirSync(brokenDir, { recursive: true });
    writeFileSync(path.join(brokenDir, "SKILL.md"), "---\nname: [unterminated\n---\n\n# Broken Draft\n", "utf8");
    const catalog = buildPacketCatalog(roots, "secret");
    const packet = catalog.packets.find((p) => p.bundleId === "notes:2026-12-29/skill-drafts/broken-yaml");
    expect(packet).toBeDefined();
    expect(catalog.decisions.find((d) => d.bundleId === packet!.bundleId)).toMatchObject({
      kind: "skill-promotion",
      decisionKey: "promote:broken-yaml",
    });

    const revDir = path.join(roots.notes, "2026-12-29", "skill-drafts", "rev-two");
    mkdirSync(revDir, { recursive: true });
    writeFileSync(path.join(revDir, "SKILL.md"), "---\nname: rev-two\nrevision: r2\ndescription: Revised draft.\n---\n\n# Rev Two\n", "utf8");
    const revCatalog = buildPacketCatalog(roots, "secret");
    const revPacket = revCatalog.packets.find((p) => p.bundleId === "notes:2026-12-29/skill-drafts/rev-two");
    expect(revPacket?.targetRevision).toBe("r2");
  });
});
