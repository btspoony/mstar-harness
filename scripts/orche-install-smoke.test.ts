/**
 * scripts/orche-install-smoke.test.ts — the `orche` Layer 0 thin entry resolves its References table.
 *
 * Contract: see skills/orche/SKILL.md § Entry, § Missing channel and § References. The card has
 * no legacy Closure line; cold start loads only the card and names no core, roles or host load;
 * each host signal resolves the card plus references/channel.md; a missing or dangling page
 * blocks startup with the card's named refusal and recovery.
 *
 * This is a static contract fixture: it installs the skill into a temporary project and reads
 * files there. It runs no agent, host or plugin, and it does not prove the fixture process is
 * sandboxed or that no other dependency could exist.
 *
 * Run: bun test scripts/orche-install-smoke.test.ts
 */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACK = "orche";
const COLD_START_FORBIDDEN = ["mstar-harness-core", "mstar-roles", "mstar-host"] as const;

type Resolution =
  | { status: "ok"; loaded: string[] }
  | { status: "blocked"; reason: string | null; recovery: string | null };

type Row = { condition: string; page: string };

/** Installs the skill into a bare project directory and returns the skill root.
 *  see skills/orche/SKILL.md */
function installPack(): { project: string; pack: string } {
  const project = mkdtempSync(join(tmpdir(), "orche-install-"));
  cpSync(join(ROOT, "skills", PACK), join(project, "skills", PACK), { recursive: true });
  return { project, pack: join(project, "skills", PACK) };
}

/** Body of `## <heading>` up to the next `## ` heading; empty when the heading is absent.
 *  see skills/orche/SKILL.md */
function sectionBody(card: string, heading: string): string {
  const start = card.indexOf(`${heading}\n`);
  if (start === -1) return "";
  const rest = card.slice(start + heading.length);
  const end = rest.indexOf("\n## ");
  return end === -1 ? rest : rest.slice(0, end);
}

/** Rows of the card's `## References` table, condition paired with pack-relative page.
 *  see skills/orche/SKILL.md */
function referenceRows(card: string): Row[] {
  const rows: Row[] = [];
  for (const line of sectionBody(card, "## References").split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const page = cells[2] ?? "";
    if (!page.includes("references/")) continue;
    rows.push({ condition: cells[1] ?? "", page: page.replaceAll("`", "") });
  }
  return rows;
}

/** Host signals the References table routes, mapped to the page each opens.
 *  see skills/orche/SKILL.md */
function hostRoutes(card: string): Map<string, string> {
  const routes = new Map<string, string>();
  for (const row of referenceRows(card)) {
    for (const token of row.condition.match(/`host-[a-z0-9-]+`/g) ?? []) {
      routes.set(token.replaceAll("`", ""), row.page);
    }
  }
  return routes;
}

/** The card's named missing-channel refusal with the host filled in, or null when the
 *  card states none. see skills/orche/SKILL.md */
