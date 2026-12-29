import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { discoverSkills } from "@oh-my-pi/pi-coding-agent";

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-ws-skills-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("omp native project .agents/skills discovery", () => {
  test("discovers a repo-local skill under <cwd>/.agents/skills/<slug>/SKILL.md without plugin hooks", async () => {
    const projectDir = makeTempProject();
    const skillDir = path.join(projectDir, ".agents", "skills", "repo-local-check");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      `---\nname: repo-local-check\ndescription: Isolated project skill discovery test.\n---\n\n# repo-local-check\n`,
      "utf8",
    );

    const { skills } = await discoverSkills(projectDir);
    const found = skills.find((skill) => skill.name === "repo-local-check");
    expect(found).toBeDefined();
    expect(found!.filePath).toContain(path.join(".agents", "skills", "repo-local-check", "SKILL.md"));
    expect(found!.source).toBe("agents:project");
    expect(found!._source?.provider).toBe("agents");
    expect(found!._source?.level).toBe("project");
  });
});
