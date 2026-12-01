import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diagnoseZcodeHost, HARNESS_MARKERS } from "@mstar-harness/commands";

const sharedInstallUrl = new URL("../src/adapters/shared-install.ts", import.meta.url).href;

function validateInstall(home: string): string[] {
  const script = `import os from "node:os";
os.homedir = () => ${JSON.stringify(home)};
const { validateLocalHarnessRepo } = await import(${JSON.stringify(sharedInstallUrl)});
console.log(JSON.stringify(validateLocalHarnessRepo(true)));`;
  const result = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: join(import.meta.dir, ".."),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as string[];
}

describe("harness checkout markers", () => {
  test("install validation and the ZCode doctor accept the same singleton marker", () => {
    const home = mkdtempSync(join(tmpdir(), "mstar-markers-home-"));
    const project = mkdtempSync(join(tmpdir(), "mstar-markers-project-"));
    const harness = join(home, ".mstar", "harness");
    const plugins = join(home, "plugins");
    try {
      mkdirSync(join(harness, ".git"), { recursive: true });
      mkdirSync(join(harness, "agents"), { recursive: true });
      for (const agent of ["fullstack-dev", "qc-specialist"]) {
        writeFileSync(join(harness, "agents", `${agent}.md`), "agent");
      }
      mkdirSync(join(plugins, "marketplaces", "mstar-local"), { recursive: true });
      writeFileSync(join(plugins, "known_marketplaces.json"), JSON.stringify({
        marketplaces: [{ id: "mstar-local", source: { source: "github", repo: "btspoony/mstar-harness" } }],
      }));
      writeFileSync(join(plugins, "marketplaces", "mstar-local", "marketplace.json"), JSON.stringify({
        name: "mstar-local",
        plugins: [{ name: "morning-star-harness", source: { source: "github", repo: "btspoony/mstar-harness" } }],
      }));

      const markerErrors = (errors: string[]) => errors.filter((error) => error.includes("plugin marker"));
      expect(HARNESS_MARKERS.length).toBeGreaterThan(0);
      for (const marker of HARNESS_MARKERS) {
        const markerPath = join(harness, marker);
        mkdirSync(join(markerPath, ".."), { recursive: true });
        writeFileSync(markerPath, "{}");
        expect(markerErrors(validateInstall(home))).toEqual([]);
        expect(diagnoseZcodeHost("global", {
          pluginsRoot: plugins,
          harnessRepoPath: harness,
          projectRoot: project,
        }).errors).toEqual([]);
        rmSync(markerPath);
      }

      const installMissing = markerErrors(validateInstall(home));
      const doctorMissing = markerErrors(diagnoseZcodeHost("global", {
        pluginsRoot: plugins,
        harnessRepoPath: harness,
        projectRoot: project,
      }).errors);
      expect(installMissing).toEqual(doctorMissing);
      expect(installMissing).toHaveLength(1);
      for (const marker of HARNESS_MARKERS) expect(installMissing[0]).toContain(marker);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(project, { recursive: true, force: true });
    }
  });
});