function refusal(card: string, host: string): string | null {
  const template = card.match(/`(orche: missing channel[^`]*)`/)?.[1] ?? null;
  if (template === null) return null;
  const carrier = host.replace("host-", "");
  return template.includes("<host>") ? template.replace("<host>", carrier) : template;
}

/** The recovery the card states for a missing channel, or null when it states none.
 *  see skills/orche/SKILL.md */
function recovery(card: string): string | null {
  const section = sectionBody(card, "## Missing channel");
  if (section === "") return null;
  const stated = section.indexOf("Recovery");
  if (stated === -1) return null;
  return section.slice(stated).trim() || null;
}

/** Cold-start loads named by the card outside the allowed skill reference; the card is the
 *  only cold-start asset. see skills/orche/SKILL.md */
function coldStartDependencies(pack: string): Array<{ file: string; topic: string }> {
  const card = readFileSync(join(pack, "SKILL.md"), "utf8");
  return COLD_START_FORBIDDEN.filter((topic) => card.includes(topic)).map((topic) => ({
    file: "SKILL.md",
    topic,
  }));
}

/** Resolves one host signal through the installed card's References table.
 *  Only the card and the routed page load; an unrouted or missing page blocks.
 *  see skills/orche/SKILL.md */
function resolveStartup(pack: string, signal: string): Resolution {
  const card = readFileSync(join(pack, "SKILL.md"), "utf8");
  const page = hostRoutes(card).get(signal);
  if (page === undefined || !existsSync(join(pack, page))) {
    return { status: "blocked", reason: refusal(card, signal), recovery: recovery(card) };
  }
  return { status: "ok", loaded: ["SKILL.md", page] };
}

describe("orche installed Layer 0 thin-entry contract", () => {
  test("the card has no legacy Closure line and declares Entry, References and Missing channel", () => {
    const { project, pack } = installPack();
    try {
      const card = readFileSync(join(pack, "SKILL.md"), "utf8");
      expect(card).not.toContain("Closure:");
      expect(sectionBody(card, "## Entry")).toMatch(/- Boot: cold start loads only `skills\/orche\/SKILL\.md`/);
      expect(referenceRows(card).length).toBeGreaterThan(0);
      expect(sectionBody(card, "## Missing channel")).not.toBe("");
      expect(refusal(card, "host-herdr-core")).toBe("orche: missing channel -- herdr-core");
      const stated = recovery(card);
      expect(stated).not.toBeNull();
      expect(stated).toMatch(/\bpm\b/);
      expect(stated).toMatch(/\bmgr\b/);
      expect(stated).toMatch(/\bOwner\b/);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("cold-start assets name none of core, roles or host", () => {
    const { project, pack } = installPack();
    try {
      expect(coldStartDependencies(pack)).toEqual([]);
      const card = readFileSync(join(pack, "SKILL.md"), "utf8");
      writeFileSync(join(pack, "SKILL.md"), `${card}\nAlso load \`mstar-harness-core\` first.\n`);
      expect(coldStartDependencies(pack)).toEqual([{ file: "SKILL.md", topic: "mstar-harness-core" }]);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("each host signal resolves the card and references/channel.md", () => {
    const { project, pack } = installPack();
    try {
      const routes = hostRoutes(readFileSync(join(pack, "SKILL.md"), "utf8"));
      expect(routes.size).toBeGreaterThan(0);
      for (const [signal, page] of routes) {
        expect(page).toBe("references/channel.md");
        const resolution = resolveStartup(pack, signal);
        expect(resolution.status).toBe("ok");
        if (resolution.status !== "ok") continue;
        expect(resolution.loaded).toEqual(["SKILL.md", "references/channel.md"]);
      }
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("a missing referenced page blocks startup with the named refusal and a recovery", () => {
    const { project, pack } = installPack();
    try {
      const [signal = "", page = ""] = [...hostRoutes(readFileSync(join(pack, "SKILL.md"), "utf8"))][0] ?? [];
      rmSync(join(pack, page));
      const resolution = resolveStartup(pack, signal);
      expect(resolution.status).toBe("blocked");
      if (resolution.status !== "blocked") return;
      expect(resolution.reason).toContain("orche: missing channel");
      expect(resolution.reason).toContain(signal.replace("host-", ""));
      expect(resolution.recovery).not.toBeNull();
      expect(resolution.recovery).toMatch(/\b(pm|mgr|Owner)\b/);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("a dangling References route blocks startup instead of being skipped", () => {
    const { project, pack } = installPack();
    try {
      const card = readFileSync(join(pack, "SKILL.md"), "utf8");
      const [signal = "", page = ""] = [...hostRoutes(card)][0] ?? [];
      writeFileSync(join(pack, "SKILL.md"), card.replace(`| \`${page}\` |`, "| `references/absent.md` |"));
      const resolution = resolveStartup(pack, signal);
      expect(resolution.status).toBe("blocked");
      if (resolution.status !== "blocked") return;
      expect(resolution.reason).toContain("orche: missing channel");
      expect(resolution.recovery).not.toBeNull();
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});
