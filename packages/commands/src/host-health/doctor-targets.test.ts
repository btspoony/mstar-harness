import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectDoctorTargets } from "./doctor-targets.js";

const roots: string[] = [];
let savedDshHome: string | undefined;
let savedKimiCodeHome: string | undefined;

beforeEach(() => {
  savedDshHome = process.env.DSH_HOME;
  savedKimiCodeHome = process.env.KIMI_CODE_HOME;
  delete process.env.DSH_HOME;
  delete process.env.KIMI_CODE_HOME;
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  if (savedDshHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedDshHome;
  if (savedKimiCodeHome === undefined) delete process.env.KIMI_CODE_HOME;
  else process.env.KIMI_CODE_HOME = savedKimiCodeHome;
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "doctor-targets-"));
  roots.push(dir);
  return dir;
}

function globalTargets(projectRoot: string, home: string): string[] {
  return detectDoctorTargets({ projectRoot, home, scope: "global" }).map(({ target }) => target);
}

describe("detectDoctorTargets", () => {
  test("defaults to ~/.dsh and ~/.kimi-code under the provided home", () => {
    const home = tempDir();
    const projectRoot = tempDir();
    mkdirSync(path.join(home, ".dsh"));
    mkdirSync(path.join(home, ".kimi-code"));
    expect(globalTargets(projectRoot, home)).toEqual(["dsh", "kimi"]);
  });

  test("ignores the legacy ~/.kimi marker", () => {
    const home = tempDir();
    const projectRoot = tempDir();
    mkdirSync(path.join(home, ".kimi"));
    expect(globalTargets(projectRoot, home)).not.toContain("kimi");
  });

  test("DSH_HOME and KIMI_CODE_HOME override the default directories", () => {
    const home = tempDir();
    const projectRoot = tempDir();
    const dshHome = path.join(tempDir(), "custom-dsh");
    const kimiHome = path.join(tempDir(), "custom-kimi");
    mkdirSync(dshHome);
    mkdirSync(kimiHome);
    process.env.DSH_HOME = dshHome;
    process.env.KIMI_CODE_HOME = kimiHome;
    expect(globalTargets(projectRoot, home)).toEqual(["dsh", "kimi"]);
  });

  test("empty or blank env values fall back to the default directories", () => {
    const home = tempDir();
    const projectRoot = tempDir();
    mkdirSync(path.join(home, ".dsh"));
    mkdirSync(path.join(home, ".kimi-code"));
    process.env.DSH_HOME = "";
    process.env.KIMI_CODE_HOME = "   ";
    expect(globalTargets(projectRoot, home)).toEqual(["dsh", "kimi"]);
  });
});
