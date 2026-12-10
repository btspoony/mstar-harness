/**
 * scripts/orche-install-smoke.test.ts — the `orche` pack resolves the closure its card declares.
 *
 * Contract: skills/orche/SKILL.md § Entry (Closure) and § Missing channel. Startup reads the
 * card plus the host pages the Closure declares; a declared page that cannot be read must
 * produce the card's named missing-channel refusal with its recovery, and no startup asset
 * may name a dependency the Closure excludes.
 *
 * This is a static contract fixture: it installs the pack into a temporary project and reads
 * files there. It runs no agent, host or plugin, and it does not prove the fixture process is
 * sandboxed or that no other dependency could exist.
 *
 * Run: bun test scripts/orche-install-smoke.test.ts
 */
import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACK = "orche";

type Resolution =
  | { status: "ok"; loaded: string[]; startupBytes: number }
  | { status: "blocked"; reason: string | null; recovery: string | null };

/** Installs the pack into a bare project directory and returns the pack root.
 *  see skills/orche/SKILL.md */
function installPack(): { project: string; pack: string } {
  const project = mkdtempSync(join(tmpdir(), "orche-install-"));
  cpSync(join(ROOT, "skills", PACK), join(project, "skills", PACK), { recursive: true });
  return { project, pack: join(project, "skills", PACK) };
}

/** `key=value` pairs of the card's Closure line, the only startup loading instruction.
 *  see skills/orche/SKILL.md */
function closure(card: string): Map<string, string> {
  const match = card.match(/Closure: `([^`]+)`/);
  expect(match).not.toBeNull();
  const pairs = (match?.[1] ?? "").split(";").map((entry) => entry.trim().split("="));
  return new Map(pairs.map(([key = "", value = ""]) => [key, value]));
}

/** Host pages the Closure declares, keyed by pack-relative path with the signal that selects each.
 *  see skills/orche/SKILL.md */
function declaredPages(card: string): Map<string, string> {
  return new Map([...closure(card)].filter(([key]) => key.startsWith("references/")));
}

/** The card's named missing-channel refusal with the carrier filled in, or null when the
 *  card states none. see skills/orche/SKILL.md */
function refusal(card: string, carrier: string): string | null {
  const template = card.match(/`(orche: missing channel[^`]*)`/)?.[1] ?? null;
  if (template === null) return null;
  return template.includes("<host>") ? template.replace("<host>", carrier) : template;
}

/** The recovery the card states for a missing channel, or null when it states none.
 *  see skills/orche/SKILL.md */
function recovery(card: string): string | null {
  const heading = "## Missing channel";
  const at = card.indexOf(heading);
  if (at === -1) return null;
  const section = card.slice(at);
  const stated = section.indexOf("Recovery");
  if (stated === -1) return null;
  return section.slice(stated).trim() || null;
}

/** Resolves one host signal's declared startup closure from an installed pack.
 *  Only the card and the selected page load; a missing selected page blocks.
 *  see skills/orche/SKILL.md */
function resolveStartup(pack: string, signal: string): Resolution {
  const card = readFileSync(join(pack, "SKILL.md"), "utf8");
  const pages = declaredPages(card);
  const selected = [...pages].find(([, candidate]) => candidate === signal);
  if (selected === undefined) return { status: "blocked", reason: refusal(card, signal.replace("host-", "")), recovery: recovery(card) };
  const [page] = selected;
  if (!existsSync(join(pack, page))) return { status: "blocked", reason: refusal(card, signal.replace("host-", "")), recovery: recovery(card) };
  const files = ["SKILL.md", page];
  return {
    status: "ok",
    loaded: files,
    startupBytes: files.reduce((sum, file) => sum + statSync(join(pack, file)).size, 0),
  };
}

/** Excluded topics a startup asset names outside the Closure declaration; the declaration is
 *  the only permitted occurrence.
 *  see skills/orche/SKILL.md */
function outsidePackDependencies(pack: string): Array<{ file: string; topic: string }> {
  const card = readFileSync(join(pack, "SKILL.md"), "utf8");
  const declaration = card.match(/Closure: `[^`]+`/)?.[0] ?? "";
  const excluded = (closure(card).get("excluded") ?? "").split("+").filter(Boolean);
  const assets = [{ file: "SKILL.md", text: card.replace(declaration, "") }];
  for (const page of declaredPages(card).keys()) {
    assets.push({ file: page, text: readFileSync(join(pack, page), "utf8") });
  }
  const found: Array<{ file: string; topic: string }> = [];
  for (const asset of assets) {
    for (const topic of excluded) {
      if (asset.text.includes(topic)) found.push({ file: asset.file, topic });
    }
  }
  return found;
}

describe("orche installed startup closure", () => {
  test("each host signal resolves exactly the card and one declared page", () => {
    const { project, pack } = installPack();
    try {
      const card = readFileSync(join(pack, "SKILL.md"), "utf8");
      const pages = declaredPages(card);
      expect(pages.size).toBeGreaterThan(0);
      for (const [page, signal] of pages) {
        const resolution = resolveStartup(pack, signal);
        expect(resolution.status).toBe("ok");
        if (resolution.status !== "ok") continue;
        expect(resolution.loaded).toEqual(["SKILL.md", page]);
        expect(resolution.startupBytes).toBe(
          statSync(join(pack, "SKILL.md")).size + statSync(join(pack, page)).size,
        );
      }
      const packBytes = ["SKILL.md", ...pages.keys()]
        .reduce((sum, file) => sum + statSync(join(pack, file)).size, 0);
      const selected = resolveStartup(pack, pages.values().next().value ?? "");
      expect(selected.status).toBe("ok");
      if (selected.status === "ok") expect(selected.startupBytes).toBeLessThan(packBytes);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("a declared page absent from the install blocks startup with the named refusal and a recovery", () => {
    const { project, pack } = installPack();
    try {
      const [page = "", signal = ""] = [...declaredPages(readFileSync(join(pack, "SKILL.md"), "utf8"))][0] ?? [];
      rmSync(join(pack, page));
      const resolution = resolveStartup(pack, signal);
      expect(resolution.status).toBe("blocked");
      if (resolution.status !== "blocked") return;
      expect(resolution.reason).toContain("orche: missing channel");
      expect(resolution.reason).toContain(signal.replace("host-", ""));
      expect(resolution.recovery).not.toBeNull();
      expect(resolution.recovery).toMatch(/\b(user|pm|drt)\b/);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("a Closure entry that points at no file blocks startup instead of being skipped", () => {
    const { project, pack } = installPack();
    try {
      const card = readFileSync(join(pack, "SKILL.md"), "utf8");
      const [page = "", signal = ""] = [...declaredPages(card)][0] ?? [];
      writeFileSync(join(pack, "SKILL.md"), card.replace(page, "references/absent.md"));
      const resolution = resolveStartup(pack, signal);
      expect(resolution.status).toBe("blocked");
      if (resolution.status !== "blocked") return;
      expect(resolution.reason).toContain("orche: missing channel");
      expect(resolution.recovery).not.toBeNull();
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });

  test("an excluded dependency named outside the Closure declaration is rejected", () => {
    const { project, pack } = installPack();
    try {
      expect(outsidePackDependencies(pack)).toEqual([]);
      const card = readFileSync(join(pack, "SKILL.md"), "utf8");
      const [page = ""] = [...declaredPages(card)][0] ?? [];
      const excluded = (closure(card).get("excluded") ?? "").split("+").filter(Boolean);
      writeFileSync(join(pack, page), `${readFileSync(join(pack, page), "utf8")}\nAlso load \`${excluded[0]}\` first.\n`);
      expect(outsidePackDependencies(pack)).toContainEqual({ file: page, topic: excluded[0] });
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});
